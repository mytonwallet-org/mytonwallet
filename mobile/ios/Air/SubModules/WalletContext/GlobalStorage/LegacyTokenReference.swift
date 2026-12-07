import Foundation

/// Compatibility for saved preferences and external links that still name an asset by slug.
public enum LegacyTokenReference {
    private static let bundled = readAliases(at: Bundle.module.url(forResource: "legacyTokenIds", withExtension: "json"))
    private static let saved = readAliases(at: appGroupContainerUrl?.appending(component: "token-id-aliases.json"))

    public static func resolve(_ identifier: String) -> String {
        guard !identifier.contains(":") else { return identifier }
        return bundled[identifier] ?? saved[identifier] ?? identifier
    }

    private static func readAliases(at url: URL?) -> [String: String] {
        guard let url, let data = try? Data(contentsOf: url) else { return [:] }
        return (try? JSONDecoder().decode([String: String].self, from: data)) ?? [:]
    }
}
