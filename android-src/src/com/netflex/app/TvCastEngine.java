package com.netflex.app;

import java.io.IOException;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

public class TvCastEngine {

    public static String getLanIpAddress() {
        try {
            Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
            while (ifaces != null && ifaces.hasMoreElements()) {
                NetworkInterface iface = ifaces.nextElement();
                if (!iface.isUp() || iface.isLoopback()) continue;
                Enumeration<InetAddress> addrs = iface.getInetAddresses();
                while (addrs.hasMoreElements()) {
                    InetAddress addr = addrs.nextElement();
                    if (addr instanceof Inet4Address && !addr.isLoopbackAddress() && !addr.isLinkLocalAddress()) {
                        return addr.getHostAddress();
                    }
                }
            }
        } catch (Throwable ignored) {}
        return null;
    }

    private static byte[] buildMdnsPtrQuery(String serviceName) {
        String[] labels = serviceName.split("\\.");
        byte[] header = new byte[] { 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0 };
        byte[] footer = new byte[] { 0, 12, 0, 1 };
        int nameLen = 1;
        for (String l : labels) {
            if (!l.isEmpty()) nameLen += 1 + l.length();
        }
        byte[] out = new byte[header.length + nameLen + footer.length];
        System.arraycopy(header, 0, out, 0, header.length);
        int pos = header.length;
        for (String l : labels) {
            if (l.isEmpty()) continue;
            byte[] b = l.getBytes(StandardCharsets.UTF_8);
            out[pos++] = (byte) b.length;
            System.arraycopy(b, 0, out, pos, b.length);
            pos += b.length;
        }
        out[pos++] = 0;
        System.arraycopy(footer, 0, out, pos, footer.length);
        return out;
    }

    private void discoverMdnsCastDevices(int timeoutMs, JSONArray devices, Set<String> seenControls) {
        DatagramSocket sock = null;
        try {
            sock = new DatagramSocket();
            sock.setBroadcast(true);
            sock.setSoTimeout(300);
            byte[] q = buildMdnsPtrQuery("_googlecast._tcp.local");
            InetAddress mdnsGroup = InetAddress.getByName("224.0.0.251");
            sock.send(new DatagramPacket(q, q.length, mdnsGroup, 5353));

            long deadline = System.currentTimeMillis() + timeoutMs;
            byte[] buf = new byte[4096];
            Pattern fnPat = Pattern.compile("fn=([^\\x00-\\x1f]{2,40})");
            Pattern mdPat = Pattern.compile("md=([^\\x00-\\x1f]{2,40})");

            while (System.currentTimeMillis() < deadline) {
                try {
                    DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                    sock.receive(pkt);
                    String ip = pkt.getAddress() != null ? pkt.getAddress().getHostAddress() : "";
                    if (ip.isEmpty() || ip.startsWith("169.254.") || "127.0.0.1".equals(ip)) continue;
                    String text = new String(pkt.getData(), 0, pkt.getLength(), StandardCharsets.ISO_8859_1);
                    if (!text.contains("googlecast") && !text.contains("Chromecast") && !text.contains("Android TV")) continue;

                    Matcher fnM = fnPat.matcher(text);
                    Matcher mdM = mdPat.matcher(text);
                    String name = fnM.find() ? fnM.group(1).trim() : (mdM.find() ? mdM.group(1).trim() : "Google TV (" + ip + ")");
                    String model = mdM.find() ? mdM.group(1).trim() : "Chromecast / Google TV";
                    String ctrl = "cast://" + ip + ":8008";
                    if (seenControls.add(ctrl)) {
                        JSONObject dev = new JSONObject();
                        dev.put("id", "cast:" + ip);
                        dev.put("name", name);
                        dev.put("manufacturer", "Google Cast");
                        dev.put("model", model);
                        dev.put("host", ip);
                        dev.put("locationUrl", "http://" + ip + ":8008/ssdp/device-desc.xml");
                        dev.put("controlUrl", ctrl);
                        dev.put("serviceType", "googlecast");
                        dev.put("kind", "chromecast");
                        dev.put("protocolLabel", "Google TV / Cast");
                        devices.put(dev);
                    }
                } catch (IOException ignored) {}
            }
        } catch (Throwable ignored) {
        } finally {
            if (sock != null) sock.close();
        }
    }

