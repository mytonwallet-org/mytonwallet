package io.mywallet.app_air.uiagent.viewControllers.threadList

import io.mywallet.app_air.uiagent.agentV2.AgentHostContextSnapshot
import io.mywallet.app_air.uiagent.agentV2.parseAgentV2Timestamp
import io.mywallet.app_air.uiagent.viewControllers.agent.AGENT_SUPPORT_HINT_ID
import io.mywallet.app_air.uiagent.viewControllers.agent.AgentCachedHistories
import io.mywallet.app_air.uiagent.viewControllers.agent.isAgentSupportActive
import io.mywallet.app_air.walletbasecontext.localization.LocaleController
import io.mywallet.app_air.walletbasecontext.localization.WLanguage
import io.mywallet.app_air.walletcontext.globalStorage.IGlobalStorageProvider
import io.mywallet.app_air.walletcontext.globalStorage.WGlobalStorage
import io.mywallet.app_air.walletcore.WalletEvent
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2CachedMessages
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2HintsResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2MessageContent
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2PersistedMessage
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2StarterHint
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadDeleteResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadListItem
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadListResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadNewsCard
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadResponse
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadSummary
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadSupport
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2ThreadUpdate
import io.mywallet.app_air.walletcore.moshi.agentV2.AgentV2Update
import io.mywallet.app_air.walletcore.moshi.api.ApiUpdate
import io.mywallet.app_air.walletcore.stores.AccountStore
import io.mywallet.app_air.walletcore.stores.BalanceStore
import io.mywallet.app_air.walletcore.stores.ConfigStore
import java.lang.reflect.Proxy
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.yield
import org.json.JSONObject
import org.junit.After
import org.junit.AfterClass
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.BeforeClass
import org.junit.Test

class AgentThreadListModelTest {
    @After
    fun resetSupportConfig() {
        ConfigStore.init(ApiUpdate.ApiUpdateConfig())
    }

    @Test
    fun listControllerLoadsChatsAndRequestsSupportWithoutConsent() = runBlocking {
        ConfigStore.init(ApiUpdate.ApiUpdateConfig(isAgentSupportEnabled = true))
        val page = CompletableDeferred<AgentV2ThreadListResponse>()
        val client = FakeClient().apply {
            onCached = { listOf(item("cached")) }
            onList = { page.await() }
        }
        val model = makeModel(client)
        // The lifecycle callbacks use the real model without constructing native views
        val allocator = Class.forName("sun.misc.Unsafe")
        val unsafe = allocator.getDeclaredField("theUnsafe").run {
            isAccessible = true
            get(null)
        }
        val controller = allocator.getMethod("allocateInstance", Class::class.java)
            .invoke(unsafe, AgentThreadListVC::class.java) as AgentThreadListVC
        for ((name, value) in mapOf(
            "model" to model,
            "hasConsentResult" to true
        )) {
            AgentThreadListVC::class.java.getDeclaredField(name).apply {
                isAccessible = true
                set(controller, value)
            }
        }
        fun shownChatKeys(): List<String> {
            val rows = AgentThreadListVC::class.java.getDeclaredMethod("buildRows").run {
                isAccessible = true
                invoke(controller) as List<*>
            }
            return rows.map { row ->
                requireNotNull(row).javaClass.getDeclaredMethod("getKey").run {
                    isAccessible = true
                    invoke(row) as String
                }
            }.filter { it.startsWith("thread:") }
        }
        try {
            controller.onWalletEvent(WalletEvent.AppForeground)
            assertEquals(1, client.cachedCalls)
            assertEquals(1, client.listCalls.size)
            assertEquals(listOf("cached"), model.items.map { it.thread.id })
            assertEquals(listOf("thread:cached"), shownChatKeys())

            controller.requestSupportWhenReady()
            assertEquals(2, client.listCalls.size)
            // The request waits for the chats with the chat it opens, which the list's opening is observed through
            val openedThreadIds = mutableListOf<String?>()
            AgentThreadListModel::class.java.getDeclaredField("supportRequest").apply {
                isAccessible = true
                @Suppress("UNCHECKED_CAST")
                val open = checkNotNull(get(model) as ((AgentV2ThreadSummary?) -> Unit)?)
                set(
                    model,
                    { thread: AgentV2ThreadSummary? ->
                        openedThreadIds += thread?.id
                        open(thread)
                    }
                )
            }
            page.complete(AgentV2ThreadListResponse(listOf(supportItem("server", "operator"))))
            withTimeout(1_000) { while (model.isLoading) yield() }
            assertEquals(listOf("server"), model.items.map { it.thread.id })
            assertEquals(listOf<String?>("server"), openedThreadIds)
            val thread = model.items.single().thread
            for (name in listOf("showRename", "showDeleteConfirmation")) {
                AgentThreadListVC::class.java.getDeclaredMethod(
                    name,
                    AgentV2ThreadSummary::class.java
                ).apply {
                    isAccessible = true
                    invoke(controller, thread)
                }
            }
            val cell = allocator.getMethod("allocateInstance", Class::class.java)
                .invoke(unsafe, AgentThreadCell::class.java)
            AgentThreadListVC::class.java.getDeclaredMethod(
                "showMenu",
                AgentThreadCell::class.java,
                AgentV2ThreadSummary::class.java
            ).apply {
                isAccessible = true
                invoke(controller, cell, thread)
            }
            assertEquals(listOf("thread:server"), shownChatKeys())
        } finally {
            page.complete(AgentV2ThreadListResponse(emptyList()))
        }
    }

    @Test
    fun supportHasTheChatWhileItWaitsOrAnOperatorIsInIt() {
        assertTrue(isAgentSupportActive(AgentV2ThreadSupport("operator")))
        assertTrue(isAgentSupportActive(AgentV2ThreadSupport("waiting")))
        assertFalse(isAgentSupportActive(AgentV2ThreadSupport("closed")))
        assertFalse(isAgentSupportActive(null))
    }

    @Test
    fun starterHintsStayForOneVisibleStateAndKeepTheirTapAttribution() = runBlocking {
        ConfigStore.init(ApiUpdate.ApiUpdateConfig(isAgentSupportEnabled = true))
        val response = CompletableDeferred<AgentV2HintsResponse>()
        val client = FakeClient().apply { onStarterHints = { _, _ -> response.await() } }
        val model = makeModel(client)
        model.onChange = { model.updateStarterHintsVisibility(true) }

        model.updateStarterHintsVisibility(true)
        model.updateStarterHintsVisibility(true)
        model.refresh()
        assertEquals(1, client.starterHintsCalls.size)
        assertTrue(model.shownStarterHints.isEmpty())

        response.complete(
            AgentV2HintsResponse(
                "agent-starter-hints-v2",
                listOf(AgentV2StarterHint("agent.capabilities", "learn"))
            )
        )
        val hints = model.starterHints
        val hint = hints.single().copy(prompt = "A different prompt")
        val request = model.makeHintChatRequest(hint)
        assertEquals("A different prompt", request.prompt)
        assertEquals("emptyState", request.entryPoint.kind)
        assertEquals("agentTab", request.entryPoint.surface)
        assertEquals("agent.capabilities", request.entryPoint.hintId)
        assertEquals("agent-starter-hints-v2", request.entryPoint.catalogVersion)
        assertEquals(
            listOf("agent.capabilities", AGENT_SUPPORT_HINT_ID),
            model.shownStarterHints.map { it.id }
        )

        // Appearance, input changes and background rows pass through the same visible state
        model.updateStarterHintsVisibility(true)
        model.updateStarterHintsVisibility(true)
        model.refresh()
        assertSame(hints, model.starterHints)
        assertEquals(1, client.starterHintsCalls.size)

        model.updateStarterHintsVisibility(false)
        client.onStarterHints = { _, _ ->
            AgentV2HintsResponse(
                "agent-starter-hints-v2",
                listOf(AgentV2StarterHint("action.send", "actions"))
            )
        }
        model.updateStarterHintsVisibility(true)

        assertEquals(2, client.starterHintsCalls.size)
        assertEquals(listOf("action.send"), model.starterHints.map { it.id })
    }

