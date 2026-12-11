package io.mywallet.app_air.uiagent.viewControllers.threadList

import android.text.InputFilter

/** The server's limit for a chat's title, in characters as it counts them (`char_length`), not in UTF-16 units */
internal object AgentChatTitleLimit {
    const val MAX_LENGTH = 80

    // The title's count of characters shows once this few are left
    private const val COUNTER_THRESHOLD = 20

    /** Keeps a typed or pasted edit within the limit, cutting what it adds without splitting a character */
    val inputFilter = InputFilter { source, start, end, dest, dstart, dend ->
        val kept = Character.codePointCount(dest, 0, dest.length) -
            Character.codePointCount(dest, dstart, dend)
        val room = MAX_LENGTH - kept
        when {
            Character.codePointCount(source, start, end) <= room -> null
            room <= 0 -> ""
            else -> source.subSequence(start, Character.offsetByCodePoints(source, start, room))
        }
    }

    /** [title] cut at the limit, without splitting a character */
    fun limit(title: String): String {
        if (title.codePointCount(0, title.length) <= MAX_LENGTH) return title
        return title.substring(0, title.offsetByCodePoints(0, MAX_LENGTH))
    }

    /** "72/80" once the title is near the limit, otherwise `null` */
    fun counterText(title: CharSequence): String? {
        val count = Character.codePointCount(title, 0, title.length)
        return if (count > MAX_LENGTH - COUNTER_THRESHOLD) "$count/$MAX_LENGTH" else null
    }
}
