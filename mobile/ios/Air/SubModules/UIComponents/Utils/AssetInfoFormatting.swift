import Foundation
import WalletContext
import WalletCore

@MainActor
public enum AssetInfoFormatting {
    public static func compactCurrency(_ value: Double, currency: MBaseCurrency, maximumFractionDigits: Int = 2) -> String {
        let number = compactNumber(value, maximumFractionDigits: maximumFractionDigits)
        return currency.sign.count == 1 && currency.sign != "₽"
            ? "\(currency.sign)\(number)"
            : "\(number) \(currency.sign)"
    }

    public static func compactNumber(_ value: Double, maximumFractionDigits: Int = 2) -> String {
        let magnitude = abs(value)
        let (scaled, suffix): (Double, String) = if magnitude >= 1_000_000_000 {
            (value / 1_000_000_000, "B")
        } else if magnitude >= 1_000_000 {
            (value / 1_000_000, "M")
        } else if magnitude >= 1_000 {
            (value / 1_000, "K")
        } else {
            (value, "")
        }

        return scaled.formatted(
            .number
                .locale(LocalizationSupport.shared.locale)
                .precision(.fractionLength(0...maximumFractionDigits))
        ) + suffix
    }
}