    @Test
    fun contactSupportJoinsTheListSuggestionsOnlyWhereTheConfigListsThem() = runBlocking {
        for ((entryPoints, isOffered) in listOf(
            listOf("agentChatListHint") to true,
            listOf("settings", "agentChatListHeadset") to false
        )) {
            ConfigStore.init(ApiUpdate.ApiUpdateConfig(agentSupportEntryPoints = entryPoints))
            val client = FakeClient().apply {
                onStarterHints = { _, _ ->
                    AgentV2HintsResponse(
                        "agent-starter-hints-v2",
                        listOf(AgentV2StarterHint("action.send", "actions"))
                    )
                }
            }
            val model = makeModel(client)

            model.updateStarterHintsVisibility(true)

            assertEquals(
                entryPoints.toString(),
                isOffered,
                AGENT_SUPPORT_HINT_ID in model.shownStarterHints.map { it.id }
            )
        }
    }

    @Test
    fun unknownStarterHintsAndFailedLoadsKeepContactSupport() = runBlocking {
        ConfigStore.init(ApiUpdate.ApiUpdateConfig(isAgentSupportEnabled = true))
        val client = FakeClient().apply {
            onStarterHints = { _, _ ->
                AgentV2HintsResponse(
                    "agent-starter-hints-v2",
                    listOf(AgentV2StarterHint("unknown", "learn"))
                )
            }
        }
        val model = makeModel(client)

        model.updateStarterHintsVisibility(true)

        assertTrue(model.starterHints.isEmpty())
        assertEquals(listOf(AGENT_SUPPORT_HINT_ID), model.shownStarterHints.map { it.id })
        model.updateStarterHintsVisibility(false)
        client.onStarterHints = { _, _ -> error("Offline") }
        model.updateStarterHintsVisibility(true)
        model.updateStarterHintsVisibility(true)

        assertTrue(model.starterHints.isEmpty())
        assertEquals(listOf(AGENT_SUPPORT_HINT_ID), model.shownStarterHints.map { it.id })
        assertEquals(2, client.starterHintsCalls.size)

        model.updateStarterHintsVisibility(false)
        client.onStarterHints = { _, _ ->
            AgentV2HintsResponse(
                "agent-starter-hints-v2",
                listOf(
                    AgentV2StarterHint("unknown", "learn"),
                    AgentV2StarterHint("learn.tips", "learn"),
                    AgentV2StarterHint("learn.fun_fact", "learn")
                )
            )
        }
        model.updateStarterHintsVisibility(true)

        assertEquals(listOf("learn.tips", "learn.fun_fact"), model.starterHints.map { it.id })
    }

    @Test
    fun visibleStarterHintsFollowSupportConfigAndDisappearWhenNothingElseRemains() = runBlocking {
        for (hints in listOf(
            listOf(AgentV2StarterHint("agent.capabilities", "learn")),
            emptyList()
        )) {
            ConfigStore.init(ApiUpdate.ApiUpdateConfig(isAgentSupportEnabled = false))
            val client = FakeClient().apply {
                onStarterHints = { _, _ -> AgentV2HintsResponse("agent-starter-hints-v2", hints) }
            }
            val model = makeModel(client)
            model.updateStarterHintsVisibility(true)
            val expectedIds = if (hints.isEmpty()) emptyList() else listOf("agent.capabilities")
            assertEquals(expectedIds, model.shownStarterHints.map { it.id })
            model.requestSupportThread { error("Hidden support must not open a chat") }
            assertTrue(client.listCalls.isEmpty())

            val shown = mutableListOf<List<String>>()
            model.onStarterHintsChange = { shown += model.shownStarterHints.map { it.id } }
            ConfigStore.init(ApiUpdate.ApiUpdateConfig(isAgentSupportEnabled = true))
            model.updateSupportVisibility()
            assertEquals(listOf(expectedIds + AGENT_SUPPORT_HINT_ID), shown)

            model.updateSupportVisibility()
            model.updateSupportVisibility()
            assertEquals(1, shown.size)

            ConfigStore.init(ApiUpdate.ApiUpdateConfig(isAgentSupportEnabled = false))
            model.updateSupportVisibility()
            assertEquals(expectedIds, shown.last())
            assertEquals(1, client.starterHintsCalls.size)
            model.reset()
        }
    }

    @Test
    fun starterHintsUseFreshHostContextAndTheActiveAccountsKnownTotalBalance() = runBlocking {
        @Suppress("UNCHECKED_CAST")
        val totals = BalanceStore::class.java.getDeclaredField("totalBalanceInBaseCurrency").run {
            isAccessible = true
            get(null) as MutableMap<String, Double>
        }
        val accountId = "starter-hints-list-account"
        val nextAccountId = "$accountId-next"
        val previousAccountId = AccountStore.activeAccountId
        val previousTotals = listOf(accountId, nextAccountId).associateWith(totals::get)
        val firstHost = JSONObject()
        val nextHost = JSONObject()
        val hosts = mapOf(accountId to firstHost, nextAccountId to nextHost)
        val client = FakeClient()
        val model = makeModel(client, makeSnapshot = {
            val activeAccountId = AccountStore.activeAccountId
            AgentHostContextSnapshot(activeAccountId, hosts.getValue(activeAccountId!!))
        })
        AccountStore.updateActiveAccount(accountId)
        try {
            for (balance in listOf(null, 0.0, 1.0)) {
                if (balance == null) totals.remove(accountId) else totals[accountId] = balance
                model.updateStarterHintsVisibility(true)
                model.updateStarterHintsVisibility(false)
            }
            AccountStore.updateActiveAccount(nextAccountId)
            totals.remove(nextAccountId)
            model.updateStarterHintsVisibility(true)
            assertEquals(listOf(null, "empty", "funded", null), client.starterHintsCalls)
            assertEquals(4, client.starterHintsHosts.size)
            assertSame(firstHost, client.starterHintsHosts[0])
            assertSame(firstHost, client.starterHintsHosts[1])
            assertSame(firstHost, client.starterHintsHosts[2])
            assertSame(nextHost, client.starterHintsHosts[3])
        } finally {
            model.updateStarterHintsVisibility(false)
            previousTotals.forEach { (id, total) ->
                if (total == null) totals.remove(id) else totals[id] = total
            }
            AccountStore.updateActiveAccount(previousAccountId)
        }
    }

    @Test
    fun paginationReplacesOverlappingThreadsAndStopsAtRepeatedCursor() = runBlocking {
        val first = item("first", "2026-10-19T08:00:00Z")
        val second = item("second", "2026-10-18T08:00:00Z")
        val updatedSecond = second.copy(preview = "Updated answer")
        val client = FakeClient().apply {
            onList = { cursor ->
                if (cursor == null) {
                    AgentV2ThreadListResponse(listOf(first, second), "next")
                } else {
                    AgentV2ThreadListResponse(listOf(updatedSecond, item("third")), "next")
                }
            }
        }
        val model = makeModel(client)

        model.refresh()
        model.loadMore()
        model.loadMore()

        assertEquals(listOf(null, "next"), client.listCalls)
        assertEquals(listOf("first", "second", "third"), model.items.map { it.thread.id })
        assertEquals("Updated answer", model.items[1].preview)
        assertNull(model.nextCursor)
        assertFalse(model.isLoading)
    }

