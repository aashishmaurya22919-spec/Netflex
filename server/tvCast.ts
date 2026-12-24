import dgram from 'node:dgram';
import os from 'node:os';
import type { Request, Response } from 'express';

export interface DiscoveredTvDevice {
  id: string;
  name: string;
  manufacturer: string;
  model: string;
  host: string;
  locationUrl: string;
  controlUrl: string;
  serviceType: string;
  kind?: 'dlna' | 'chromecast' | 'dial';
  protocolLabel?: string;
}

export function getLanIpAddress(): string | null {
  try {
    const nets = os.networkInterfaces();
    for (const ifaces of Object.values(nets)) {
      if (!ifaces) continue;
      for (const info of ifaces) {
        if (info.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.')) {
          return info.address;
        }
      }
    }
  } catch {
    // ignore
  }
  return null;
}

function extractXmlTag(xml: string, tag: string): string {
  const m = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'));
  return m ? m[1].trim() : '';
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function fetchDeviceDescriptor(locationUrl: string): Promise<DiscoveredTvDevice | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 1400);
  try {
    const resp = await fetch(locationUrl, { signal: ctrl.signal });
    if (!resp.ok) return null;
    const xml = await resp.text();
    const friendlyName = extractXmlTag(xml, 'friendlyName') || 'Smart TV';
    const manufacturer = extractXmlTag(xml, 'manufacturer') || 'DLNA / UPnP';
    const model = extractXmlTag(xml, 'modelName') || 'TV Display';

    const serviceBlocks = xml.match(/<service>[\s\S]*?<\/service>/gi) || [];
    let controlUrl = '';
    let serviceType = 'urn:schemas-upnp-org:service:AVTransport:1';

    for (const block of serviceBlocks) {
      const st = extractXmlTag(block, 'serviceType');
      if (st.toLowerCase().includes('avtransport')) {
        serviceType = st;
        controlUrl = extractXmlTag(block, 'controlURL');
        break;
      }
    }

    const base = new URL(locationUrl);
    if (!controlUrl) {
      const deviceType = extractXmlTag(xml, 'deviceType').toLowerCase();
      if (deviceType.includes('dial') || xml.toLowerCase().includes('dial')) {
        return {
          id: `dial:${locationUrl}`,
          name: friendlyName,
          manufacturer,
          model,
          host: base.hostname,
          locationUrl,
          controlUrl: locationUrl,
          serviceType: 'urn:dial-multiscreen-org:service:dial:1',
          kind: 'dial',
          protocolLabel: 'Smart TV (DIAL / Cast)',
        };
      }
      return null;
    }

    const resolvedControl = new URL(controlUrl, base.origin).toString();
    return {
      id: locationUrl,
      name: friendlyName,
      manufacturer,
      model,
      host: base.hostname,
      locationUrl,
      controlUrl: resolvedControl,
      serviceType,
      kind: 'dlna',
      protocolLabel: 'Smart TV (DLNA)',
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function buildMdnsPtrQuery(serviceName: string): Buffer {
  const labels = serviceName.split('.').filter(Boolean);
  const nameBytes: number[] = [];
  for (const label of labels) {
    const b = Buffer.from(label, 'utf8');
    nameBytes.push(b.length, ...b);
  }
  nameBytes.push(0);
  const header = Buffer.from([
    0x00, 0x00,
    0x00, 0x00,
    0x00, 0x01,
    0x00, 0x00,
    0x00, 0x00,
    0x00, 0x00,
  ]);
  const footer = Buffer.from([0x00, 0x0c, 0x00, 0x01]);
  return Buffer.concat([header, Buffer.from(nameBytes), footer]);
}

function discoverMdnsCastDevices(timeoutMs = 1500): Promise<DiscoveredTvDevice[]> {
  return new Promise((resolve) => {
    const foundByIp = new Map<string, DiscoveredTvDevice>();
    let settled = false;
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

    const done = () => {
      if (settled) return;
      settled = true;
      try {
        socket.close();
      } catch {
        // ignore
      }
      resolve(Array.from(foundByIp.values()));
    };

    const timer = setTimeout(done, timeoutMs);

    socket.on('error', () => {
      clearTimeout(timer);
      done();
    });

    socket.on('message', (msg, rinfo) => {
      const ip = rinfo.address;
      if (!ip || ip.startsWith('169.254.') || ip === '127.0.0.1') return;
      const printable = msg.toString('latin1');
      if (
        !printable.includes('googlecast') &&
        !printable.includes('Chromecast') &&
        !printable.includes('Android TV')
      ) {
        return;
      }
      const fnMatch = printable.match(/fn=([^\x00-\x1f]{2,40})/);
      const mdMatch = printable.match(/md=([^\x00-\x1f]{2,40})/);
      const name = fnMatch?.[1]?.trim() || mdMatch?.[1]?.trim() || `Google TV (${ip})`;
      const model = mdMatch?.[1]?.trim() || 'Chromecast / Google TV';
      foundByIp.set(ip, {
        id: `cast:${ip}`,
        name,
        manufacturer: 'Google Cast',
        model,
        host: ip,
        locationUrl: `http://${ip}:8008/ssdp/device-desc.xml`,
        controlUrl: `cast://${ip}:8008`,
        serviceType: 'googlecast',
        kind: 'chromecast',
        protocolLabel: 'Google TV / Cast',
      });
    });

    try {
      socket.bind(0, () => {
        try {
          socket.setBroadcast(true);
        } catch {
          // ignore
        }
        const q = buildMdnsPtrQuery('_googlecast._tcp.local');
        socket.send(q, 0, q.length, 5353, '224.0.0.251');
      });
    } catch {
      clearTimeout(timer);
      done();
    }
  });
}

export async function discoverLocalTvs(timeoutMs = 1900): Promise<DiscoveredTvDevice[]> {
  const locations = new Set<string>();

  const ssdpPromise = new Promise<void>((resolve) => {
    let settled = false;
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });

    const done = () => {
      if (settled) return;
      settled = true;
      try {
        socket.close();
      } catch {
        // ignore
      }
      resolve();
    };

    const timer = setTimeout(done, timeoutMs);

    socket.on('error', () => {
      clearTimeout(timer);
      done();
    });

    socket.on('message', (msg) => {
      const text = msg.toString('utf8');
      const locMatch = text.match(/^LOCATION:\s*(.+)$/im);
      if (locMatch?.[1]) {
        locations.add(locMatch[1].trim());
      }
    });

    try {
      socket.bind(0, () => {
        try {
          socket.setBroadcast(true);
        } catch {
          // ignore
        }
        const targets = [
          'urn:schemas-upnp-org:device:MediaRenderer:1',
          'urn:schemas-upnp-org:service:AVTransport:1',
          'urn:dial-multiscreen-org:service:dial:1',
          'ssdp:all',
        ];
        for (const st of targets) {
          const probe = Buffer.from(
            `M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 1\r\nST: ${st}\r\n\r\n`
          );
          socket.send(probe, 0, probe.length, 1900, '239.255.255.250');
        }
      });
    } catch {
      clearTimeout(timer);
      done();
    }
  });

  const mdnsPromise = discoverMdnsCastDevices(Math.min(1600, timeoutMs));
  const [, mdnsDevices] = await Promise.all([ssdpPromise, mdnsPromise]);

  const resolvedSsdp =
    locations.size > 0
      ? await Promise.all(
          Array.from(locations)
            .slice(0, 14)
            .map((loc) => fetchDeviceDescriptor(loc))
        )
      : [];

  const unique = new Map<string, DiscoveredTvDevice>();
  for (const dev of resolvedSsdp) {
    if (dev && !unique.has(dev.controlUrl)) {
      unique.set(dev.controlUrl, dev);
    }
  }
  for (const dev of mdnsDevices) {
    if (!unique.has(dev.controlUrl)) {
      unique.set(dev.controlUrl, dev);
    }
  }
  return Array.from(unique.values());
}

