package com.netflex.app.cast

import android.app.Activity
import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.mediarouter.app.MediaRouteChooserDialog
import androidx.mediarouter.app.MediaRouteControllerDialog
import androidx.mediarouter.media.MediaRouteSelector
import androidx.mediarouter.media.MediaRouter
import com.google.android.gms.cast.MediaStatus
import com.google.android.gms.cast.MediaTrack
import com.google.android.gms.cast.framework.CastContext
import com.google.android.gms.cast.framework.CastSession
import com.google.android.gms.cast.framework.SessionManager
import com.google.android.gms.cast.framework.SessionManagerListener
import com.google.android.gms.cast.framework.media.RemoteMediaClient
import androidx.media3.cast.CastPlayer
import androidx.media3.cast.SessionAvailabilityListener
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi

@OptIn(UnstableApi::class)
class GoogleCastController(
    private val activity: Activity,
    private val onStateUpdate: (CastState) -> Unit,
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var castContext: CastContext? = null
    private var sessionManager: SessionManager? = null
    private var castPlayer: CastPlayer? = null
    private var currentSession: CastSession? = null
    private var pendingPayload: CastMediaPayload? = null
    private var localProxyResolver: ((CastMediaPayload) -> String)? = null
    private var subtitleProxyResolver: ((CastSubtitle) -> String)? = null
    private var currentSubUrl: String = ""
    private var initialized = false

    private val progressListener = RemoteMediaClient.ProgressListener { progressMs, durationMs ->
        val session = currentSession ?: return@ProgressListener
        val client = session.remoteMediaClient ?: return@ProgressListener
        val mediaStatus = client.mediaStatus
        val playing = client.isPlaying
        val buffering = client.isBuffering || mediaStatus?.playerState == MediaStatus.PLAYER_STATE_BUFFERING
        onStateUpdate(
            CastState(
                connected = true,
                mode = "chromecast",
                deviceName = session.castDevice?.friendlyName ?: "Chromecast",
                title = pendingPayload?.title ?: mediaStatus?.mediaInfo?.metadata?.getString(
                    com.google.android.gms.cast.MediaMetadata.KEY_TITLE
                ),
                streamUrl = pendingPayload?.rawStreamUrl ?: mediaStatus?.mediaInfo?.contentId,
                receiverStreamUrl = pendingPayload?.streamUrl,
                format = pendingPayload?.format ?: "hls",
                isPlaying = playing,
                isBuffering = buffering,
                positionSec = (progressMs / 1000.0).coerceAtLeast(0.0),
                durationSec = (durationMs / 1000.0).coerceAtLeast(pendingPayload?.durationSec ?: 0.0),
                volume = session.volume.coerceIn(0.0, 1.0),
                muted = session.isMute,
                activeSubUrl = currentSubUrl,
                subtitles = pendingPayload?.subtitles ?: emptyList(),
                error = null,
                reconnecting = false,
                updatedAt = System.currentTimeMillis()
            )
        )
    }

    private val remoteMediaCallback = object : RemoteMediaClient.Callback() {
        override fun onStatusUpdated() {
            val session = currentSession ?: return
            val client = session.remoteMediaClient ?: return
            val posMs = client.approximateStreamPosition.coerceAtLeast(0L)
            val durMs = client.streamDuration.coerceAtLeast(0L)
            progressListener.onProgressUpdated(posMs, durMs)
        }
    }

    private val sessionListener = object : SessionManagerListener<CastSession> {
        override fun onSessionStarting(session: CastSession) {
            onStateUpdate(
                CastState(
                    connected = false,
                    mode = "chromecast",
                    deviceName = session.castDevice?.friendlyName ?: "Google Cast",
                    isBuffering = true,
                    reconnecting = false
                )
            )
        }

        override fun onSessionStarted(session: CastSession, sessionId: String) {
            attachSession(session)
            pendingPayload?.let { loadMedia(it) }
        }

        override fun onSessionStartFailed(session: CastSession, error: Int) {
            onStateUpdate(
                CastState(
                    connected = false,
                    mode = "none",
                    error = "Google Cast connection failed (code $error)."
                )
            )
        }

        override fun onSessionEnding(session: CastSession) {}

        override fun onSessionEnded(session: CastSession, error: Int) {
            detachSession(session)
            onStateUpdate(CastState(connected = false, mode = "none"))
        }

        override fun onSessionResuming(session: CastSession, sessionId: String) {
            onStateUpdate(
                CastState(
                    connected = true,
                    mode = "chromecast",
                    deviceName = session.castDevice?.friendlyName ?: "Chromecast",
                    reconnecting = true
                )
            )
        }

        override fun onSessionResumed(session: CastSession, wasSuspended: Boolean) {
            attachSession(session)
        }

        override fun onSessionResumeFailed(session: CastSession, error: Int) {
            onStateUpdate(
                CastState(
                    connected = false,
                    mode = "none",
                    error = "Lost connection to Chromecast (code $error)."
                )
            )
        }

        override fun onSessionSuspended(session: CastSession, reason: Int) {
            onStateUpdate(
                CastState(
                    connected = true,
                    mode = "chromecast",
                    deviceName = session.castDevice?.friendlyName ?: "Chromecast",
                    reconnecting = true
                )
            )
        }
    }

    fun initialize(
        streamResolver: (CastMediaPayload) -> String,
        subtitleResolver: (CastSubtitle) -> String,
    ) {
        this.localProxyResolver = streamResolver
        this.subtitleProxyResolver = subtitleResolver
        mainHandler.post {
            if (initialized) return@post
            try {
                val ctx = CastContext.getSharedInstance(activity)
                castContext = ctx
                sessionManager = ctx.sessionManager
                sessionManager?.addSessionManagerListener(sessionListener, CastSession::class.java)
                castPlayer = Media3CastHelper.createCastPlayer(ctx).apply {
                    setSessionAvailabilityListener(object : SessionAvailabilityListener {
                        override fun onCastSessionAvailable() {
                            sessionManager?.currentCastSession?.let { attachSession(it) }
                        }

                        override fun onCastSessionUnavailable() {
                            onStateUpdate(CastState(connected = false, mode = "none"))
                        }
                    })
                    addListener(object : Player.Listener {
                        override fun onPlayerError(error: androidx.media3.common.PlaybackException) {
                            onStateUpdate(
                                CastState(
                                    connected = currentSession?.isConnected == true,
                                    mode = if (currentSession?.isConnected == true) "chromecast" else "none",
                                    deviceName = currentSession?.castDevice?.friendlyName,
                                    error = "Cast playback error: ${error.localizedMessage ?: "Unsupported format"}"
                                )
                            )
                        }
                    })
                }
                sessionManager?.currentCastSession?.let {
                    if (it.isConnected) attachSession(it)
                }
                initialized = true
            } catch (_: Throwable) {
                // Google Play Services Cast unavailable on this device (emulator / de-Googled ROM);
                // Browser QR Receiver and UPnP/DLNA remain fully operational.
            }
        }
    }

    fun isSdkAvailable(): Boolean = castContext != null

    fun isConnected(): Boolean = currentSession?.isConnected == true

    fun openNativeChooser(selector: MediaRouteSelector?, payload: CastMediaPayload?): Boolean {
        if (payload != null) {
            pendingPayload = payload
            currentSubUrl = payload.activeSubUrl
        }
        val ctx = castContext ?: return false
        mainHandler.post {
            try {
                val session = sessionManager?.currentCastSession
                if (session != null && session.isConnected) {
                    MediaRouteControllerDialog(activity).show()
                } else {
                    val dialog = MediaRouteChooserDialog(activity)
                    val sel = selector ?: ctx.mergedSelector
                    if (sel != null) dialog.routeSelector = sel
                    dialog.show()
                }
            } catch (_: Throwable) {
            }
        }
        return true
    }

    fun connectToRoute(route: MediaRouter.RouteInfo, payload: CastMediaPayload): Boolean {
        pendingPayload = payload
        currentSubUrl = payload.activeSubUrl
        if (castContext == null) return false
        mainHandler.post {
            try {
                val mr = MediaRouter.getInstance(activity)
                mr.selectRoute(route)
            } catch (_: Throwable) {
            }
        }
        return true
    }

    fun loadMedia(payload: CastMediaPayload) {
        pendingPayload = payload
        currentSubUrl = payload.activeSubUrl
        mainHandler.post {
            val player = castPlayer
            val session = sessionManager?.currentCastSession
            if (player == null || session == null || !session.isConnected) return@post

            val streamForTv = localProxyResolver?.invoke(payload) ?: payload.streamUrl
            val item = Media3CastHelper.buildMediaItem(
                payload = payload,
                streamUrlOverride = streamForTv,
                subtitleProxyBuilder = subtitleProxyResolver
            )
            val startPosMs = (payload.positionSec * 1000.0).toLong().coerceAtLeast(0L)
            player.setMediaItem(item, startPosMs)
            player.prepare()
            player.play()
        }
    }

    fun play() {
        mainHandler.post { castPlayer?.play() }
    }

    fun pause() {
        mainHandler.post { castPlayer?.pause() }
    }

    fun seekTo(positionSec: Double) {
        mainHandler.post {
            castPlayer?.seekTo((positionSec * 1000.0).toLong().coerceAtLeast(0L))
        }
    }

    fun seekBy(deltaSec: Double) {
        mainHandler.post {
            val player = castPlayer ?: return@post
            val nextMs = (player.currentPosition + (deltaSec * 1000.0).toLong()).coerceAtLeast(0L)
            player.seekTo(nextMs)
        }
    }

    fun setVolume(vol: Double) {
        mainHandler.post {
            try {
                currentSession?.volume = vol.coerceIn(0.0, 1.0)
            } catch (_: Throwable) {
            }
        }
    }

    fun setMuted(muted: Boolean) {
        mainHandler.post {
            try {
                currentSession?.isMute = muted
            } catch (_: Throwable) {
            }
        }
    }

    fun selectSubtitle(subtitleUrl: String) {
        currentSubUrl = subtitleUrl
        mainHandler.post {
            val client = currentSession?.remoteMediaClient ?: return@post
            val tracks: List<MediaTrack>? = client.mediaInfo?.mediaTracks
            if (subtitleUrl.isBlank() || tracks.isNullOrEmpty()) {
                client.setActiveMediaTracks(longArrayOf())
                return@post
            }
            val subIdx = pendingPayload?.subtitles?.indexOfFirst { it.url == subtitleUrl } ?: -1
            val textTracks = tracks.filter { it.type == MediaTrack.TYPE_TEXT }
            val chosen = if (subIdx in textTracks.indices) textTracks[subIdx] else textTracks.firstOrNull()
            if (chosen != null) {
                client.setActiveMediaTracks(longArrayOf(chosen.id))
            } else {
                client.setActiveMediaTracks(longArrayOf())
            }
        }
    }

    fun stopAndDisconnect() {
        pendingPayload = null
        mainHandler.post {
            try {
                castPlayer?.stop()
                sessionManager?.endCurrentSession(true)
            } catch (_: Throwable) {
            }
        }
    }

    fun onResume() {
        mainHandler.post {
            sessionManager?.currentCastSession?.let {
                if (it.isConnected) attachSession(it)
            }
        }
    }

    fun release() {
        mainHandler.post {
            try {
                currentSession?.let { detachSession(it) }
                sessionManager?.removeSessionManagerListener(sessionListener, CastSession::class.java)
                castPlayer?.release()
            } catch (_: Throwable) {
            }
        }
    }

    private fun attachSession(session: CastSession) {
        currentSession = session
        session.remoteMediaClient?.let { rmc ->
            rmc.registerCallback(remoteMediaCallback)
            rmc.addProgressListener(progressListener, 1000L)
        }
        onStateUpdate(
            CastState(
                connected = true,
                mode = "chromecast",
                deviceName = session.castDevice?.friendlyName ?: "Chromecast",
                title = pendingPayload?.title,
                streamUrl = pendingPayload?.rawStreamUrl,
                isPlaying = true,
                volume = session.volume.coerceIn(0.0, 1.0),
                muted = session.isMute,
                activeSubUrl = currentSubUrl,
                subtitles = pendingPayload?.subtitles ?: emptyList(),
                reconnecting = false
            )
        )
    }

    private fun detachSession(session: CastSession) {
        try {
            session.remoteMediaClient?.unregisterCallback(remoteMediaCallback)
            session.remoteMediaClient?.removeProgressListener(progressListener)
        } catch (_: Throwable) {
        }
        if (currentSession == session) {
            currentSession = null
        }
    }
}