    @Test
    fun failedRefreshAndPageKeepRowsWithoutToastsAndMarkOnlyThePage() = runBlocking {
        val initial = item("chat")
        val errors = mutableListOf<Throwable>()
        val loadingStates = mutableListOf<Boolean>()
        val client = FakeClient().apply {
            onList = { AgentV2ThreadListResponse(listOf(initial), "next") }
        }
        val model = makeModel(client)
        model.refresh()
        model.onError = { errors.add(it) }
        model.onChange = { loadingStates.add(model.isLoading) }

        listOf(model::refresh, model::loadMore).forEach { load ->
            val result = CompletableDeferred<AgentV2ThreadListResponse>()
            client.onList = { result.await() }
            loadingStates.clear()

            load()

            assertTrue(model.isLoading)
            assertEquals(listOf(initial), model.items)
            assertEquals("next", model.nextCursor)
            assertEquals(listOf(true), loadingStates)

            result.completeExceptionally(IllegalStateException("Connection interrupted"))

            assertEquals(listOf(initial), model.items)
            assertEquals("next", model.nextCursor)
            assertFalse(model.isLoading)
            assertEquals(listOf(true, false), loadingStates)
            assertTrue(errors.isEmpty())
        }

        assertEquals(listOf(null, null, "next"), client.listCalls)
        assertFalse(model.hasLoadFailed)
        assertTrue(model.hasPageLoadFailed)
    }

    @Test
    fun failedLoadWithoutChatsMarksTheListFailedUntilALoadBringsThem() = runBlocking {
        val chat = item("chat")
        val client = FakeClient().apply { onList = { error("Offline") } }
        val model = makeModel(client)

        model.refresh()

        assertTrue(model.hasLoaded)
        assertTrue(model.hasLoadFailed)
        assertTrue(model.items.isEmpty())

        // The failure stays while the list loads again
        val result = CompletableDeferred<AgentV2ThreadListResponse>()
        client.onList = { result.await() }
        model.refresh()

        assertTrue(model.isLoading)
        assertTrue(model.hasLoadFailed)

        result.complete(AgentV2ThreadListResponse(listOf(chat), "next"))

        assertFalse(model.hasLoadFailed)
        assertEquals(listOf(chat), model.items)

        // A page that fails marks the list's end until the page loads
        client.onList = { error("Offline") }
        model.loadMore()

        assertTrue(model.hasPageLoadFailed)
        assertFalse(model.hasLoadFailed)
        assertEquals(listOf(chat), model.items)

        client.onList = { AgentV2ThreadListResponse(listOf(item("older", "2025-12-31T00:00:00Z"))) }
        model.loadMore()

        assertFalse(model.hasPageLoadFailed)
        assertEquals(listOf("chat", "older"), model.items.map { it.thread.id })
        assertEquals(listOf(null, null, "next", "next"), client.listCalls)
    }

    @Test
    fun cachedChatsShowUntilTheFirstPageReplacesThem() = runBlocking {
        val shared = item("shared", "2026-01-02T00:00:00Z")
        val cached = listOf(item("removed"), shared)
        val fresh = listOf(shared.copy(preview = "New answer"), item("new", "2026-01-03T00:00:00Z"))
        val page = CompletableDeferred<AgentV2ThreadListResponse>()
        var readStateWrites = 0
        val client = FakeClient().apply {
            onCached = { cached }
            onList = { page.await() }
        }
        val model = makeModel(
            client,
            readState = AgentThreadReadState(read = { null }, write = { readStateWrites++ })
        )

        model.refresh()

        assertEquals(listOf("shared", "removed"), model.items.map { it.thread.id })
        assertTrue(model.hasLoaded)
        assertTrue(model.isLoading)
        assertFalse(model.hasLoadFailed)
        assertNull(model.nextCursor)
        assertEquals(0, readStateWrites)
        model.loadMore()
        assertEquals(listOf<String?>(null), client.listCalls)

        page.complete(AgentV2ThreadListResponse(fresh, "next"))

        assertEquals(listOf("new", "shared"), model.items.map { it.thread.id })
        assertEquals("New answer", model.items[1].preview)
        assertEquals("next", model.nextCursor)
        assertTrue(readStateWrites > 0)
    }

    @Test
    fun cachedChatsShowBeforeTheirPageLoadsOrAfterItFailsWhileTheLoadIsCurrent() = runBlocking {
        // The page ends first, as it loads or fails, or the list starts over
        val endings = listOf<
            Pair<
                String,
                suspend (
                    CompletableDeferred<AgentV2ThreadListResponse>,
                    AgentThreadListModel
                ) -> Unit
                >
            >(
            "loaded" to { page, _ -> page.complete(AgentV2ThreadListResponse(emptyList())) },
            "failed" to { page, _ -> page.completeExceptionally(IllegalStateException("Offline")) },
            "reset" to { _, model -> model.reset() }
        )
        for ((case, end) in endings) {
            val page = CompletableDeferred<AgentV2ThreadListResponse>()
            val cache = CompletableDeferred<List<AgentV2ThreadListItem>?>()
            val client = FakeClient().apply {
                onCached = { cache.await() }
                onList = { page.await() }
            }
            val model = makeModel(client)
            model.refresh()

            end(page, model)
            assertFalse(case, model.hasLoadFailed)
            cache.complete(listOf(item("cached")))

            // A page that failed, as without a network, waits for the copy, which shows in place of the failure
            val shown = if (case == "failed") listOf("cached") else emptyList()
            assertEquals(case, shown, model.items.map { it.thread.id })
            assertFalse(case, model.hasLoadFailed)
            assertTrue(case, case == "reset" || model.hasReadCachedThreads)
        }

        // A missing, empty or unreadable copy leaves the placeholder and the failure as they are
        val copies = listOf<suspend () -> List<AgentV2ThreadListItem>?>(
            { null },
            { emptyList() },
            { throw IllegalStateException("Bridge failed") }
        )
        for (copy in copies) {
            val page = CompletableDeferred<AgentV2ThreadListResponse>()
            val client = FakeClient().apply {
                onCached = copy
                onList = { page.await() }
            }
            val model = makeModel(client)
            model.refresh()

            assertFalse(model.hasLoaded)
            assertTrue(model.hasReadCachedThreads)

            page.completeExceptionally(IllegalStateException("Offline"))

            assertTrue(model.hasLoadFailed)
            assertTrue(model.items.isEmpty())
        }
    }

    @Test
    fun cachedChatsArrivingAfterADeletionLeaveTheDeletedChatOut() = runBlocking {
        val cache = CompletableDeferred<List<AgentV2ThreadListItem>?>()
        val page = CompletableDeferred<AgentV2ThreadListResponse>()
        val client = FakeClient().apply {
            onCached = { cache.await() }
            onList = { page.await() }
        }
        val model = makeModel(client)
        model.refresh()

        model.removeDeletedThread("deleted")
        cache.complete(listOf(item("deleted"), item("kept")))
        page.completeExceptionally(IllegalStateException("Offline"))

        assertEquals(listOf("kept"), model.items.map { it.thread.id })
    }

    @Test
    fun failedFirstPageKeepsTheCachedChatsUntilARefreshReplacesThem() = runBlocking {
        val cached = listOf(item("first"), item("second"), item("third"))
        val page = CompletableDeferred<AgentV2ThreadListResponse>()
        val client = FakeClient().apply {
            onCached = { cached }
            onList = { page.await() }
        }
        val model = makeModel(client)

        model.refresh()
        page.completeExceptionally(IllegalStateException("Offline"))

        assertEquals(cached.map { it.thread.id }, model.items.map { it.thread.id })
        assertFalse(model.hasLoadFailed)
        assertFalse(model.isLoading)

        // The refresh replaces the copy with the first page rather than loading as many chats as it shows
        client.onList = { AgentV2ThreadListResponse(listOf(item("fresh")), "next") }
        model.refresh()

        assertEquals(listOf("fresh"), model.items.map { it.thread.id })
        assertEquals(listOf<String?>(null, null), client.listCalls)
        assertEquals(1, client.cachedCalls)
    }

