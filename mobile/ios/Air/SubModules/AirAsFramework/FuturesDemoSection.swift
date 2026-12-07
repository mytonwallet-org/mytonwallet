#if DEBUG
import SwiftUI
import UIKit
import UIComponents
import WalletContext
import WalletCore

/// The Futures states the demo menu puts the screens in, to look at on a device without a guard server or money. They
/// last until turned off or the app restarts.
struct FuturesDemoSection: View {
    @State private var areSamplePositionsShown = false
    @State private var isLiquidationRiskForced = false
    @State private var isDataOutdatedForced = false
    @State private var shouldExpireQuotesSoon = false
    @State private var regionAccess: PerpsRegionAccess? = nil

    var body: some View {
        Section {
            Toggle("Sample positions", isOn: $areSamplePositionsShown)
            Toggle("Positions near liquidation", isOn: $isLiquidationRiskForced)
            Toggle("Data didn't update", isOn: $isDataOutdatedForced)
            Toggle("Prices in review expire in 5 s", isOn: $shouldExpireQuotesSoon)
            Picker("Region", selection: $regionAccess) {
                Text("As the backend says")
                    .tag(Optional<PerpsRegionAccess>.none)
                ForEach(PerpsRegionAccess.allCases, id: \.self) { access in
                    Text(access.rawValue)
                        .tag(Optional(access))
                }
            }
            .pickerStyle(.navigationLink)
        } header: {
            Text("Futures")
        } footer: {
            Text("Sample positions stand in for your Futures account, and nothing they do is sent.")
        }
        .onAppear {
            areSamplePositionsShown = PerpsSampleAccount.isShown
            isLiquidationRiskForced = PerpsDemo.shared.isLiquidationRiskForced
            isDataOutdatedForced = PerpsDemo.shared.isDataOutdatedForced
            shouldExpireQuotesSoon = PerpsDemo.shared.shouldExpireQuotesSoon
            regionAccess = ConfigStore.shared.perpsRegionAccessOverride
        }
        .onChange(of: areSamplePositionsShown) { areSamplePositionsShown in
            guard areSamplePositionsShown != PerpsSampleAccount.isShown else { return }
            PerpsSampleAccount.setShown(areSamplePositionsShown)
            guard areSamplePositionsShown else { return }
            // Futures itself shows them
            topViewController()?.dismiss(animated: true) {
                AppActions.showPerps(accountId: AccountStore.currentAccountId)
            }
        }
        .onChange(of: isLiquidationRiskForced) { isLiquidationRiskForced in
            PerpsDemo.shared.isLiquidationRiskForced = isLiquidationRiskForced
        }
        .onChange(of: isDataOutdatedForced) { isDataOutdatedForced in
            PerpsDemo.shared.isDataOutdatedForced = isDataOutdatedForced
        }
        .onChange(of: shouldExpireQuotesSoon) { shouldExpireQuotesSoon in
            PerpsDemo.shared.shouldExpireQuotesSoon = shouldExpireQuotesSoon
        }
        .onChange(of: regionAccess) { regionAccess in
            ConfigStore.shared.perpsRegionAccessOverride = regionAccess
        }
    }
}
#endif