    public String discoverLocalTvsJson(int timeoutMs) throws Exception {
        Set<String> locations = new HashSet<>();
        DatagramSocket socket = null;
        try {
            socket = new DatagramSocket();
            socket.setBroadcast(true);
            socket.setSoTimeout(300);
            InetAddress group = InetAddress.getByName("239.255.255.250");
            String[] targets = new String[] {
                "urn:schemas-upnp-org:device:MediaRenderer:1",
                "urn:schemas-upnp-org:service:AVTransport:1",
                "urn:dial-multiscreen-org:service:dial:1",
                "ssdp:all"
            };
            for (String st : targets) {
                byte[] msg = (
                    "M-SEARCH * HTTP/1.1\r\n"
                    + "HOST: 239.255.255.250:1900\r\n"
                    + "MAN: \"ssdp:discover\"\r\n"
                    + "MX: 1\r\n"
                    + "ST: " + st + "\r\n\r\n"
                ).getBytes(StandardCharsets.UTF_8);
                socket.send(new DatagramPacket(msg, msg.length, group, 1900));
            }
            long deadline = System.currentTimeMillis() + Math.min(1300, timeoutMs);
            byte[] buf = new byte[4096];
            Pattern locPat = Pattern.compile("^LOCATION:\\s*(.+)$", Pattern.CASE_INSENSITIVE | Pattern.MULTILINE);
            while (System.currentTimeMillis() < deadline) {
                try {
                    DatagramPacket pkt = new DatagramPacket(buf, buf.length);
                    socket.receive(pkt);
                    String text = new String(pkt.getData(), 0, pkt.getLength(), StandardCharsets.UTF_8);
                    Matcher m = locPat.matcher(text);
                    if (m.find()) {
                        locations.add(m.group(1).trim());
                    }
                } catch (IOException ignored) {}
            }
        } catch (Throwable ignored) {
        } finally {
            if (socket != null) socket.close();
        }

        JSONArray devices = new JSONArray();
        Set<String> seenControls = new HashSet<>();
        for (String loc : locations) {
            JSONObject dev = fetchDeviceDescriptor(loc);
            if (dev != null && seenControls.add(dev.optString("controlUrl"))) {
                devices.put(dev);
            }
        }
        discoverMdnsCastDevices(900, devices, seenControls);

        JSONObject out = new JSONObject();
        out.put("devices", devices);
        out.put("lanIp", getLanIpAddress());
        return out.toString();
    }

