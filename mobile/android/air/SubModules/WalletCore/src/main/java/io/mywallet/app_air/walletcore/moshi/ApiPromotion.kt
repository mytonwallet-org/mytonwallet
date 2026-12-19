package io.mywallet.app_air.walletcore.moshi

import com.squareup.moshi.JsonClass
import io.mywallet.app_air.walletcore.WalletCore
import org.json.JSONObject

private val officeActions = setOf("openAppStore", "openMintCardModal", "openInAppBrowser")
private val bannerSubdomain = Regex("""(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+mywallet\.io""")
private val bannerExplorers = setOf(
    "tonscan.org",
    "testnet.tonscan.org",
    "tonviewer.com",
    "testnet.tonviewer.com",
    "actonscan.com"
)

@JsonClass(generateAdapter = true)
data class ApiPromotion(
    val id: String,
    val kind: String,
    val cardOverlay: CardOverlay? = null,
    val modal: Modal? = null,
    val infoBanner: InfoBanner? = null,
    val linkedBannerId: String? = null
) {

    companion object {
        fun fromJson(jsonObject: JSONObject): ApiPromotion? = try {
            val adapter = WalletCore.moshi.adapter(ApiPromotion::class.java)
            adapter.fromJson(jsonObject.toString())
        } catch (_: Exception) {
            null
        }
    }

    @JsonClass(generateAdapter = true)
    data class InfoBanner(
        val title: String,
        val description: String,
        val actionButton: ActionButton,
        val textValues: Map<String, String> = emptyMap(),
        val isCritical: Boolean = false
    ) {
        @JsonClass(generateAdapter = true)
        data class ActionButton(
            val title: String,
            val onClickAction: String,
            val chain: String? = null,
            val providerName: String? = null,
            val url: String? = null
        ) {
            val isOfficeAction: Boolean get() = onClickAction in officeActions

            val browserUrl: String?
                get() {
                    if (onClickAction != "openInAppBrowser" || url == null ||
                        !url.startsWith("https://") || url.length > 1024 ||
                        url.any { it !in '!'..'~' || it == '\\' }
                    ) {
                        return null
                    }
                    val host = url.removePrefix("https://").takeWhile { it !in "/?#" }
                    return url.takeIf {
                        host.length <= 253 &&
                            (host in bannerExplorers || bannerSubdomain.matches(host))
                    }
                }
        }
    }

    @JsonClass(generateAdapter = true)
    data class CardOverlay(val mascotIcon: MascotIcon? = null, val onClickAction: String) {
        @JsonClass(generateAdapter = true)
        data class MascotIcon(
            val url: String,
            val top: Double,
            val right: Double,
            val height: Double,
            val width: Double,
            val rotation: Double
        )
    }

    @JsonClass(generateAdapter = true)
    data class Modal(
        val backgroundImageUrl: String,
        val backgroundFallback: String,
        val heroImageUrl: String? = null,
        val title: String,
        val titleColor: String? = null,
        val description: String,
        val descriptionColor: String? = null,
        val availabilityIndicator: String? = null,
        val actionButton: ActionButton? = null
    ) {
        @JsonClass(generateAdapter = true)
        data class ActionButton(val title: String, val url: String)
    }
}