async function sendSoapAction(
  controlUrl: string,
  serviceType: string,
  action: string,
  innerXml: string
): Promise<{ ok: boolean; status: number; body: string }> {
  const envelope = `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:${action} xmlns:u="${serviceType}">
      ${innerXml}
    </u:${action}>
  </s:Body>
</s:Envelope>`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const resp = await fetch(controlUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/xml; charset="utf-8"',
        SOAPAction: `"${serviceType}#${action}"`,
      },
      body: envelope,
      signal: ctrl.signal,
    });
    const text = await resp.text().catch(() => '');
    return { ok: resp.ok, status: resp.status, body: text };
  } finally {
    clearTimeout(timer);
  }
}

export async function handleDlnaCommand(req: Request, res: Response) {
  const {
    controlUrl,
    serviceType = 'urn:schemas-upnp-org:service:AVTransport:1',
    command,
    streamUrl,
    title = 'Netflex Video',
  } = (req.body || {}) as {
    controlUrl?: string;
    serviceType?: string;
    command?: 'load' | 'play' | 'pause' | 'stop';
    streamUrl?: string;
    title?: string;
  };

  if (!controlUrl) {
    res.status(400).json({ error: 'Missing TV controlUrl' });
    return;
  }

  try {
    if (command === 'load') {
      if (!streamUrl) {
        res.status(400).json({ error: 'Missing streamUrl' });
        return;
      }
      const didl = `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/"><item id="0" parentID="-1" restricted="1"><dc:title>${escapeXml(
        title
      )}</dc:title><upnp:class>object.item.videoItem</upnp:class><res protocolInfo="http-get:*:video/mp4:*">${escapeXml(
        streamUrl
      )}</res></item></DIDL-Lite>`;

      const setUri = await sendSoapAction(
        controlUrl,
        serviceType,
        'SetAVTransportURI',
        `<InstanceID>0</InstanceID><CurrentURI>${escapeXml(streamUrl)}</CurrentURI><CurrentURIMetaData>${escapeXml(
          didl
        )}</CurrentURIMetaData>`
      );
      if (!setUri.ok) {
        res.status(502).json({ error: `TV rejected stream (HTTP ${setUri.status})` });
        return;
      }
      await sendSoapAction(controlUrl, serviceType, 'Play', `<InstanceID>0</InstanceID><Speed>1</Speed>`);
      res.json({ ok: true });
      return;
    }

    if (command === 'play') {
      const r = await sendSoapAction(controlUrl, serviceType, 'Play', `<InstanceID>0</InstanceID><Speed>1</Speed>`);
      res.status(r.ok ? 200 : 502).json({ ok: r.ok });
      return;
    }

    if (command === 'pause') {
      const r = await sendSoapAction(controlUrl, serviceType, 'Pause', `<InstanceID>0</InstanceID>`);
      res.status(r.ok ? 200 : 502).json({ ok: r.ok });
      return;
    }

    if (command === 'stop') {
      const r = await sendSoapAction(controlUrl, serviceType, 'Stop', `<InstanceID>0</InstanceID>`);
      res.status(r.ok ? 200 : 502).json({ ok: r.ok });
      return;
    }

    res.status(400).json({ error: 'Unsupported DLNA command' });
  } catch (err) {
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to communicate with TV',
    });
  }
}
