package com.netflex.app.cast

import android.content.Context
import android.net.Uri
import androidx.annotation.OptIn
import androidx.media3.cast.CastPlayer
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import com.google.android.gms.cast.framework.CastContext

@OptIn(UnstableApi::class)
object Media3CastHelper {

    fun resolveMimeType(streamUrl: String, formatHint: String): String {
        val hint = formatHint.trim().lowercase()
        val lower = streamUrl.lowercase()
        return when {
            hint == "hls" || lower.contains(".m3u8") -> MimeTypes.APPLICATION_M3U8
            hint == "dash" || lower.contains(".mpd") -> MimeTypes.APPLICATION_MPD
            lower.contains(".webm") -> MimeTypes.VIDEO_WEBM
            lower.contains(".mkv") -> MimeTypes.VIDEO_MATROSKA
            else -> MimeTypes.VIDEO_MP4
        }
    }

    fun buildMediaItem(
        payload: CastMediaPayload,
        streamUrlOverride: String? = null,
        subtitleProxyBuilder: ((CastSubtitle) -> String)? = null,
    ): MediaItem {
        val resolvedUrl = (streamUrlOverride ?: payload.streamUrl).ifBlank { payload.rawStreamUrl }
        val mimeType = resolveMimeType(resolvedUrl, payload.format)

        val subConfigs = payload.subtitles.mapIndexed { idx, sub ->
            val subUri = Uri.parse(subtitleProxyBuilder?.invoke(sub) ?: sub.url)
            MediaItem.SubtitleConfiguration.Builder(subUri)
                .setMimeType(MimeTypes.TEXT_VTT)
                .setLanguage("en")
                .setLabel(sub.name.ifBlank { "Track ${idx + 1}" })
                .setSelectionFlags(if (sub.url == payload.activeSubUrl) C.SELECTION_FLAG_DEFAULT else 0)
                .build()
        }

        val metadata = MediaMetadata.Builder()
            .setTitle(payload.title)
            .apply {
                payload.posterUrl?.let { setArtworkUri(Uri.parse(it)) }
            }
            .build()

        return MediaItem.Builder()
            .setUri(Uri.parse(resolvedUrl))
            .setMimeType(mimeType)
            .setMediaMetadata(metadata)
            .setSubtitleConfigurations(subConfigs)
            .build()
    }

    fun createCastPlayer(castContext: CastContext): CastPlayer = CastPlayer(castContext)

    fun createLocalExoPlayer(context: Context): ExoPlayer = ExoPlayer.Builder(context).build()
}
