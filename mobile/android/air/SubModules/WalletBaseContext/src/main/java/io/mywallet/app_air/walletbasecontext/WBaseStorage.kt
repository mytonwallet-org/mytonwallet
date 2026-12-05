package io.mywallet.app_air.walletbasecontext

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.localization.WLanguage
import io.mywallet.app_air.walletbasecontext.models.MBaseCurrency
import io.mywallet.app_air.walletbasecontext.utils.ApplicationContextHolder
import org.json.JSONObject

// BaseStorage is used to store common data which can be accessed/modified through the `main applications` and `widgets`.
object WBaseStorage {
    private lateinit var sharedPreferences: SharedPreferences

    private const val CACHE_PREF_NAME = "base"

    private const val CACHE_ACTIVE_LANGUAGE = "language"
    private const val CACHE_BASE_CURRENCY = "baseCurrency"
    private const val CACHE_WIDGET_CONFIG = "widgetConfig."

    var isInitialized = false
        private set
    private var cachedLanguage: String? = null

    fun init(context: Context) {
        isInitialized = true
        sharedPreferences =
            context.applicationContext.getSharedPreferences(CACHE_PREF_NAME, Context.MODE_PRIVATE)
        cachedLanguage = null
    }

    private fun resolveSystemLanguageCode(): String? {
        val context = try {
            ApplicationContextHolder.applicationContext
        } catch (_: UninitializedPropertyAccessException) {
            return null
        }
        return LocaleController.resolveSystemLanguageCode(context)
    }

    fun getActiveLanguage(): String {
        cachedLanguage?.let {
            // Cached language is valid, since we either invalidate it by calling `init` or set the new language on WBaseStorage
            return it
        }

        val resolvedLanguage =
            LocaleController.appSpecificLanguageCode()
                ?: resolveSystemLanguageCode()
                ?: sharedPreferences.getString(
                    CACHE_ACTIVE_LANGUAGE,
                    WLanguage.ENGLISH.langCode
                ) ?: WLanguage.ENGLISH.langCode
        cachedLanguage = resolvedLanguage
        return resolvedLanguage
    }

    fun setActiveLanguage(value: String) {
        cachedLanguage = value
        sharedPreferences.edit { putString(CACHE_ACTIVE_LANGUAGE, value) }
    }

    fun getBaseCurrency(): MBaseCurrency? = sharedPreferences.getString(CACHE_BASE_CURRENCY, null)
        ?.let { MBaseCurrency.parse(it) }
        ?: MBaseCurrency.USD

    fun setBaseCurrency(value: String) {
        sharedPreferences.edit { putString(CACHE_BASE_CURRENCY, value) }
    }

    fun tokenIdentitySnapshot(): JSONObject = JSONObject().apply {
        for (key in sharedPreferences.all.keys.filter { it.startsWith(CACHE_WIDGET_CONFIG) }) {
            getWidgetConfigurations(key.removePrefix(CACHE_WIDGET_CONFIG).toIntOrNull())?.let {
                put(key, it)
            }
        }
    }

    fun saveTokenIdentitySnapshot(snapshot: JSONObject) {
        val editor = sharedPreferences.edit()
        for (key in snapshot.keys()) editor.putString(key, snapshot.getJSONObject(key).toString())
        check(editor.commit())
    }

    fun getWidgetConfigurations(appWidgetId: Int?): JSONObject? {
        val jsonString = sharedPreferences.getString("$CACHE_WIDGET_CONFIG$appWidgetId", null)
        return jsonString?.let {
            try {
                JSONObject(it)
            } catch (_: Exception) {
                null
            }
        }
    }

    fun setWidgetConfigurations(appWidgetId: Int, config: JSONObject?) {
        val key = "$CACHE_WIDGET_CONFIG$appWidgetId"
        sharedPreferences.edit {
            config?.let {
                putString(key, config.toString())
            } ?: run {
                remove(key)
            }
        }
    }
}
