package com.netflex.app.cast

import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

object QrCodeGenerator {
    fun generateSvgDataUri(content: String, sizePx: Int = 240): String? {
        if (content.isBlank()) return null
        return try {
            val hints = hashMapOf<EncodeHintType, Any>(
                EncodeHintType.MARGIN to 2,
                EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M,
                EncodeHintType.CHARACTER_SET to "UTF-8"
            )
            val matrix = QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, 0, 0, hints)
            val width = matrix.width
            val height = matrix.height
            val pathData = StringBuilder(width * height * 2)
            for (y in 0 until height) {
                for (x in 0 until width) {
                    if (matrix.get(x, y)) {
                        pathData.append("M").append(x).append(",").append(y).append("h1v1h-1z")
                    }
                }
            }
            val svg = buildString {
                append("""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 $width $height" width="$sizePx" height="$sizePx" shape-rendering="crispEdges">""")
                append("""<rect width="100%" height="100%" fill="#ffffff"/>""")
                append("""<path fill="#000000" d="$pathData"/>""")
                append("</svg>")
            }
            val encoded = URLEncoder.encode(svg, StandardCharsets.UTF_8.name()).replace("+", "%20")
            "data:image/svg+xml;charset=utf-8,$encoded"
        } catch (_: Throwable) {
            null
        }
    }
}
