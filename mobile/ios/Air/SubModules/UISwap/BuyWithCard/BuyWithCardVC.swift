//
//  BuyWithCardVC.swift
//  UISwap
//
//  Created by Sina on 5/14/24.
//

import WebKit
import UIKit
import UIComponents
import WalletCore
import WalletContext
import SwiftUI
import Perception
import SwiftNavigation

public class BuyWithCardVC: WViewController {
    
    let model: BuyWithCardModel
    var observer: ObserveToken?
    /// The providers whose documents the user accepted for this screen only, without "Don't show again"
    private var consentedProviderNames: Set<String> = []
    private var pendingConsentAlert: WAlertController?
    
    /// Nil when no currency is offered on this chain, so the caller refuses instead of pushing a screen
    /// that has nothing to show.
    public init?(accountContext: AccountContext, chain: ApiChain, selectedCurrency: MBaseCurrency? = nil) {
        guard let model = BuyWithCardModel(accountContext: accountContext, chain: chain, selectedCurrency: selectedCurrency ?? TokenStore.baseCurrency) else {
            return nil
        }
        self.model = model
        if let selectedCurrency, model.supportedCurrencies.contains(selectedCurrency) {
            model.selectedCurrency = selectedCurrency
        }
        super.init(nibName: nil, bundle: nil)
    }
    
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }
    
    public override func viewDidLoad() {
        super.viewDidLoad()
        setupViews()
        WalletCoreData.add(eventObserver: self)
        observer = observe { [weak self] in
            guard let self else { return }
            loadOnramp(currency: model.selectedCurrency)
        }
    }

    public override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if let pendingConsentAlert {
            self.pendingConsentAlert = nil
            present(pendingConsentAlert, animated: true)
        }
    }

    private let webView = WKWebView()
    private func setupViews() {
        title = lang("Buy with Card")
        navigationItem.titleView = HostingView {
            BuyWithCardHeader(model: model)
        }
        addCloseNavigationItemIfNeeded()
        
        webView.isOpaque = false
        webView.translatesAutoresizingMaskIntoConstraints = false
        if #available(iOS 26, *) {
            webView.scrollView.topEdgeEffect.style = .hard
        }
        
        view.addSubview(webView)
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: view.topAnchor),
            webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            webView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
        ])
    }
    
    private func loadOnramp(currency: MBaseCurrency) {
        // Last checkpoint before a provider URL is built: a currency dropped by the server must
        // never reach the web view, whichever provider would serve it.
        guard model.supportedCurrencies.contains(currency) else { return }

        let documents: ProviderDocuments = currency == .RUB ? .avanchange : .moonpay
        guard AppStorageHelper.areProviderTermsAccepted(documents.terms) || consentedProviderNames.contains(documents.providerName) else {
            requestConsent(to: documents)
            return
        }

        if currency == .RUB {
            open(url: model.account.dreamwalkersLink)
        } else {
            guard model.account.getAddress(chain: model.chain) != nil else { return }
            let addressByChain = model.account.byChain.mapValues { $0.address }
            Task {
                let activeTheme = ResolvedTheme(traitCollection: traitCollection)
                do {
                    let url = try await Api.getMoonpayOnrampUrl(
                        params: MoonpayOnrampParams(
                            chain: model.chain,
                            addressByChain: addressByChain,
                            theme: activeTheme,
                            currency: currency
                        )
                    ).url
                    open(url: url)
                } catch {
                    showAlert(error: error)
                }
            }
        }
    }
    
    /// The widget waits for consent, and leaving the dialog with Cancel closes the screen
    private func requestConsent(to documents: ProviderDocuments) {
        guard presentedViewController == nil else { return }
        let alert = makeProviderTermsAlert(
            documents: documents,
            onContinue: { [weak self] in
                guard let self else { return }
                // The region may become limited while the dialog is open, and the entry points then hide Buy
                guard !ConfigStore.shared.shouldRestrictOnRamp else {
                    close()
                    return
                }
                consentedProviderNames.insert(documents.providerName)
                loadOnramp(currency: model.selectedCurrency)
            },
            onCancel: { [weak self] in
                self?.close()
            }
        )
        if viewIfLoaded?.window == nil {
            pendingConsentAlert = alert
        } else {
            present(alert, animated: true)
        }
    }

    private func close() {
        if navigationController?.viewControllers.first === self || navigationController == nil {
            dismiss(animated: true)
        } else {
            navigationController?.popViewController(animated: true)
        }
    }

    private func open(url string: String?) {
        if let string, let url = URL(string: string) {
            webView.load(URLRequest(url: url))
        }
    }

}

extension BuyWithCardVC: WalletCoreData.EventsObserver {
    /// An already open screen must follow the server narrowing the allowed currencies: leave
    /// entirely when nothing is left, otherwise move to a still allowed currency, which reloads
    /// the web view through the existing observer.
    public func walletCore(event: WalletCoreData.Event) {
        guard case .configChanged = event else { return }
        guard let currency = OnRampCurrencyPolicy.preferredCurrency(
            for: model.chain,
            preferences: [model.selectedCurrency]
        ) else {
            close()
            return
        }
        model.selectedCurrency = currency
    }
}
