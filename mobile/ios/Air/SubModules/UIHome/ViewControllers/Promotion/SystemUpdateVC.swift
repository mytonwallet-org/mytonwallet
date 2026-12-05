import UIComponents
import UIKit
import WalletContext
import WalletCore

private let MACOS_UPDATE_SETTINGS_URL = URL(string: "x-apple.systempreferences:com.apple.Software-Update-Settings.extension")!
private let MACOS_UPDATE_GUIDE_URL = URL(string: "https://support.apple.com/108382")!

public final class SystemUpdateVC: WViewController {
    private let platform: SystemUpdateNotice.Platform
    private let scrollView = UIScrollView()
    private let content = UIStackView()
    private lazy var preferredScrollHeight = scrollView.contentLayoutGuide.heightAnchor.constraint(equalTo: scrollView.frameLayoutGuide.heightAnchor)
    private let updateButton: WButton?
    private var suggestions: [AgentSuggestionButton] = []
    private var sheetHeight: CGFloat = 600

    public init(platform: SystemUpdateNotice.Platform = .current) {
        self.platform = platform
        updateButton = platform == .macos ? WButton(style: .primary) : nil
        super.init(nibName: nil, bundle: nil)
        preferredContentSize = CGSize(width: 440, height: sheetHeight)
    }

    @available(*, unavailable)
    public required init?(coder: NSCoder) { nil }