    @Test
    fun firstPageReadsTheCopiesOfItsLatestChatsAndRereadsOnlyChangedOnes() = runBlocking {
        val chats = (0..11).map { index ->
            item("c$index", "2026-01-${(28 - index).toString().padStart(2, '0')}T00:00:00Z")
                .let { it.copy(thread = it.thread.copy(messageCount = 1)) }
        }
        val news = item("news", "2026-02-01T00:00:00Z").let {
            it.copy(
                thread = it.thread.copy(
                    messageCount = 1,
                    news = AgentV2ThreadNewsCard(1, "News", publishedAt = "2026-02-01T00:00:00Z")
                )
            )
        }
        val page = listOf(news, item("empty", "2026-01-30T00:00:00Z")) + chats
        val reads = mutableListOf<String>()
        val histories = AgentCachedHistories(this) { threadId ->
            reads += threadId
            if (threadId == "c3") {
                null
            } else {
                AgentV2CachedMessages(AgentV2ThreadSummary(threadId, 1), emptyList(), false)
            }
        }
        suspend fun awaitReads(count: Int) = withTimeout(1_000) {
            while (reads.size < count) yield()
        }
        val freshPage = CompletableDeferred<AgentV2ThreadListResponse>()
        val client = FakeClient().apply {
            onCached = { page }
            onList = { freshPage.await() }
        }
        val model = makeModel(client, cachedHistories = histories)

        // The cached first page starts the reads, and the same fresh page reads nothing again
        model.refresh()
        awaitReads(10)
        freshPage.complete(AgentV2ThreadListResponse(page))
        yield()
        yield()

        // The top chat is read last, so it is the most recent in the SDK's cache and in memory
        assertEquals((9 downTo 0).map { "c$it" }, reads)
        assertNull(histories.get("c3"))
        assertNull(histories.get("c10"))
        assertNull(histories.get("news"))
        assertTrue(histories.get("c9") != null)

        val changed = chats[1].copy(thread = chats[1].thread.copy(messageCount = 2))
        client.onList = {
            AgentV2ThreadListResponse(listOf(news, changed) + chats.filterNot { it == chats[1] })
        }
        model.refresh()
        awaitReads(11)
        yield()
        assertEquals("c1", reads.last())
        assertEquals(11, reads.size)

        // At most ten chats: the least recently stored makes way, which is the lowest chat rather than the top one
        histories.storeLoadedPage(chats[10].thread, listOf(message("c10")), hasOlder = false)
        histories.storeLoadedPage(chats[11].thread, listOf(message("c11")), hasOlder = false)
        assertTrue(histories.get("c0") != null)
        assertNull(histories.get("c9"))
        assertTrue(histories.get("c11") != null)

        // The evicted chat is read again although its summary did not change, and the top chats stay
        model.refresh()
        awaitReads(12)
        yield()
        assertEquals("c9", reads[11])
        assertTrue(histories.get("c9") != null)
        assertTrue(histories.get("c0") != null)

        model.delete(chats[2].thread)
        assertNull(histories.get("c2"))
    }

    @Test
    fun lateCacheReadRestoresNoReplacedOrRemovedHistory() = runBlocking {
        val thread = AgentV2ThreadSummary("chat", 1, messageCount = 2)
        val other = AgentV2ThreadSummary("other", 1, messageCount = 1)
        fun copyOf(summary: AgentV2ThreadSummary) =
            AgentV2CachedMessages(summary, listOf(message(summary.id)), hasOlder = false)

        // The chat's copy changes while the SDK reads it
        val changes = listOf<Pair<String, (AgentCachedHistories) -> Unit>>(
            "fresh page" to {
                it.storeLoadedPage(thread.copy(revision = 2), listOf(message("chat")), false)
            },
            "empty page" to {
                it.storeLoadedPage(thread.copy(revision = 2, messageCount = 0), emptyList(), false)
            },
            "removal" to { it.remove("chat") },
            "reset" to { it.clear() }
        )
        for ((case, change) in changes) {
            val requested = CompletableDeferred<Unit>()
            val read = CompletableDeferred<AgentV2CachedMessages?>()
            val histories = AgentCachedHistories(this) {
                requested.complete(Unit)
                read.await()
            }
            histories.prefetch(listOf(thread))
            withTimeout(1_000) { requested.await() }

            change(histories)
            read.complete(copyOf(thread))
            yield()
            yield()

            val expectedRevision = 2.takeIf { case == "fresh page" }
            assertEquals(case, expectedRevision, histories.get("chat")?.thread?.revision)
        }

        // A removal before its queued read starts
        val reads = mutableListOf<String>()
        val firstRead = CompletableDeferred<AgentV2CachedMessages?>()
        val histories = AgentCachedHistories(this) { threadId ->
            reads += threadId
            if (threadId == other.id) firstRead.await() else copyOf(thread)
        }
        // The lower chat is read first
        histories.prefetch(listOf(thread, other))
        withTimeout(1_000) {
            while (reads.isEmpty()) yield()
        }

        histories.remove("chat")
        firstRead.complete(copyOf(other))
        yield()
        yield()

        assertNull(histories.get("chat"))
        assertEquals(listOf("other"), reads)
        assertTrue(histories.get("other") != null)
    }

    @Test
    fun failedDeletionStillReportsTheErrorAndKeepsTheThread() = runBlocking {
        val initial = item("chat")
        val error = IllegalStateException("Deletion failed")
        val errors = mutableListOf<Throwable>()
        val client = FakeClient().apply {
            onList = { AgentV2ThreadListResponse(listOf(initial), "next") }
            onDelete = { throw error }
        }
        val model = makeModel(client)
        model.onError = { errors.add(it) }
        model.refresh()

        model.delete(initial.thread)

        assertSame(error, errors.single())
        assertEquals(1, client.deleteCalls)
        assertEquals(listOf(initial), model.items)
        assertEquals("next", model.nextCursor)
        assertFalse(model.isLoading)
    }

    @Test
    fun pinAndRenamePreservePreviewAndCannotBeOverwrittenByOlderListResponse() = runBlocking {
        val initial = item("chat", "2026-10-19T08:00:00Z")
        val oldResult = CompletableDeferred<AgentV2ThreadListResponse>()
        val updates = mutableListOf<AgentV2ThreadUpdate>()
        val client = FakeClient().apply {
            onList = { AgentV2ThreadListResponse(listOf(initial)) }
            onUpdate = { id, update ->
                updates.add(update)
                val updated = initial.thread.copy(
                    id = id,
                    isPinned = update.isPinned,
                    title = update.title
                )
                onList =
                    { AgentV2ThreadListResponse(listOf(initial.copy(thread = updated))) }
                AgentV2ThreadResponse(updated)
            }
        }
        val model = makeModel(client)
        model.refresh()
        client.onList = { withContext(NonCancellable) { oldResult.await() } }
        model.refresh()

        model.setPinned(initial.thread, true)
        oldResult.complete(AgentV2ThreadListResponse(listOf(initial)))

        assertEquals(true, model.items.single().thread.isPinned)
        assertEquals(initial.preview, model.items.single().preview)
        model.rename(model.items.single().thread, "  Custom title  ")
        assertEquals("Custom title", updates.last().title)
        model.rename(model.items.single().thread, " \n ")
        assertNull(updates.last().title)
        assertNull(updates.last().isPinned)
        assertEquals(initial.preview, model.items.single().preview)
    }

    @Test
    fun failedPinPreservesThreadChangesReceivedWhileTheRequestWasPending() = runBlocking {
        val initial = item("chat")
        val pendingPin = CompletableDeferred<AgentV2ThreadResponse>()
        val client = FakeClient().apply {
            onList = { AgentV2ThreadListResponse(listOf(initial)) }
            onUpdate = { _, _ -> pendingPin.await() }
        }
        val model = makeModel(client)
        model.refresh()
        model.setPinned(initial.thread, true)
        val changed = initial.thread.copy(revision = 2, title = "Generated title", isPinned = true)
        model.applyThreadChange(changed)

        pendingPin.completeExceptionally(IllegalStateException("Pin refused"))

        assertEquals(changed.copy(isPinned = initial.thread.isPinned), model.items.single().thread)
        assertEquals(initial.preview, model.items.single().preview)
    }

