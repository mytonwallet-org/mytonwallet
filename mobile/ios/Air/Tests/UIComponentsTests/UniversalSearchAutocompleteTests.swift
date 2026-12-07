import Testing
import UIComponents
import UIKit
import WalletResources

@MainActor
@Suite("Universal search autocomplete")
struct UniversalSearchAutocompleteTests {
    @Test
    func `the agent hint stays after letters typed before the search answers them`() {
        let (window, field) = makeSearchField()
        defer { window.isHidden = true }
        let agent = UniversalSearchAutocomplete(suggestion: "zzqxjw kvq", actionTitle: "Ask Agent", style: .agent)
        field.configuration = .init(text: "zzqxjw kvq", placeholder: "Search", autocomplete: agent)
        field.layoutIfNeeded()
        #expect(shownHint(in: field) == "zzqxjw kvq — Ask Agent")

        field.configuration = .init(text: "zzqxjw kvqz", placeholder: "Search", autocomplete: agent)
        field.layoutIfNeeded()
        #expect(shownHint(in: field) == "zzqxjw kvqz — Ask Agent")
    }

    @Test
    func `a completion the typed text leaves hides its hint`() {
        let (window, field) = makeSearchField()
        defer { window.isHidden = true }
        let token = UniversalSearchAutocomplete(suggestion: "Toncoin", actionTitle: "Open Token")
        field.configuration = .init(text: "Ton", placeholder: "Search", autocomplete: token)
        field.layoutIfNeeded()
        #expect(shownHint(in: field) == "Toncoin — Open Token")

        field.configuration = .init(text: "Tonx", placeholder: "Search", autocomplete: token)
        field.layoutIfNeeded()
        #expect(shownHint(in: field) == nil)
    }

    private func makeSearchField() -> (UIWindow, UniversalSearchFieldView) {
        _ = WalletResourcesBundle.bundle.load()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 402, height: 874))
        let controller = UIViewController()
        window.rootViewController = controller
        let field = UniversalSearchFieldView(configuration: .init(placeholder: "Search"))
        field.translatesAutoresizingMaskIntoConstraints = true
        field.frame = CGRect(x: 0, y: 400, width: 402, height: 60)
        controller.view.addSubview(field)
        window.makeKeyAndVisible()
        field.setPresentation(.search, animated: false)
        field.layoutIfNeeded()
        // The completion follows the caret at the end of the text, which an edited field has
        #expect(field.focus())
        return (window, field)
    }

    /// The text of the label that draws the completion, when it and every view above it up to the field are shown
    private func shownHint(in field: UniversalSearchFieldView) -> String? {
        hintLabels(in: field).first { label in
            sequence(first: label as UIView, next: \.superview)
                .prefix { $0 !== field.superview }
                .allSatisfy { !$0.isHidden && $0.alpha > 0 }
        }?.text
    }

    private func hintLabels(in view: UIView) -> [UILabel] {
        let own = (view as? UILabel).flatMap { $0.text?.contains(" — ") == true ? [$0] : nil } ?? []
        return own + view.subviews.flatMap { hintLabels(in: $0) }
    }
}
