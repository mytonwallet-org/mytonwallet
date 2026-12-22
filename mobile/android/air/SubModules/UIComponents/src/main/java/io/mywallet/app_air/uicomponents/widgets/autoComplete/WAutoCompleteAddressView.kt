package io.mywallet.app_air.uicomponents.widgets.autoComplete

import android.content.Context
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import androidx.core.view.children
import androidx.recyclerview.widget.LinearLayoutManager
import androidx.recyclerview.widget.RecyclerView
import io.mywallet.app_air.uicomponents.base.WRecyclerViewAdapter
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.uicomponents.commonViews.AddressInputLayout
import io.mywallet.app_air.uicomponents.extensions.dp
import io.mywallet.app_air.uicomponents.extensions.getLocationInWindow
import io.mywallet.app_air.uicomponents.helpers.AddressPopupHelpers.Companion.presentMenu
import io.mywallet.app_air.uicomponents.widgets.WCell
import io.mywallet.app_air.uicomponents.widgets.WRecyclerView
import io.mywallet.app_air.uicomponents.widgets.WThemedView
import io.mywallet.app_air.uicomponents.widgets.WView
import io.mywallet.app_air.uicomponents.widgets.frameAsPath
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup
import io.mywallet.app_air.uicomponents.widgets.menu.WMenuPopup.Positioning
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.theme.ViewConstants
import io.mywallet.app_air.walletbasecontext.utils.toString
import io.mywallet.app_air.walletbasecontext.utils.y
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcontext.models.MBlockchainNetwork
import io.mywallet.app_air.walletcontext.utils.IndexPath
import io.mywallet.app_air.walletcore.WalletCore
import io.mywallet.app_air.walletcore.models.MAccount
import io.mywallet.app_air.walletcore.models.MSavedAddress
import io.mywallet.app_air.walletcore.models.blockchain.MBlockchain
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.AddressStore
import io.mywallet.app_air.walletcore.stores.BalanceStore
import java.lang.ref.WeakReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class WAutoCompleteAddressView(context: Context) :
    WView(context),
    WRecyclerViewAdapter.WRecyclerViewDataSource,
    WThemedView {

    companion object {
        val HEADER_CELL = WCell.Type(1)
        val ACCOUNT_CELL = WCell.Type(2)
    }

    var onSelected: ((account: MAccount?, savedAddress: MSavedAddress?) -> Unit)? = null

    /** A tap past the rows, where no suggestion lies */
    var onEmptyAreaTapped: (() -> Unit)? = null
    var viewController: WeakReference<WViewController>? = null

    private val rvAdapter = WRecyclerViewAdapter(
        WeakReference(this),
        arrayOf(HEADER_CELL, ACCOUNT_CELL)
    ).apply {
        setHasStableIds(true)
    }

    private val coroutineScope = CoroutineScope(Dispatchers.Main)
    var autoCompleteConfig: AddressInputLayout.AutoCompleteConfig? = null
    var activeChain: MBlockchain? = null

    private val recyclerView: WRecyclerView by lazy {
        WRecyclerView(context).apply {
            adapter = rvAdapter
            layoutManager = LinearLayoutManager(
                context,
                LinearLayoutManager.VERTICAL,
                false
            ).apply {
                isSmoothScrollbarEnabled = true
            }
            overScrollMode = OVER_SCROLL_NEVER
            itemAnimator = null
            addOnItemTouchListener(emptyAreaTapListener)
        }
    }

    private val emptyAreaTapDetector by lazy {
        GestureDetector(
            context,
            object : GestureDetector.SimpleOnGestureListener() {
                override fun onSingleTapUp(e: MotionEvent): Boolean {
                    if (recyclerView.findChildViewUnder(e.x, e.y) == null) {
                        onEmptyAreaTapped?.invoke()
                    }
                    return false
                }
            }
        )
    }

    // Watches the touches without taking them, so a row still gets its tap and the list its scroll
    private val emptyAreaTapListener = object : RecyclerView.SimpleOnItemTouchListener() {
        override fun onInterceptTouchEvent(rv: RecyclerView, e: MotionEvent): Boolean {
            emptyAreaTapDetector.onTouchEvent(e)
            return false
        }
    }

    private var lastKeyword: String = ""

    override fun setupViews() {
        super.setupViews()

        addView(recyclerView, LayoutParams(MATCH_PARENT, MATCH_PARENT))
        setConstraints {
            allEdges(recyclerView)
        }

        updateTheme()
    }

    override fun updateTheme() {
        rvAdapter.reloadData()
    }

    fun search(query: String, autoselect: Boolean = false) {
        if (isEnabled) {
            updateSuggestions(query, autoselect)
        }
    }

    override fun onDetachedFromWindow() {
        super.onDetachedFromWindow()
        cancelSearch()
    }

    private fun cancelSearch() {
        coroutineScope.coroutineContext.cancelChildren()
    }

    private fun updateSuggestions(keyword: String, autoSelect: Boolean = false) {
        cancelSearch()

        coroutineScope.launch {
            pendingSections = null

            val network = AccountStore.activeAccount?.network ?: return@launch
            val activeChainName = activeChain?.name
            val allAccounts = withContext(Dispatchers.IO) {
                WalletCore.getAllAccounts()
            }
            val accounts: List<MAccount> = if (autoCompleteConfig?.accountAddresses == true) {
                allAccounts
                    .filter { it.accountId != AccountStore.activeAccountId }
                    .filter { account ->
                        activeChainName == null || account.byChain.containsKey(activeChainName)
                    }
                    .filter { account ->
                        if (activeChainName != null) {
                            doesAddressItemFitSearch(
                                address = account.byChain[activeChainName]?.address,
                                domain = account.byChain[activeChainName]?.domain,
                                name = account.name,
                                query = keyword
                            )
                        } else {
                            account.byChain.values.any { chainInfo ->
                                doesAddressItemFitSearch(
                                    address = chainInfo.address,
                                    domain = chainInfo.domain,
                                    name = account.name,
                                    query = keyword
                                )
                            }
                        }
                    }.sortedBy { it.name }
            } else {
                emptyList()
            }
            val savedAddresses: List<MSavedAddress> = withContext(Dispatchers.IO) {
                (AddressStore.addressData?.savedAddresses ?: emptyList()).filter { savedAddress ->
                    (activeChainName == null || savedAddress.chain == activeChainName) &&
                        doesAddressItemFitSearch(
                            address = savedAddress.address,
                            domain = savedAddress.domain,
                            name = savedAddress.name,
                            query = keyword
                        )
                }.sortedBy { it.name }
            }
            val savedAddressKeys = savedAddresses.map { "${it.chain}:${it.address}" }.toHashSet()
            val filteredAccounts = accounts.filter { account ->
                if (activeChainName != null) {
                    val accountAddress =
                        account.byChain[activeChainName]?.address ?: return@filter false
                    !savedAddressKeys.contains("$activeChainName:$accountAddress")
                } else {
                    account.byChain.entries.any { (chain, chainData) ->
                        !savedAddressKeys.contains("$chain:${chainData.address}")
                    }
                }
            }

            val newSections = createSections(
                buildSavedAddressItems(keyword, network, savedAddresses, allAccounts),
                buildAccountItems(keyword, network, filteredAccounts)
            )

            sections = checkAndPrepareForDisappearAnimation(keyword, newSections)
            lastKeyword = keyword

            rvAdapter.reloadData()

            if (autoSelect) {
                autoSelectIfOnlyOne(keyword, savedAddresses, filteredAccounts)
            }
        }
    }

    private fun checkAndPrepareForDisappearAnimation(
        keyword: String,
        newSections: List<AutoCompleteAddressSection>
    ): List<AutoCompleteAddressSection> {
        if (!WGlobalStorage.getAreAnimationsActive()) {
            return newSections
        }
        val savedAddressItems = newSections[0].children
        val accountItems = newSections[1].children
        val prevSavedAddressItems = sections[0].children
        // If keyword the same but saved addresses count is changed -> user remove them
        if (keyword != lastKeyword || prevSavedAddressItems.isEmpty() ||
            prevSavedAddressItems.size == savedAddressItems.size
        ) {
            return newSections
        }

        // mark no more exists as DISAPPEARING to animate them
        val newIds = savedAddressItems.map { it.listId }.toSet()
        val animatedSavedAddressItems = prevSavedAddressItems.map {
            it.copy(
                animationState = if (!newIds.contains(it.listId)) {
                    AutoCompleteAddressItem.AnimationState.DISAPPEARING
                } else {
                    AutoCompleteAddressItem.AnimationState.IDLE
                }
            )
        }.toMutableList()
        // if we remove last element -> we need to animate rounding
        if (animatedSavedAddressItems.last().animationState ==
            AutoCompleteAddressItem.AnimationState.DISAPPEARING
        ) {
            val lastIdleIndex =
                animatedSavedAddressItems.indexOfLast {
                    it.animationState ==
                        AutoCompleteAddressItem.AnimationState.IDLE
                }
            if (lastIdleIndex != -1) {
                animatedSavedAddressItems[lastIdleIndex] =
                    animatedSavedAddressItems[lastIdleIndex].copy(
                        animationState = AutoCompleteAddressItem.AnimationState.CORNER_ROUNDING
                    )
            }
        }
        // before commit actual data, need to wait remove animation is finished
        pendingSections = newSections
        return createSections(animatedSavedAddressItems, accountItems)
    }

    private fun autoSelectIfOnlyOne(
        keyword: String,
        savedAddresses: List<MSavedAddress>,
        accounts: List<MAccount>
    ) {
        if (savedAddresses.size == 1) {
            val candidate = savedAddresses.first()
            if (keyword.equals(candidate.address, true) ||
                keyword.equals(candidate.domain, true) ||
                keyword.equals(candidate.name, true)
            ) {
                onSelected?.invoke(null, candidate)
                return
            }
        }
        if (accounts.size == 1) {
            val candidate = accounts.first()
            if (candidate.byChain.values.any {
                    keyword.equals(it.address, true) ||
                        keyword.equals(it.domain, true)
                } || keyword.equals(candidate.name, true)
            ) {
                onSelected?.invoke(candidate, null)
                return
            }
        }
        if (savedAddresses.size + accounts.size == 1) {
            onSelected?.invoke(accounts.firstOrNull(), savedAddresses.firstOrNull())
        }
    }

    private fun buildSavedAddressItems(
        keyword: String,
        network: MBlockchainNetwork,
        addresses: List<MSavedAddress>,
        accounts: List<MAccount>
    ): List<AutoCompleteAddressItem> {
        val items = mutableListOf<AutoCompleteAddressItem>()
        addresses.forEachIndexed { index, address ->
            val matchingAccount = findMatchingAccount(address, network, accounts)
            items.add(
                AutoCompleteAddressItem(
                    listId = address.address,
                    title = address.name,
                    network = network,
                    savedAddress = address,
                    balanceAccountId = matchingAccount?.accountId,
                    filteredChainName = activeChain?.name,
                    value = matchingAccount?.let { formatBalance(it.accountId) },
                    keyword = keyword,
                    isFirst = index == 0,
                    isLast = index == addresses.size - 1
                )
            )
        }
        if (items.isNotEmpty()) {
            items.add(
                0,
                AutoCompleteAddressItem(
                    listId = "savedAddressesHeader",
                    title = LocaleController.getString("Saved Wallets"),
                    network = network
                )
            )
        }
        return items
    }

    private fun buildAccountItems(
        keyword: String,
        network: MBlockchainNetwork,
        accounts: List<MAccount>
    ): List<AutoCompleteAddressItem> {
        val items = mutableListOf<AutoCompleteAddressItem>()
        accounts.forEachIndexed { index, account ->
            items.add(
                AutoCompleteAddressItem(
                    listId = account.accountId,
                    title = account.name,
                    network = network,
                    account = account,
                    filteredChainName = activeChain?.name,
                    value = formatBalance(account.accountId),
                    keyword = keyword,
                    isFirst = index == 0,
                    isLast = index == accounts.size - 1
                )
            )
        }
        if (items.isNotEmpty()) {
            items.add(
                0,
                AutoCompleteAddressItem(
                    listId = "walletsHeader",
                    title = LocaleController.getString("My Wallets"),
                    network = network
                )
            )
        }

        return items
    }

    private fun formatBalance(accountId: String): String? =
        BalanceStore.totalBalanceInBaseCurrency(accountId)?.toString(
            WalletCore.baseCurrency.decimalsCount,
            WalletCore.baseCurrency.sign,
            WalletCore.baseCurrency.decimalsCount,
            true
        )

    private var sections: List<AutoCompleteAddressSection> =
        createSections(emptyList(), emptyList())
    private var pendingSections: List<AutoCompleteAddressSection>? = null

    private fun createSections(
        savedItems: List<AutoCompleteAddressItem>,
        addedItems: List<AutoCompleteAddressItem>
    ): List<AutoCompleteAddressSection> = listOf(
        AutoCompleteAddressSection(
            section = AutoCompleteAddressSection.Section.SAVED,
            children = savedItems
        ),
        AutoCompleteAddressSection(
            section = AutoCompleteAddressSection.Section.ADDED,
            children = addedItems
        )
    )

    override fun recyclerViewNumberOfSections(rv: RecyclerView): Int = sections.size

    override fun recyclerViewNumberOfItems(rv: RecyclerView, section: Int): Int =
        sections[section].children.size

    override fun recyclerViewCellType(rv: RecyclerView, indexPath: IndexPath): WCell.Type =
        if (indexPath.row == 0) HEADER_CELL else ACCOUNT_CELL

    override fun recyclerViewCellView(rv: RecyclerView, cellType: WCell.Type): WCell =
        when (cellType) {
            HEADER_CELL -> WAutoCompleteAddressHeaderCell(context)
            ACCOUNT_CELL -> WAutoCompleteAddressCell(context)
            else -> throw Error()
        }

    override fun recyclerViewConfigureCell(
        rv: RecyclerView,
        cellHolder: WCell.Holder,
        indexPath: IndexPath
    ) {
        val cell = cellHolder.cell as IAutoCompleteAddressItemCell
        val children = sections[indexPath.section].children
        val item = children[indexPath.row]
        val onLongClick =
            if (indexPath.section == 0 && indexPath.row > 0 && item.savedAddress != null) {
                {
                    val contentView = (cellHolder.cell as? WAutoCompleteAddressCell)?.contentView
                    if (contentView != null) {
                        onAddressClicked(
                            contentView,
                            item.network,
                            item.savedAddress
                        )
                    }
                }
            } else {
                null
            }
        cell.configure(
            item,
            onTap = {
                onSelected?.invoke(item.account, item.savedAddress)
            },
            changeAnimationFinishListener = ::onChangeAnimationFinis,
            onLongClick = onLongClick
        )
    }

    private fun onChangeAnimationFinis() {
        val pendingSections = this.pendingSections ?: return
        if (!hasActiveAnimation()) {
            sections = pendingSections
            this.pendingSections = null
            rvAdapter.reloadData()
            return
        }
    }

    private fun hasActiveAnimation(): Boolean = recyclerView.children
        .map { recyclerView.getChildViewHolder(it) }
        .filterIsInstance(WCell.Holder::class.java)
        .map { it.cell }
        .filterIsInstance(IAutoCompleteAddressItemCell::class.java)
        .any { it.hasActiveAnimation() }

    override fun recyclerViewCellItemId(rv: RecyclerView, indexPath: IndexPath): String =
        sections[indexPath.section].children[indexPath.row].listId

    private fun onAddressClicked(
        view: View,
        network: MBlockchainNetwork,
        savedAddress: MSavedAddress
    ) {
        val viewControllerRef = this.viewController ?: return
        val viewController = viewControllerRef.get() ?: return

        val blockchain = MBlockchain.valueOfOrNull(savedAddress.chain) ?: return
        val addressText = savedAddress.name
        val windowBackgroundStyle =
            WMenuPopup.BackgroundStyle.Cutout(view.frameAsPath(ViewConstants.BLOCK_RADIUS.dp))

        val keyboardHeight = viewController.window?.imeInsets?.bottom ?: 0
        val windowHeight = viewController.navigationController?.height ?: 0
        val availableHeight = windowHeight - keyboardHeight
        val viewLocation = view.getLocationInWindow()
        val positioning =
            if (keyboardHeight > 0 && viewLocation.y - view.height / 2 > availableHeight / 2) {
                Positioning.ABOVE
            } else {
                Positioning.BELOW
            }

        presentMenu(
            viewControllerRef,
            view,
            addressText,
            blockchain,
            network,
            savedAddress.address,
            xOffset = 0,
            yOffset = 0,
            positioning = positioning,
            centerHorizontally = true,
            showTemporaryViewOption = true,
            windowBackgroundStyle = windowBackgroundStyle,
            backdropStyle = WMenuPopup.BackdropStyle.BlurDimmed
        )
    }
}

internal fun findMatchingAccount(
    savedAddress: MSavedAddress,
    network: MBlockchainNetwork,
    accounts: List<MAccount>
): MAccount? = accounts.firstOrNull { account ->
    account.network == network &&
        account.byChain[savedAddress.chain]?.address == savedAddress.address
}

internal fun doesAddressItemFitSearch(
    address: String?,
    domain: String?,
    name: String,
    query: String
): Boolean {
    if (query.isBlank()) return true

    val normalizedQuery = query.trim().lowercase()
    if (normalizedQuery.isEmpty()) return true

    val normalizedAddress = address?.lowercase() ?: ""
    if (normalizedAddress.startsWith(normalizedQuery) ||
        normalizedAddress.endsWith(normalizedQuery)
    ) {
        return true
    }

    if (domain?.lowercase()?.contains(normalizedQuery) == true) return true

    return name.lowercase()
        .split("\\s+".toRegex())
        .any { part -> part.startsWith(normalizedQuery) }
}