    @Test
    fun deletionCannotBeDuplicatedOrOverwrittenByAnInflightLoad() = runBlocking {
        val initial = item("chat")
        val pendingDelete = CompletableDeferred<AgentV2ThreadDeleteResponse>()
        val oldResult = CompletableDeferred<AgentV2ThreadListResponse>()
        val client = FakeClient().apply {
            onList = { AgentV2ThreadListResponse(listOf(initial)) }
            onDelete = {
                pendingDelete.await().also {
                    onList = { AgentV2ThreadListResponse(emptyList()) }
                }
            }
        }
        val model = makeModel(client)
        model.refresh()
        client.onList = { withContext(NonCancellable) { oldResult.await() } }
        model.refresh()

        model.delete(initial.thread)
        model.delete(initial.thread)
        assertEquals(1, client.deleteCalls)
        pendingDelete.complete(AgentV2ThreadDeleteResponse(initial.thread.id, false))
        oldResult.complete(AgentV2ThreadListResponse(listOf(initial)))

        assertTrue(model.items.isEmpty())
        assertFalse(model.isLoading)
    }

    @Test
    fun mutationsAndThreadChangesKeepLoadedPagesAndOnlyUnknownThreadsRefresh() = runBlocking {
        val first = item("first", "2026-10-19T08:00:00Z")
        val second = item("second", "2026-10-18T08:00:00Z")
        val client = FakeClient().apply {
            onList = { cursor ->
                if (cursor == null) {
                    AgentV2ThreadListResponse(listOf(first), "next")
                } else {
                    AgentV2ThreadListResponse(listOf(second), "more")
                }
            }
            onUpdate = { id, update ->
                val thread = if (id == first.thread.id) first.thread else second.thread
                AgentV2ThreadResponse(thread.copy(title = update.title, isPinned = update.isPinned))
            }
        }
        val model = makeModel(client)
        model.refresh()
        model.loadMore()
        val changed = second.thread.copy(
            revision = 2,
            title = "Generated title",
            icon = "💡",
            isPinned = true,
            lastActivityAt = "2026-10-19T09:00:00Z"
        )

        model.applyThreadChange(changed)

        assertEquals(listOf(changed, first.thread), model.items.map { it.thread })
        assertEquals(second.preview, model.items.first().preview)
        assertEquals("more", model.nextCursor)
        assertEquals(2, client.listCalls.size)

        model.rename(changed, "Custom title")
        model.setPinned(first.thread, true)
        assertEquals(2, model.items.size)
        assertEquals("more", model.nextCursor)
        assertEquals(2, client.listCalls.size)
        model.delete(second.thread)
        assertEquals(listOf("first"), model.items.map { it.thread.id })
        assertEquals("more", model.nextCursor)
        assertEquals(2, client.listCalls.size)

        model.applyThreadChange(item("unknown").thread)

        assertEquals(3, client.listCalls.size)
        assertNull(client.listCalls.last())
        assertEquals("next", model.nextCursor)
    }

    @Test
    fun resetDiscardsRequestsAndMutationsFromThePreviousWalletSession() = runBlocking {
        val pending = CompletableDeferred<AgentV2ThreadListResponse>()
        val client = FakeClient().apply {
            onList = { withContext(NonCancellable) { pending.await() } }
        }
        val model = makeModel(client)
        model.refresh()
        model.reset()
        pending.complete(AgentV2ThreadListResponse(listOf(item("previous-wallet")), "old-cursor"))

        assertTrue(model.items.isEmpty())
        assertNull(model.nextCursor)
        assertFalse(model.isLoading)
        assertFalse(model.hasLoaded)
    }

    @Test
    fun pinningTakesPrecedenceOverActivityAndDaySectionsUseLastActivity() {
        val yesterday = item("yesterday", "2026-10-18T10:00:00Z")
        val today = item("today", "2026-10-19T10:00:00Z")
        val oldPinned = item("pinned", "2026-09-01T10:00:00Z", isPinned = true)

        val sections =
            groupAgentThreads(listOf(yesterday, today, oldPinned), TimeZone.getTimeZone("UTC"))

        assertEquals(
            listOf("pinned", "today", "yesterday"),
            sections.flatMap { section ->
                section.items.map { it.thread.id }
            }
        )
        assertNull(sections.first().day)
        assertEquals(date("2026-10-19T00:00:00Z").time, sections[1].day)
        assertEquals(date("2026-10-18T00:00:00Z").time, sections[2].day)
    }

    @Test
    fun calendarDayGroupsSurviveDaylightSavingAndTimestampUsesTheSameLocalDay() {
        val zone = TimeZone.getTimeZone("America/New_York")
        val now = date("2026-03-09T00:30:00-04:00")
        val yesterday = date("2026-03-08T00:30:00-05:00")

        assertEquals(
            AgentThreadDateFormatting.DayGroup.YESTERDAY,
            AgentThreadDateFormatting.dayGroup(yesterday, now, zone)
        )
        assertEquals(
            AgentThreadDateFormatting.DayGroup.WEEKDAY,
            AgentThreadDateFormatting.dayGroup(date("2026-03-03T22:00:00-05:00"), now, zone)
        )
        assertEquals(
            AgentThreadDateFormatting.DayGroup.DATE,
            AgentThreadDateFormatting.dayGroup(date("2026-03-02T22:00:00-05:00"), now, zone)
        )
        assertEquals(
            "Sun",
            AgentThreadDateFormatting.formatDate(yesterday, now, false, Locale.US, zone)
        )
    }

    @Test
    fun topRowsShowTheTimeTodayTheWeekdayWithinAWeekTheDayThisYearAndTheNumericDateBefore() {
        val now = date("2026-10-28T00:57:00Z")
        val russian = Locale.forLanguageTag("ru")

        assertEquals("00:00", formatTopRowTime("2026-10-28T00:00:00Z", now))
        assertEquals("Tue", formatTopRowTime("2026-10-27T23:57:00Z", now))
        assertEquals("Thu", formatTopRowTime("2026-10-22T23:59:00Z", now))
        assertEquals("пн", formatTopRowTime("2026-10-26T12:00:00Z", now, russian))
        assertEquals("Oct 21", formatTopRowTime("2026-10-21T23:59:00Z", now))
        assertEquals("21 окт", formatTopRowTime("2026-10-21T23:59:00Z", now, russian))
        // Every Russian month is cut to three letters
        assertEquals("4 сен", formatTopRowTime("2026-09-04T10:00:00Z", now, russian))
        assertEquals("4 фев", formatTopRowTime("2026-02-04T10:00:00Z", now, russian))

        // The last week reaches into the year before, and the rest of that year is numeric
        val newYear = date("2027-01-01T00:30:00Z")
        assertEquals("Thu", formatTopRowTime("2026-12-31T23:00:00Z", newYear))
        assertEquals("Wed", formatTopRowTime("2026-12-30T23:00:00Z", newYear))
        assertEquals("12/20/26", formatTopRowTime("2026-12-20T23:00:00Z", newYear))
        assertEquals("20.12.26", formatTopRowTime("2026-12-20T23:00:00Z", newYear, russian))

        // A row under its day's header shows the time
        assertEquals(
            "12:57",
            AgentThreadDateFormatting.formatRowTimestamp(
                date("2026-10-27T12:57:00Z"),
                now,
                shouldShowDateWhenNotToday = false,
                is24HourFormat = true,
                locale = Locale.US,
                timeZone = TimeZone.getTimeZone("UTC")
            )
        )
    }

