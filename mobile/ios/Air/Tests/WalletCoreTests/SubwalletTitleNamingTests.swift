import Testing
@testable import WalletCore

@Suite("Subwallet Title Naming")
struct SubwalletTitleNamingTests {
    struct BaseTitleCase: Sendable {
        let title: String
        let expected: String
    }

    struct NextTitleCase: Sendable {
        let baseTitle: String
        let existingTitles: [String]
        let expected: String
    }

    static let baseTitleCases: [BaseTitleCase] = [
        .init(title: "MyWallet", expected: "MyWallet"),
        .init(title: "MyWallet .2", expected: "MyWallet"),
        .init(title: "MyWallet.2", expected: "MyWallet"),
        .init(title: "My Wallet 2", expected: "My Wallet 2"),
        .init(title: "My Wallet 2.3", expected: "My Wallet 2"),
        .init(title: "Wallet.v4R2", expected: "Wallet.v4R2"),
    ]

    static let nextTitleCases: [NextTitleCase] = [
        .init(
            baseTitle: "MyWallet",
            existingTitles: ["MyWallet"],
            expected: "MyWallet .2"
        ),
        .init(
            baseTitle: "MyWallet",
            existingTitles: ["MyWallet", "MyWallet .2"],
            expected: "MyWallet .3"
        ),
        .init(
            baseTitle: "MyWallet",
            existingTitles: ["MyWallet", "MyWallet .2", "MyWallet.3"],
            expected: "MyWallet .4"
        ),
        .init(
            baseTitle: "My Wallet 2",
            existingTitles: ["My Wallet 2"],
            expected: "My Wallet 2.2"
        ),
        .init(
            baseTitle: "My Wallet 2",
            existingTitles: ["My Wallet 2", "My Wallet 2.2"],
            expected: "My Wallet 2.3"
        ),
        .init(
            baseTitle: "My Wallet 3",
            existingTitles: ["My Wallet 2", "My Wallet 2.2", "My Wallet 2.3"],
            expected: "My Wallet 3.2"
        ),
    ]

    @Test(arguments: Self.baseTitleCases)
    func `base title strips only subwallet suffixes`(testCase: BaseTitleCase) {
        #expect(SubwalletTitleNaming.baseTitle(from: testCase.title) == testCase.expected)
    }

    @Test(arguments: Self.nextTitleCases)
    func `next title follows subwallet numbering format`(testCase: NextTitleCase) {
        #expect(
            SubwalletTitleNaming.nextTitle(
                baseTitle: testCase.baseTitle,
                existingTitles: testCase.existingTitles
            ) == testCase.expected
        )
    }
}
