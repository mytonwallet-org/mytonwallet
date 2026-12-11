package io.mywallet.app_air.uiagent.viewControllers.agent

import android.content.Context
import android.graphics.Bitmap
import io.mywallet.app_air.uiagent.agentV2.AgentV2Client
import io.mywallet.app_air.uiagent.agentV2.LiveAgentV2Client
import io.mywallet.app_air.uiagent.viewControllers.news.AgentNewsFeedVC
import io.mywallet.app_air.uicomponents.base.ITabsVC
import io.mywallet.app_air.uicomponents.base.WNavigationController
import io.mywallet.app_air.uicomponents.base.WViewController
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2EntryPoint
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2NewsFeedItem
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadDigestCard
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadSummary
import io.mywallet.app_air.walletcore.pushNotifications.AgentNewsFeedView
import io.mywallet.app_air.walletcore.stores.AgentSupportEntryPoint
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

object AgentNavigation {
    private val supportConsentRequests = mutableSetOf<WViewController>()

    // A shake reports a problem wherever in-app support opens, as on iOS; Settings asks only with its own entry point
    private fun isSupportRequestVisible(isProblemReport: Boolean) = if (isProblemReport) {
        isAgentSupportVisible
    } else {
        isAgentSupportEntryPointVisible(AgentSupportEntryPoint.SETTINGS)
    }

    /**
     * Asks over [viewController], as Settings' Support does before it takes the user to the Agent, whether to call a
     * support operator. Call runs [onConfirm]. Returns false while the wallet config leaves Settings' support out of the
     * Agent, or calls [onUnavailable] if the server refuses new handoffs. With [screenshot], the sheet asks whether to
     * report a problem, which any entry point of in-app support allows, and the screenshot waits for the chat with
     * support to put it in its field, unless support takes no files, when the sheet doesn't promise it.
     */
    fun confirmSupportRequest(
        viewController: WViewController,
        onUnavailable: () -> Unit = {},
        screenshot: Bitmap? = null,
        onConfirm: () -> Unit
    ): Boolean {
        val isProblemReport = screenshot != null
        if (!isSupportRequestVisible(isProblemReport)) return false
        val scope = CoroutineScope(Dispatchers.Main.immediate)
        val client = LiveAgentV2Client()
        val openFallback = { if (!viewController.isDisappeared) onUnavailable() }
        scope.launch {
            confirmSupportRequest(
                viewController,
                client,
                present = { it.present(viewController) },
                onUnavailable = openFallback,
                isProblemReport = isProblemReport
            ) { isScreenshotAttached ->
                scope.launch checkSupport@{
                    val canRequest = checkAgentSupportHandoff(client::supportHandoffStatus)
                    if (viewController.isDisappeared) return@checkSupport
                    if (canRequest && isSupportRequestVisible(isProblemReport)) {
                        if (isScreenshotAttached) screenshot?.let(AgentSupportReport::hold)
                        onConfirm()
                    } else {
                        openFallback()
                    }
                }
            }
        }
        return true
    }

    internal suspend fun confirmSupportRequest(
        viewController: WViewController,
        client: AgentV2Client,
        present: (AgentSupportRequestConfirmation) -> Unit,
        onUnavailable: () -> Unit = {},
        isProblemReport: Boolean = false,
        onConfirm: (isScreenshotAttached: Boolean) -> Unit
    ) {
        if (!supportConsentRequests.add(viewController)) return
        try {
            val canRequest = checkAgentSupportHandoff(client::supportHandoffStatus)
            if (viewController.isDestroyed) return
            if (!canRequest || !isSupportRequestVisible(isProblemReport)) return onUnavailable()
            val hasConsent = try {
                client.isConsentKnownGiven || client.consent()
            } catch (error: CancellationException) {
                throw error
            } catch (_: Throwable) {
                // Consent that failed to load may still be given, so the question names the addresses
                true
            }
            // A report tells that its screenshot goes along only where support takes files
            val isScreenshotAttached =
                isProblemReport && loadIsAgentSupportAttachmentAvailable(client)
            if (viewController.isDestroyed) return
            if (!isSupportRequestVisible(isProblemReport)) return onUnavailable()
            val confirmation = AgentSupportRequestConfirmation(
                hasConsent,
                isSeparateChat = true,
                isProblemReport = isProblemReport,
                isScreenshotAttached = isScreenshotAttached,
                onConfirm = { onConfirm(isScreenshotAttached) }
            )
            present(confirmation)
        } finally {
            supportConsentRequests.remove(viewController)
        }
    }

    fun openNewsChat(
        context: Context,
        navigationController: WNavigationController,
        eventId: Int,
        fromLink: Boolean = false
    ) {
        navigationController.push(
            AgentVC(context, news = AgentNewsChatRequest(eventId), shouldOpenAtNewsPost = fromLink)
        )
    }

    /** [beforePush] gets the discussion's chat before it slides in */
    fun openDigestChat(
        context: Context,
        navigationController: WNavigationController,
        digestId: String,
        preview: AgentV2ThreadDigestCard? = null,
        discussionFollowups: List<String>? = null,
        shouldDeferCreation: Boolean = false,
        onThreadCreated: ((AgentV2ThreadSummary) -> Unit)? = null,
        onThreadMissing: ((String) -> Unit)? = null,
        beforePush: (AgentVC) -> Unit = {}
    ) {
        val chat = makeDigestChat(
            context,
            digestId,
            preview,
            discussionFollowups,
            shouldDeferCreation,
            onThreadCreated,
            onThreadMissing
        )
        beforePush(chat)
        navigationController.push(chat)
    }

