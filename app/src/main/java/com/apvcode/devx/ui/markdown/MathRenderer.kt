package com.apvcode.devx.ui.markdown

import android.graphics.Bitmap
import android.graphics.Canvas
import android.util.LruCache
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import ru.noties.jlatexmath.JLatexMathDrawable

/**
 * LaTeX to a picture (JLatexMath, offline). The formula is tidied first (see [MathClean]): unicode signs become commands and
 * `\dfrac`, `\tag` and friends are rewritten, because one character the renderer does not know loses the whole formula.
 * A formula it still cannot parse comes back as null, and the screen shows it as readable text instead.
 */
object MathRenderer {
    class Rendered(val bitmap: ImageBitmap, val width: Int, val height: Int)

    private val FAILED = Any()
    private val cache = LruCache<String, Any>(96)

    fun render(latex: String, sizePx: Float, colorArgb: Int): Rendered? {
        val cleaned = MathClean.clean(latex)
        if (cleaned.isEmpty()) return null
        val key = "${sizePx.toInt()}|$colorArgb|$cleaned"
        cache.get(key)?.let { return it as? Rendered }
        val result = draw(cleaned, sizePx, colorArgb)
        cache.put(key, result ?: FAILED)
        return result
    }

    /** Whether this formula can be drawn at all (the screen then shows the picture, or the text in a frame). Only parses: no bitmap. */
    fun canRender(latex: String): Boolean {
        val cleaned = MathClean.clean(latex)
        if (cleaned.isEmpty()) return false
        return try {
            val drawable = JLatexMathDrawable.builder(cleaned).textSize(30f).padding(0).build()
            drawable.intrinsicWidth > 0 && drawable.intrinsicHeight > 0
        } catch (e: Exception) {
            false
        } catch (e: LinkageError) {
            false
        }
    }

    private fun draw(latex: String, sizePx: Float, colorArgb: Int): Rendered? = try {
        val drawable = JLatexMathDrawable.builder(latex).textSize(sizePx).color(colorArgb).padding(0).build()
        val w = drawable.intrinsicWidth
        val h = drawable.intrinsicHeight
        if (w <= 0 || h <= 0 || w > MAX_DIM || h > MAX_DIM || w.toLong() * h > MAX_PIXELS) {
            null
        } else {
            val bitmap = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
            drawable.setBounds(0, 0, w, h)
            drawable.draw(Canvas(bitmap))
            Rendered(bitmap.asImageBitmap(), w, h)
        }
    } catch (e: Exception) {
        // A formula with a command nobody knows, an unbalanced brace, a missing font: it is drawn as text instead.
        null
    } catch (e: LinkageError) {
        null
    } catch (e: OutOfMemoryError) {
        null
    }

    private const val MAX_DIM = 4096
    private const val MAX_PIXELS = 8_000_000L
}