    @Test
    fun dateCapsulesNameTodayAndYesterdayThenTheDateWithTheYearForAnotherYear() {
        val now = date("2026-11-07T12:00:00Z")

        assertEquals("Today", formatCapsuleDay("2026-11-07T00:10:00Z", now))
        assertEquals("Yesterday", formatCapsuleDay("2026-11-06T22:47:00Z", now))
        // The rest of the week takes the date, not the weekday
        assertEquals("November 3", formatCapsuleDay("2026-11-03T10:00:00Z", now))
        assertEquals("3 ноября", formatCapsuleDay("2026-11-03T10:00:00Z", now, "ru"))
        assertEquals("November 7, 2025", formatCapsuleDay("2025-11-07T10:00:00Z", now))
        assertEquals("7 ноября 2025", formatCapsuleDay("2025-11-07T10:00:00Z", now, "ru"))

        // A month abbreviated with a single dot loses it, and one with dots inside keeps them all
        val october = date("2026-10-07T10:00:00Z")
        fun formatShortDay(langCode: String) = AgentThreadDateFormatting
            .makeShortMonthFormat("d MMM", Locale.forLanguageTag(langCode))
            .apply { timeZone = TimeZone.getTimeZone("UTC") }
            .format(october)
        assertEquals("7 Okt", formatShortDay("de"))
        assertEquals("7 ต.ค.", formatShortDay("th"))

        // The platform's Russian and Ukrainian dates end the year with "г." and "р.", which Telegram's leave out
        assertEquals("d MMMM y", AgentThreadDateFormatting.removeYearSuffix("d MMMM y 'г'."))
        assertEquals("d MMMM y", AgentThreadDateFormatting.removeYearSuffix("d MMMM y 'р'."))
        assertEquals(
            "d 'de' MMMM 'de' y",
            AgentThreadDateFormatting.removeYearSuffix("d 'de' MMMM 'de' y")
        )
    }

    @Test
    fun aChatSupportHasShowsNoAnsweringStatus() = runBlocking {
        val chat = item("chat")
        val client = FakeClient().apply { onList = { AgentV2ThreadListResponse(listOf(chat)) } }
        val model = makeModel(client, AgentThreadReadState(read = { null }, write = {}))
        model.refresh()

        model.handleUpdate(
            AgentV2Update.RunStarted("client-run", "run", "chat", threadRevision = 2)
        )

        assertEquals("Analyzing", model.getActivityText(chat.thread))
        for (state in listOf("waiting", "operator")) {
            val thread = chat.thread.copy(support = AgentV2ThreadSupport(state))
            assertNull(model.getActivityText(thread))
        }
    }

    @Test
    fun answeringStatusHoldsUntilALaterLoadBringsTheAnswersPreview() = runBlocking {
        val question = item("chat").copy(preview = "Question")
        val client = FakeClient().apply { onList = { AgentV2ThreadListResponse(listOf(question)) } }
        val readState = AgentThreadReadState(read = { null }, write = {})
        val model = makeModel(client, readState)
        model.refresh()
        val changes = mutableListOf<Set<String>>()
        model.onActivityChange = { changes.add(it) }

        model.handleUpdate(
            AgentV2Update.RunStarted("client-run", "run", "chat", threadRevision = 2)
        )
        assertEquals("Analyzing", model.getActivityText("chat"))
        model.handleUpdate(AgentV2Update.TextDelta("client-run", "run", "chat", "answer", "Hi"))
        assertEquals("Writing", model.getActivityText("chat"))
        model.handleUpdate(
            AgentV2Update.MessageCompleted("client-run", "run", "chat", "answer", "complete")
        )

        // The row keeps the status rather than showing the question again
        assertEquals("Writing", model.getActivityText("chat"))
        assertTrue(readState.isUnread(question.thread))
        client.onList = {
            AgentV2ThreadListResponse(
                listOf(
                    AgentV2ThreadListItem(
                        question.thread.copy(revision = 3, messageCount = 2),
                        preview = "Answer"
                    )
                )
            )
        }
        model.refresh()

        assertNull(model.getActivityText("chat"))
        assertEquals("Answer", model.items.single().preview)
        assertEquals(setOf("chat"), changes.last())
    }

    @Test
    fun unreadStatePersistsAndClearsWhenTheChatShows() {
        var stored: String? = null
        val thread = AgentV2ThreadSummary("chat", revision = 1, messageCount = 2)
        val readState = AgentThreadReadState(read = { stored }, write = { stored = it })

        // A chat the device has never shown counts as read
        assertFalse(readState.isUnread(thread.copy(messageCount = 9)))
        readState.observe(listOf(thread), answeringThreadIds = emptySet())
        assertTrue(readState.isUnread(thread.copy(messageCount = 4)))

        readState.onChatAppeared("chat")
        readState.onAnswerCompleted("chat")
        assertFalse(readState.isUnread(thread.copy(messageCount = 4)))
        readState.onChatDisappeared("chat")
        readState.observe(listOf(thread.copy(messageCount = 4)), answeringThreadIds = emptySet())
        assertFalse(readState.isUnread(thread.copy(messageCount = 4)))

        readState.onAnswerCompleted("chat")
        val restored = AgentThreadReadState(read = { stored }, write = { stored = it })
        assertTrue(restored.isUnread(thread.copy(messageCount = 4)))
    }

    @Test
    fun operatorRepliesStayUnreadUntilTheirLoadedHistoryShowsAndPersistAcrossVisibility() {
        var stored: String? = "chat\t4\t0\t0"
        val readState = AgentThreadReadState(read = { stored }, write = { stored = it })
        val thread = AgentV2ThreadSummary(
            "chat",
            revision = 4,
            messageCount = 4,
            support = AgentV2ThreadSupport("operator", "2026-11-08T12:00:00.100Z")
        )
        assertFalse(readState.isUnread(thread.copy(support = null)))
        readState.observe(listOf(thread), answeringThreadIds = emptySet())
        assertTrue(readState.isUnread(thread))

        readState.onChatAppeared(thread.id)
        assertTrue(readState.isUnread(thread))
        readState.markSupportSeen(thread.id, "2026-11-08T12:00:00.000Z")
        assertTrue(readState.isUnread(thread))
        readState.markSupportSeen(thread.id, thread.support?.lastOperatorMessageAt)
        assertFalse(readState.isUnread(thread))
        readState.onChatDisappeared(thread.id, seenMessageCount = thread.messageCount)

        val restored = AgentThreadReadState(read = { stored }, write = { stored = it })
        assertFalse(restored.isUnread(thread))
        val newer = thread.copy(
            support = AgentV2ThreadSupport("operator", "2026-11-08T12:00:01.100Z")
        )
        restored.onChatAppeared(thread.id)
        restored.observe(listOf(newer), answeringThreadIds = emptySet())
        assertTrue(restored.isUnread(newer))
        restored.markSupportSeen(thread.id, newer.support?.lastOperatorMessageAt)
        restored.markSupportSeen(thread.id, thread.support?.lastOperatorMessageAt)
        assertFalse(restored.isUnread(newer))
        restored.onChatDisappeared(thread.id, seenMessageCount = newer.messageCount)
        assertFalse(restored.isUnread(newer))
    }

    @Test
    fun loadedOperatorHistoryAcknowledgedBeforeItsSummaryKeepsTheChatRead() {
        val readState = AgentThreadReadState(read = { null }, write = {})
        val thread = AgentV2ThreadSummary("chat", revision = 2, messageCount = 2)
        readState.observe(listOf(thread), answeringThreadIds = emptySet())
        readState.onChatAppeared(thread.id)
        val loadedOperatorMessageAt = "2026-11-08T12:00:00.100Z"
        readState.markSupportSeen(thread.id, loadedOperatorMessageAt)
        readState.onChatDisappeared(thread.id, seenMessageCount = thread.messageCount)

        val summary = thread.copy(
            support = AgentV2ThreadSupport("closed", loadedOperatorMessageAt)
        )
        readState.observe(listOf(summary), answeringThreadIds = emptySet())
        assertFalse(readState.isUnread(summary))
    }