    public override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .air.sheetBackground
        configureNavigationItemWithTransparentBackground()
        addCloseNavigationItemIfNeeded()
        configureContent()
        let sheet = navigationController?.sheetPresentationController
        sheet?.prefersGrabberVisible = false
    }

    public override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        guard content.bounds.width > 0 else { return }
        let bottomInset = updateButton.map { max(0, scrollView.frame.maxY - $0.frame.minY) + 16 } ?? view.safeAreaInsets.bottom
        if abs(scrollView.contentInset.bottom - bottomInset) > 0.5 {
            preferredScrollHeight.constant = -bottomInset
            scrollView.contentInset.bottom = bottomInset
            scrollView.verticalScrollIndicatorInsets.bottom = bottomInset
        }
        for button in suggestions { button.preferredMaxLayoutWidth = content.bounds.width }
        let height = content.systemLayoutSizeFitting(
            CGSize(width: content.bounds.width, height: 0),
            withHorizontalFittingPriority: .required,
            verticalFittingPriority: .fittingSizeLevel
        ).height + 48 + bottomInset
        // The navigation controller adds its bar to the child's preferred size.
        let preferredHeight = height - (navigationController?.navigationBar.bounds.height ?? 0)
        if abs(preferredContentSize.height - preferredHeight) > 1 {
            preferredContentSize.height = preferredHeight
        }
        let presentationSize = CGSize(width: preferredContentSize.width, height: height)
        if navigationController?.preferredContentSize != presentationSize {
            navigationController?.preferredContentSize = preferredContentSize
        }
        let detentHeight = height - view.safeAreaInsets.bottom
        let hasHeightChanged = abs(sheetHeight - detentHeight) > 1
        sheetHeight = detentHeight
        guard let sheet = navigationController?.sheetPresentationController else { return }
        let identifier: UISheetPresentationController.Detent.Identifier = isPresentedInRegularWidthWindow ? .large : .init("system-update")
        if sheet.selectedDetentIdentifier != identifier {
            sheet.detents = isPresentedInRegularWidthWindow ? [.large()] : [
                .custom(identifier: identifier) { [weak self] context in
                    min(self?.sheetHeight ?? 600, context.maximumDetentValue)
                },
            ]
            sheet.selectedDetentIdentifier = identifier
        } else if hasHeightChanged {
            sheet.invalidateDetents()
        }
    }

    private func configureContent() {
        scrollView.alwaysBounceVertical = false
        scrollView.contentInsetAdjustmentBehavior = .never
        if #available(iOS 26, *) {
            scrollView.topEdgeEffect.isHidden = true
            scrollView.bottomEdgeEffect.isHidden = true
        }
        view.addSubview(scrollView)
        content.axis = .vertical
        content.spacing = 20
        scrollView.addSubview(content)

        let icon = UIImageView(image: UIImage(systemName: "checkmark.shield.fill"))
        icon.preferredSymbolConfiguration = .init(pointSize: 56, weight: .regular)
        icon.tintColor = view.tintColor
        icon.contentMode = .scaleAspectFit
        icon.isAccessibilityElement = false
        content.addArrangedSubview(icon)
        content.setCustomSpacing(24, after: icon)

        let titleLabel = makeLabel(L10n.systemUpdateTitle(os: platform.rawValue), style: .screenTitle)
        titleLabel.textAlignment = .center
        titleLabel.accessibilityTraits.insert(.header)
        titleLabel.accessibilityIdentifier = "system_update.title"
        content.addArrangedSubview(titleLabel)

        let description = lang("$system_update_description")
        let descriptionLabel = makeLabel(description, style: .callout)
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = 4
        descriptionLabel.attributedText = NSAttributedString(string: description, attributes: [.paragraphStyle: paragraph])
        content.addArrangedSubview(descriptionLabel)

        let suggestionStack = UIStackView()
        suggestionStack.axis = .vertical
        suggestionStack.alignment = .leading
        suggestionStack.spacing = AgentSuggestionButton.spacing
        for (key, identifier) in [
            ("$system_update_how_update", "system_update.ask_update"),
            ("$system_update_recent_attacks", "system_update.ask_attacks"),
            ("$system_update_wallet_safe", "system_update.ask_security"),
        ] {
            let button = AgentSuggestionButton()
            let question = lang(key)
            button.configure(title: question, showsArrow: true)
            button.maximumNumberOfLines = 0
            button.accessibilityIdentifier = identifier
            let query = key == "$system_update_recent_attacks" ? "\(question): Coruna, DarkSword" : question
            button.addAction(UIAction { [weak self] _ in self?.askAgent(query) }, for: .touchUpInside)
            suggestions.append(button)
            suggestionStack.addArrangedSubview(button)
            button.widthAnchor.constraint(lessThanOrEqualTo: suggestionStack.widthAnchor).isActive = true
        }
        content.addArrangedSubview(suggestionStack)

        let spacer = UIView()
        content.addArrangedSubview(spacer)
        content.setCustomSpacing(0, after: spacer)

        let stepsKey = platform == .macos ? "$system_update_macos_steps_description" : "$system_update_steps_description"
        let steps = makeLabel(lang(stepsKey), style: .bodyEmphasized)
        let stepsContainer = UIStackView(arrangedSubviews: [steps])
        stepsContainer.isLayoutMarginsRelativeArrangement = true
        stepsContainer.directionalLayoutMargins = .init(top: 32, leading: 0, bottom: 24, trailing: 0)
        content.addArrangedSubview(stepsContainer)

        for subview in [scrollView, content, icon] {
            subview.translatesAutoresizingMaskIntoConstraints = false
        }
        preferredScrollHeight.priority = .defaultLow
        NSLayoutConstraint.activate([
            scrollView.topAnchor.constraint(equalTo: view.topAnchor),
            scrollView.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            scrollView.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            scrollView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            content.topAnchor.constraint(equalTo: scrollView.contentLayoutGuide.topAnchor, constant: 24),
            content.leadingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.leadingAnchor, constant: 24),
            content.trailingAnchor.constraint(equalTo: scrollView.contentLayoutGuide.trailingAnchor, constant: -24),
            content.bottomAnchor.constraint(equalTo: scrollView.contentLayoutGuide.bottomAnchor, constant: -24),
            content.widthAnchor.constraint(equalTo: scrollView.frameLayoutGuide.widthAnchor, constant: -48),
            icon.heightAnchor.constraint(equalToConstant: 64),
            preferredScrollHeight,
            spacer.heightAnchor.constraint(greaterThanOrEqualToConstant: 0),
        ])
        if let updateButton { configureMacUpdateButton(updateButton) }
    }

    private func configureMacUpdateButton(_ updateButton: WButton) {
        updateButton.setTitle(lang("$system_update_update_now"), for: .normal)
        updateButton.accessibilityIdentifier = "system_update.update"
        updateButton.addAction(UIAction { _ in
            UIApplication.shared.open(MACOS_UPDATE_SETTINGS_URL) { didOpen in
                if !didOpen { UIApplication.shared.open(MACOS_UPDATE_GUIDE_URL) }
            }
        }, for: .touchUpInside)
        let bottomEdgeEffect = EdgeEffectView()
        bottomEdgeEffect.update(content: .air.sheetBackground, blur: true, alpha: 0.85, edge: .bottom, edgeSize: 48)
        view.addSubview(bottomEdgeEffect)
        view.addSubview(updateButton)

        bottomEdgeEffect.translatesAutoresizingMaskIntoConstraints = false
        updateButton.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            bottomEdgeEffect.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            bottomEdgeEffect.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            bottomEdgeEffect.topAnchor.constraint(equalTo: updateButton.topAnchor, constant: -16),
            bottomEdgeEffect.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            updateButton.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 24),
            updateButton.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -24),
            updateButton.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -16),
            updateButton.heightAnchor.constraint(greaterThanOrEqualToConstant: 50),
        ])
    }

    private func askAgent(_ question: String) {
        let query = "\(L10n.systemUpdateTitle(os: platform.rawValue))\n\n\(question)"
        dismiss(animated: true) {
            AppActions.showAgent(query: query)
        }
    }

    private func makeLabel(_ text: String, style: WTextStyle) -> UILabel {
        let label = UILabel()
        label.text = text
        label.font = WTypography.uiFont(style, scaling: .dynamic)
        label.adjustsFontForContentSizeCategory = true
        label.numberOfLines = 0
        label.textColor = .label
        return label
    }
}
