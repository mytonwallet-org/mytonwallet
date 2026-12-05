import Foundation

/// Finds a private key or a part of a recovery phrase in text typed into a search, which may then go to no request, link
/// or chat. The SDK decides, so every platform finds the same secrets.
public enum SearchSecret {
    /// The length of 6 words of 3 letters with the characters between them. The SDK finds no secret in a shorter text, so
    /// an ordinary query doesn't wait for it.
    private static let minimumLength = 23

    /// Whether the text is long enough to hold a secret; a shorter one needs no check
    public static func canBeContained(in text: String) -> Bool { text.utf16.count >= minimumLength }

    /// A text the SDK can't check counts as one with a secret
    @concurrent public static func isContained(in text: String) async -> Bool {
        guard canBeContained(in: text) else { return false }
        return (try? await Api.getHasSentSecret(text)) ?? true
    }
}