    @Test
    fun supportDeliveryDoesNotMarkAnAgentAnswerUnread() = runBlocking {
        val thread = item("chat")
        val client = FakeClient().apply { onList = { AgentV2ThreadListResponse(listOf(thread)) } }
        val readState = AgentThreadReadState(read = { null }, write = {})
        val model = makeModel(client, readState)
        model.refresh()
        model.handleUpdate(AgentV2Update.RunStarted("client-run", "run", "chat", 2))
        model.handleUpdate(
            AgentV2Update.MessageCompleted(
                "client-run",
                "run",
                "chat",
                "question",
                "delivered_to_support"
            )
        )

        assertFalse(model.isUnread(thread.thread))
        model.reset()
    }

    @Test
    fun chatLeftWhileAnsweringOpensAtTheAnswerItHadNotShown() {
        var stored: String? = null
        val thread = AgentV2ThreadSummary("chat", revision = 1, messageCount = 4)
        val readState = AgentThreadReadState(read = { stored }, write = { stored = it })

        readState.onChatAppeared("chat")
        // The chat showed three settled messages; the answer still streamed as the user left
        readState.onChatDisappeared("chat", seenMessageCount = 3)
        readState.onAnswerCompleted("chat")
        readState.observe(listOf(thread), answeringThreadIds = emptySet())

        val restored = AgentThreadReadState(read = { stored }, write = { stored = it })
        assertTrue(restored.isUnread(thread))
        assertEquals(3, restored.getSeenMessageCountIfUnread(thread))
        restored.onChatAppeared("chat")
        assertNull(restored.getSeenMessageCountIfUnread(thread))
    }

    @Test
    fun discussionShowsItsNewsPictureOnlyWhileThePostIsItsLatestMessage() {
        val news = AgentV2ThreadNewsCard(
            eventId = 12,
            headline = "Stablecoin supply reaches a new record",
            imageUrl = "https://example.com/news.png",
            publishedAt = "2026-10-19T09:00:00Z"
        )
        val discussion = AgentV2ThreadSummary("news", revision = 1, messageCount = 1, news = news)

        assertEquals(news.imageUrl, agentThreadPreviewImageUrl(discussion))
        assertNull(agentThreadPreviewImageUrl(discussion.copy(messageCount = 3)))
        assertNull(agentThreadPreviewImageUrl(discussion.copy(news = news.copy(imageUrl = " "))))
        assertNull(agentThreadPreviewImageUrl(discussion.copy(news = null)))
    }

    @Test
    fun contactSupportWaitsForTheServerChatsAndOpensTheLatestOneSupportHas() = runBlocking {
        ConfigStore.init(ApiUpdate.ApiUpdateConfig(isAgentSupportEnabled = true))
        val page = CompletableDeferred<AgentV2ThreadListResponse>()
        val client = FakeClient().apply {
            onCached = { listOf(supportItem("cached", "operator")) }
            onList = { page.await() }
        }
        val model = makeModel(client)
        val opened = mutableListOf<AgentV2ThreadSummary?>()
        model.refresh()
        assertTrue(model.isCacheShown)

        model.requestSupportThread { opened += it }
        yield()
        assertTrue(opened.isEmpty())
        page.complete(
            AgentV2ThreadListResponse(
                listOf(
                    item("plain", "2026-01-05T00:00:00Z"),
                    supportItem("closed", "closed", "2026-01-04T00:00:00Z"),
                    supportItem("operator", "operator", "2026-01-01T00:00:00Z"),
                    supportItem("waiting", "waiting", "2026-01-02T00:00:00Z")
                )
            )
        )
        withTimeout(1_000) { while (opened.isEmpty()) yield() }
        assertEquals(listOf("waiting"), opened.map { it?.id })

        // The server's chats at hand answer at once, without a chat support has with a new one
        client.onList = { AgentV2ThreadListResponse(listOf(item("plain"))) }
        model.refresh()
        model.requestSupportThread { opened += it }
        assertEquals(listOf("waiting", null), opened.map { it?.id })
    }

    @Test
    fun settingsSupportRequestIsDroppedWhenTheListFailsToLoad() = runBlocking {
        ConfigStore.init(ApiUpdate.ApiUpdateConfig(isAgentSupportEnabled = true))
        val page = CompletableDeferred<AgentV2ThreadListResponse>()
        val client = FakeClient().apply { onList = { page.await() } }
        val model = makeModel(client)
        var called = 0
        model.onChange = {
            val canRequestSupport = model.hasLoaded && !model.hasLoadFailed
            if (model.confirmPendingSupportRequest(canRequestSupport)) called++
        }

        model.refresh()
        model.requestSupportWhenReady()
        page.completeExceptionally(IllegalStateException("Offline"))
        assertTrue(model.hasLoadFailed)

        client.onList = { AgentV2ThreadListResponse(emptyList()) }
        model.refresh()
        assertFalse(model.hasLoadFailed)
        assertFalse(model.isLoading)
        assertEquals(0, called)
    }

    @Test
    fun settingsSupportRequestWaitsForFreshLoadAfterAnEarlierFailure() = runBlocking {
        ConfigStore.init(ApiUpdate.ApiUpdateConfig(isAgentSupportEnabled = true))
        val client = FakeClient().apply { onList = { error("Offline") } }
        val model = makeModel(client)
        var called = 0
        model.onChange = {
            val canRequestSupport = model.hasLoaded && !model.hasLoadFailed
            if (model.confirmPendingSupportRequest(canRequestSupport)) called++
        }
        model.refresh()
        assertTrue(model.hasLoadFailed)

        val page = CompletableDeferred<AgentV2ThreadListResponse>()
        client.onList = { page.await() }
        model.refresh()
        model.requestSupportWhenReady()
        assertFalse(model.confirmPendingSupportRequest(canRequestSupport = false))
        page.complete(AgentV2ThreadListResponse(emptyList()))

        assertFalse(model.isLoading)
        assertFalse(model.hasLoadFailed)
        assertEquals(1, called)
    }

    @Test
    fun settingsSupportRequestIsDroppedWhenTheListLeavesTheScreen() = runBlocking {
        ConfigStore.init(ApiUpdate.ApiUpdateConfig(isAgentSupportEnabled = true))
        val page = CompletableDeferred<AgentV2ThreadListResponse>()
        val client = FakeClient().apply { onList = { page.await() } }
        val model = makeModel(client)
        var called = 0
        model.onChange = {
            val canRequestSupport = model.hasLoaded && !model.hasLoadFailed
            if (model.confirmPendingSupportRequest(canRequestSupport)) called++
        }

        model.refresh()
        model.requestSupportWhenReady()
        model.cancelPendingSupportRequest()
        page.complete(AgentV2ThreadListResponse(emptyList()))

        assertFalse(model.isLoading)
        assertEquals(0, called)
    }

    @Test
    fun settingsSupportRequestIsDroppedWhenTheServerDisablesHandoff() = runBlocking {
        ConfigStore.init(ApiUpdate.ApiUpdateConfig(isAgentSupportEnabled = true))
        val handoff = CompletableDeferred<String?>()
        val client = FakeClient().apply { onSupportHandoffStatus = { handoff.await() } }
        val model = makeModel(client)
        model.refresh()

        assertTrue(model.hasLoaded)
        assertTrue(client.starterHintsCalls.isEmpty())
        assertFalse(model.isSupportRequestVisible)
        model.requestSupportWhenReady()
        assertFalse(
            model.confirmPendingSupportRequest(canRequestSupport = model.isSupportRequestVisible)
        )

        handoff.complete("disabled")
        assertFalse(model.isSupportRequestVisible)
        model.requestSupportWhenReady()
        client.onSupportHandoffStatus = { "available" }
        model.refresh()

        assertTrue(model.isSupportRequestVisible)
        assertFalse(
            model.confirmPendingSupportRequest(canRequestSupport = model.isSupportRequestVisible)
        )
        model.requestSupportWhenReady()
        assertTrue(
            model.confirmPendingSupportRequest(canRequestSupport = model.isSupportRequestVisible)
        )
    }