    private JSONObject fetchDeviceDescriptor(String locationUrl) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(locationUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(1200);
            conn.setReadTimeout(1200);
            if (conn.getResponseCode() >= 400) return null;
            String xml = MovieBoxApi.readStreamToString(conn.getInputStream());
            String friendlyName = extractTag(xml, "friendlyName");
            if (friendlyName.isEmpty()) friendlyName = "Smart TV";
            String manufacturer = extractTag(xml, "manufacturer");
            if (manufacturer.isEmpty()) manufacturer = "DLNA / UPnP";
            String model = extractTag(xml, "modelName");
            if (model.isEmpty()) model = "TV Display";

            Matcher sm = Pattern.compile("<service>([\\s\\S]*?)</service>", Pattern.CASE_INSENSITIVE).matcher(xml);
            String controlUrl = "";
            String serviceType = "urn:schemas-upnp-org:service:AVTransport:1";
            while (sm.find()) {
                String block = sm.group(1);
                String st = extractTag(block, "serviceType");
                if (st.toLowerCase(Locale.US).contains("avtransport")) {
                    serviceType = st;
                    controlUrl = extractTag(block, "controlURL");
                    break;
                }
            }

            if (controlUrl.isEmpty()) {
                String deviceType = extractTag(xml, "deviceType").toLowerCase(Locale.US);
                if (deviceType.contains("dial") || xml.toLowerCase(Locale.US).contains("dial")) {
                    JSONObject obj = new JSONObject();
                    obj.put("id", "dial:" + locationUrl);
                    obj.put("name", friendlyName);
                    obj.put("manufacturer", manufacturer);
                    obj.put("model", model);
                    obj.put("host", url.getHost());
                    obj.put("locationUrl", locationUrl);
                    obj.put("controlUrl", locationUrl);
                    obj.put("serviceType", "urn:dial-multiscreen-org:service:dial:1");
                    obj.put("kind", "dial");
                    obj.put("protocolLabel", "Smart TV (DIAL / Cast)");
                    return obj;
                }
                return null;
            }
            URL resolved = new URL(new URL(locationUrl), controlUrl);

            JSONObject obj = new JSONObject();
            obj.put("id", locationUrl);
            obj.put("name", friendlyName);
            obj.put("manufacturer", manufacturer);
            obj.put("model", model);
            obj.put("host", url.getHost());
            obj.put("locationUrl", locationUrl);
            obj.put("controlUrl", resolved.toString());
            obj.put("serviceType", serviceType);
            obj.put("kind", "dlna");
            obj.put("protocolLabel", "Smart TV (DLNA)");
            return obj;
        } catch (Throwable ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    public String handleDlnaCommand(String body) throws Exception {
        JSONObject req = new JSONObject(body);
        String controlUrl = req.optString("controlUrl", "");
        String serviceType = req.optString("serviceType", "urn:schemas-upnp-org:service:AVTransport:1");
        String command = req.optString("command", "");
        String streamUrl = req.optString("streamUrl", "");
        String title = req.optString("title", "Netflex Video");
        if (controlUrl.isEmpty()) {
            return "{\"error\":\"Missing controlUrl\"}";
        }
        if ("load".equals(command)) {
            String didl = "<DIDL-Lite xmlns=\"urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/\" xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:upnp=\"urn:schemas-upnp-org:metadata-1-0/upnp/\"><item id=\"0\" parentID=\"-1\" restricted=\"1\"><dc:title>"
                + escapeXml(title)
                + "</dc:title><upnp:class>object.item.videoItem</upnp:class><res protocolInfo=\"http-get:*:video/mp4:*\">"
                + escapeXml(streamUrl)
                + "</res></item></DIDL-Lite>";
            int st1 = sendSoap(
                controlUrl,
                serviceType,
                "SetAVTransportURI",
                "<InstanceID>0</InstanceID><CurrentURI>" + escapeXml(streamUrl) + "</CurrentURI><CurrentURIMetaData>" + escapeXml(didl) + "</CurrentURIMetaData>"
            );
            if (st1 >= 400) {
                return "{\"error\":\"TV rejected stream (HTTP " + st1 + ")\"}";
            }
            sendSoap(controlUrl, serviceType, "Play", "<InstanceID>0</InstanceID><Speed>1</Speed>");
            return "{\"ok\":true}";
        }
        if ("play".equals(command)) {
            sendSoap(controlUrl, serviceType, "Play", "<InstanceID>0</InstanceID><Speed>1</Speed>");
            return "{\"ok\":true}";
        }
        if ("pause".equals(command)) {
            sendSoap(controlUrl, serviceType, "Pause", "<InstanceID>0</InstanceID>");
            return "{\"ok\":true}";
        }
        if ("stop".equals(command)) {
            sendSoap(controlUrl, serviceType, "Stop", "<InstanceID>0</InstanceID>");
            return "{\"ok\":true}";
        }
        return "{\"error\":\"Unsupported command\"}";
    }

    private int sendSoap(String controlUrl, String serviceType, String action, String innerXml) throws IOException {
        String envelope = "<?xml version=\"1.0\" encoding=\"utf-8\"?>"
            + "<s:Envelope xmlns:s=\"http://schemas.xmlsoap.org/soap/envelope/\" s:encodingStyle=\"http://schemas.xmlsoap.org/soap/encoding/\">"
            + "<s:Body><u:" + action + " xmlns:u=\"" + serviceType + "\">"
            + innerXml
            + "</u:" + action + "></s:Body></s:Envelope>";
        HttpURLConnection conn = (HttpURLConnection) new URL(controlUrl).openConnection();
        try {
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(4500);
            conn.setReadTimeout(4500);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "text/xml; charset=\"utf-8\"");
            conn.setRequestProperty("SOAPAction", "\"" + serviceType + "#" + action + "\"");
            try (OutputStream os = conn.getOutputStream()) {
                os.write(envelope.getBytes(StandardCharsets.UTF_8));
            }
            return conn.getResponseCode();
        } finally {
            conn.disconnect();
        }
    }

    private static String extractTag(String xml, String tag) {
        Matcher m = Pattern.compile("<" + tag + "[^>]*>([\\s\\S]*?)</" + tag + ">", Pattern.CASE_INSENSITIVE).matcher(xml);
        return m.find() ? m.group(1).trim() : "";
    }

    private static String escapeXml(String s) {
        if (s == null) return "";
        return s.replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace("\"", "&quot;")
            .replace("'", "&apos;");
    }
}