    /**
     * A digest's discussion, for its opener to push or show where it shows discussions. Its post is laid out as the
     * digest's card is in [feedView] of the feed.
     */
    fun makeDigestChat(
        context: Context,
        digestId: String,
        preview: AgentV2ThreadDigestCard? = null,
        discussionFollowups: List<String>? = null,
        shouldDeferCreation: Boolean = false,
        onThreadCreated: ((AgentV2ThreadSummary) -> Unit)? = null,
        onThreadMissing: ((String) -> Unit)? = null,
        feedView: AgentNewsFeedView = AgentNewsFeedView.All
    ) = AgentVC(
        context,
        digestId = digestId,
        digestPreview = preview,
        discussionFollowups = discussionFollowups,
        shouldDeferCreation = shouldDeferCreation,
        onThreadCreated = onThreadCreated,
        onThreadMissing = onThreadMissing,
        digestFeedView = feedView
    )

    fun openNewsFeed(
        context: Context,
        navigationController: WNavigationController,
        digestId: String
    ) {
        navigationController.push(AgentNewsFeedVC(context, requestedDigestId = digestId))
    }

    /** [beforePush] gets the discussion's chat before it slides in */
    fun openNewsChat(
        context: Context,
        navigationController: WNavigationController,
        eventId: Int,
        locale: String,
        headline: String,
        icon: String?,
        threadId: String?,
        onThreadCreated: (AgentV2ThreadSummary) -> Unit,
        onThreadMissing: (String) -> Unit,
        excerpt: String? = null,
        imageUrl: String? = null,
        publishedAt: String? = null,
        body: String? = null,
        sources: List<AgentV2NewsFeedItem.Source>? = null,
        discussionNaming: AgentV2NewsFeedItem.DiscussionNaming? = null,
        shouldDeferCreation: Boolean = false,
        messageCount: Int = 0,
        beforePush: (AgentVC) -> Unit = {}
    ) {
        val chat = makeNewsChat(
            context,
            AgentNewsChatRequest(
                eventId,
                locale,
                headline,
                icon,
                threadId,
                excerpt = excerpt,
                imageUrl = imageUrl,
                publishedAt = publishedAt,
                body = body,
                sources = sources,
                discussionNaming = discussionNaming,
                shouldDeferCreation = shouldDeferCreation,
                messageCount = messageCount
            ),
            onThreadCreated,
            onThreadMissing
        )
        beforePush(chat)
        navigationController.push(chat)
    }

    /** A news item's discussion, for its opener to push or show where it shows discussions */
    fun makeNewsChat(
        context: Context,
        news: AgentNewsChatRequest,
        onThreadCreated: (AgentV2ThreadSummary) -> Unit,
        onThreadMissing: (String) -> Unit
    ) = AgentVC(
        context,
        news = news,
        onThreadCreated = onThreadCreated,
        onThreadMissing = onThreadMissing
    )

    fun openNewChat(
        context: Context,
        navigationController: WNavigationController?,
        prompt: String,
        entryPoint: AgentV2EntryPoint = AgentV2EntryPoint(),
        fallbackNavigationController: WNavigationController? = null
    ): Boolean {
        navigationController ?: return false
        val tabs = findTabs(navigationController)
        if (tabs?.switchToAgent(prompt = prompt, entryPoint = entryPoint) == true) return true
        fallbackTarget(navigationController, tabs, fallbackNavigationController)
            .push(newChatViewController(context, prompt, entryPoint))
        return false
    }

    fun newChatViewController(
        context: Context,
        prompt: String,
        entryPoint: AgentV2EntryPoint = AgentV2EntryPoint()
    ): WViewController = if (prompt.isBlank()) {
        AgentNewChatVC(context)
    } else {
        AgentVC(context, prompt = AgentPromptChatRequest(prompt, entryPoint))
    }

    /** Returns true when the thread opened in the Agent tab, false when it was pushed instead. */
    fun openThread(
        context: Context,
        navigationController: WNavigationController?,
        thread: AgentV2ThreadSummary,
        fallbackNavigationController: WNavigationController? = null
    ): Boolean {
        navigationController ?: return false
        val tabs = findTabs(navigationController)
        if (tabs?.switchToAgent(thread = thread) == true) return true
        fallbackTarget(navigationController, tabs, fallbackNavigationController)
            .push(AgentVC(context, thread))
        return false
    }

    fun openSupportRequest(presenter: WViewController, onUnavailable: () -> Unit) {
        val tabs = presenter.navigationController?.let(::findTabs)
        if (tabs?.switchToAgentSupportRequest(presenter, onUnavailable) != true) onUnavailable()
    }

    private fun fallbackTarget(
        navigationController: WNavigationController,
        tabs: ITabsVC?,
        fallbackNavigationController: WNavigationController?
    ): WNavigationController = fallbackNavigationController
        ?: if (navigationController.tabBarController != null) {
            tabs?.mainNavigationController ?: navigationController
        } else {
            navigationController
        }

    internal fun findTabs(navigationController: WNavigationController): ITabsVC? =
        navigationController.tabBarController
            ?: navigationController.viewControllers.firstOrNull() as? ITabsVC
            ?: navigationController.window.navigationControllers.firstOrNull()
                ?.viewControllers?.firstOrNull() as? ITabsVC
}