    @Test
    fun contactSupportIsDroppedWhenTheChatsFailToLoad() = runBlocking {
        ConfigStore.init(ApiUpdate.ApiUpdateConfig(isAgentSupportEnabled = true))
        val client = FakeClient().apply { onList = { error("Unavailable") } }
        val model = makeModel(client)
        val opened = mutableListOf<AgentV2ThreadSummary?>()
        var dropCount = 0
        model.requestSupportThread(onDrop = { dropCount++ }) { opened += it }
        assertTrue(model.hasLoadFailed)
        // The list behind a sheet kept for the request gives it up
        assertEquals(1, dropCount)

        client.onList = { AgentV2ThreadListResponse(listOf(supportItem("waiting", "waiting"))) }
        model.refresh()
        assertTrue(opened.isEmpty())
        assertEquals(1, dropCount)
    }

    @Test
    fun contactSupportNeverChoosesFromTheCachedChatsAPageFailedBehind() = runBlocking {
        ConfigStore.init(ApiUpdate.ApiUpdateConfig(isAgentSupportEnabled = true))
        val page = CompletableDeferred<AgentV2ThreadListResponse>()
        val client = FakeClient().apply {
            onCached = { listOf(supportItem("cached", "operator")) }
            onList = { page.await() }
        }
        val model = makeModel(client)
        val opened = mutableListOf<AgentV2ThreadSummary?>()
        model.refresh()
        page.completeExceptionally(IllegalStateException("Offline"))
        assertTrue(model.isCacheShown)
        assertFalse(model.isLoading)

        model.requestSupportThread { opened += it }
        assertTrue(opened.isEmpty())
    }

    private fun supportItem(id: String, state: String, timestamp: String = "2026-01-01T00:00:00Z") =
        item(id, timestamp).let {
            it.copy(thread = it.thread.copy(support = AgentV2ThreadSupport(state)))
        }

    private fun item(
        id: String,
        timestamp: String = "2026-01-01T00:00:00Z",
        isPinned: Boolean = false
    ) = AgentV2ThreadListItem(
        AgentV2ThreadSummary(id, revision = 1, lastActivityAt = timestamp, isPinned = isPinned),
        preview = "Answer in $id"
    )

    private fun date(timestamp: String): Date = requireNotNull(parseAgentV2Timestamp(timestamp))

    private fun formatTopRowTime(timestamp: String, now: Date, locale: Locale = Locale.US): String =
        AgentThreadDateFormatting.formatRowTimestamp(
            date(timestamp),
            now,
            shouldShowDateWhenNotToday = true,
            is24HourFormat = true,
            locale = locale,
            timeZone = TimeZone.getTimeZone("UTC")
        )

    private fun formatCapsuleDay(timestamp: String, now: Date, langCode: String = "en"): String =
        AgentThreadDateFormatting.formatDayText(
            date(timestamp),
            now,
            today = "Today",
            yesterday = "Yesterday",
            langCode = langCode,
            timeZone = TimeZone.getTimeZone("UTC")
        )

    private fun message(threadId: String) = AgentV2PersistedMessage(
        "$threadId-question",
        threadId,
        "user",
        "complete",
        content = AgentV2MessageContent.Markdown("Question"),
        createdAt = "2026-01-01T00:00:00Z"
    )

    private fun CoroutineScope.makeModel(
        client: FakeClient,
        readState: AgentThreadReadState = AgentThreadReadState(read = { null }, write = {}),
        cachedHistories: AgentCachedHistories = AgentCachedHistories(this) { null },
        makeSnapshot: suspend () -> AgentHostContextSnapshot = {
            val accountId = AccountStore.activeAccountId
            AgentHostContextSnapshot(accountId, JSONObject())
        }
    ) = AgentThreadListModel(
        CoroutineScope(coroutineContext + Dispatchers.Unconfined),
        client,
        readState = readState,
        activityTracker = AgentThreadActivityTracker(
            analyzingText = { "Analyzing" },
            writingText = { "Writing" },
            stepText = { it.code }
        ),
        cachedHistories = cachedHistories,
        activityHoldMillis = Long.MAX_VALUE,
        makeSnapshot = makeSnapshot
    )

    private class FakeClient : AgentThreadListClient {
        val listCalls = mutableListOf<String?>()
        val starterHintsCalls = mutableListOf<String?>()
        val starterHintsHosts = mutableListOf<JSONObject?>()
        var onStarterHints: suspend (String?, JSONObject?) -> AgentV2HintsResponse = { _, _ ->
            AgentV2HintsResponse("agent-starter-hints-v2", emptyList())
        }
        var onSupportHandoffStatus: suspend () -> String? = { null }
        var cachedCalls = 0
        var onCached: suspend () -> List<AgentV2ThreadListItem>? = { null }
        var deleteCalls = 0
        var onList: suspend (String?) -> AgentV2ThreadListResponse = {
            AgentV2ThreadListResponse(emptyList())
        }
        var onUpdate: suspend (String, AgentV2ThreadUpdate) -> AgentV2ThreadResponse = { id, _ ->
            AgentV2ThreadResponse(AgentV2ThreadSummary(id, 1))
        }
        var onDelete: suspend (String) -> AgentV2ThreadDeleteResponse = {
            AgentV2ThreadDeleteResponse(it, false)
        }

        override suspend fun getStarterHints(
            walletState: String?,
            host: JSONObject?
        ): AgentV2HintsResponse {
            starterHintsCalls.add(walletState)
            starterHintsHosts.add(host)
            return onStarterHints(walletState, host)
        }

        override suspend fun supportHandoffStatus() = onSupportHandoffStatus()

        override suspend fun list(cursor: String?): AgentV2ThreadListResponse {
            listCalls.add(cursor)
            return onList(cursor)
        }

        override suspend fun getCached(): List<AgentV2ThreadListItem>? {
            cachedCalls += 1
            return onCached()
        }

        override suspend fun update(id: String, update: AgentV2ThreadUpdate) = onUpdate(id, update)

        override suspend fun delete(id: String): AgentV2ThreadDeleteResponse {
            deleteCalls += 1
            return onDelete(id)
        }
    }

    companion object {
        private var previousLanguage: WLanguage? = null

        // The chats' cached histories observe wallet events through `WalletCore`, which reads the wallet storage
        @JvmStatic
        @BeforeClass
        fun initializeEmptyWalletStorage() {
            LocaleController::class.java.getDeclaredField("_activeLanguage").apply {
                isAccessible = true
                previousLanguage = get(null) as WLanguage?
                set(null, WLanguage.ENGLISH)
            }
            val storage = Proxy.newProxyInstance(
                IGlobalStorageProvider::class.java.classLoader,
                arrayOf(IGlobalStorageProvider::class.java)
            ) { _, method, _ ->
                when (method.name) {
                    "contains" -> false

                    "keysIn" -> emptyArray<String>()

                    "getInt", "getString", "getBool", "getDict", "getArray",
                    "incrementDoNotSynchronize", "decrementDoNotSynchronize",
                    "set", "setEmptyObject", "setEmptyObjects", "remove" -> null

                    else -> error("Unexpected wallet storage call: ${method.name}")
                }
            } as IGlobalStorageProvider
            WGlobalStorage.init(storage)
        }

        @JvmStatic
        @AfterClass
        fun restoreLanguage() {
            LocaleController::class.java.getDeclaredField("_activeLanguage").apply {
                isAccessible = true
                set(null, previousLanguage)
            }
        }
    }
}
