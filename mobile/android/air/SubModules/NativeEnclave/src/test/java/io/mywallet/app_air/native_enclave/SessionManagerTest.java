package io.mywallet.app_air.native_enclave;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Test;
import io.mywallet.app_air.native_enclave.auth.AuthType;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

public class SessionManagerTest {

    private static final long LIFETIME_MS = SessionManager.DEFAULT_SHORT_SESSION_LIFETIME_MS;
    private static final long ALREADY_UP_MS = 0;

    private final AtomicLong elapsedClock = new AtomicLong(1_000);

    private SessionManager newManager() {
        return new SessionManager(elapsedClock::get);
    }

    @Test
    public void shortSessionGrantsExactlyItsConfiguredNumberOfUses() throws Exception {
        SessionManager manager = newManager();
        byte[] masterKey = new byte[32];
        SessionManager.SessionResult result =
                manager.createSession(AuthType.PASSCODE, false, 2, LIFETIME_MS, masterKey);

        assertArrayEquals(
                masterKey,
                manager.validateSessionAndGetMasterKey(result.token, true)
        );
        assertArrayEquals(
                masterKey,
                manager.validateSessionAndGetMasterKey(result.token, true)
        );

        try {
            manager.validateSessionAndGetMasterKey(result.token, true);
            fail("Expected the short session to be exhausted");
        } catch (Exception expected) {
            assertEquals("Invalid or expired session token", expected.getMessage());
        }
    }

    @Test
    public void eachReadRestartsTheDeadlineSoOnlyAnUntouchedRestLapses() throws Exception {
        for (boolean firstReadSpends : new boolean[]{false, true}) {
            SessionManager manager = newManager();
            SessionManager.SessionResult grant =
                    manager.createSession(AuthType.PASSCODE, false, 3, LIFETIME_MS, new byte[32]);

            elapsedClock.addAndGet(LIFETIME_MS / 2);
            manager.validateSessionAndGetMasterKey(grant.token, firstReadSpends);
            elapsedClock.addAndGet(LIFETIME_MS - 1);
            manager.validateSessionAndGetMasterKey(grant.token, true);

            elapsedClock.addAndGet(LIFETIME_MS);
            assertFalse(manager.isUsable(grant.token, 0));
        }
    }

    @Test
    public void exhaustingAShortSessionWipesItsCopyOfTheMasterKey() throws Exception {
        SessionManager manager = newManager();
        byte[] masterKey = new byte[32];
        Arrays.fill(masterKey, (byte) 7);
        byte[] expected = masterKey.clone();
        SessionManager.SessionResult result =
                manager.createSession(AuthType.PASSCODE, false, 1, LIFETIME_MS, masterKey);

        assertArrayEquals(
                expected,
                manager.validateSessionAndGetMasterKey(result.token, true)
        );
        assertArrayEquals(new byte[32], masterKey);
    }

    // A caller that has the key still has to finish encrypting with it, so nothing it was handed may
    // be wiped by whatever retires the session next - it would silently produce an all-zero key.
    @Test
    public void aKeyAlreadyHandedOutSurvivesTheReadThatRetiresTheSession() throws Exception {
        SessionManager manager = newManager();
        byte[] masterKey = new byte[32];
        Arrays.fill(masterKey, (byte) 7);
        byte[] expected = masterKey.clone();
        SessionManager.SessionResult result =
                manager.createSession(AuthType.PASSCODE, false, 2, LIFETIME_MS, masterKey);

        byte[] firstRead = manager.validateSessionAndGetMasterKey(result.token, true);
        manager.validateSessionAndGetMasterKey(result.token, true);

        assertArrayEquals(expected, firstRead);
    }

    @Test
    public void aShortSessionStopsWorkingOnceItsLifetimeIsUp() {
        SessionManager manager = newManager();
        SessionManager.SessionResult result =
                manager.createSession(AuthType.PASSCODE, false, 1, ALREADY_UP_MS, new byte[32]);

        try {
            manager.validateSessionAndGetMasterKey(result.token, true);
            fail("Expected the short session to be past its lifetime");
        } catch (Exception expected) {
            assertEquals("Invalid or expired session token", expected.getMessage());
        }
    }

    // The wall clock does not move here, so only a deadline kept on the elapsed clock can lapse.
    @Test
    public void sessionsLapseOnTheElapsedClockAlone() {
        SessionManager manager = newManager();
        SessionManager.SessionResult shortSession =
                manager.createSession(AuthType.PASSCODE, false, 1, LIFETIME_MS, new byte[32]);
        SessionManager.SessionResult longSession =
                manager.createSession(AuthType.PASSCODE, true, 1, LIFETIME_MS, new byte[32]);

        elapsedClock.addAndGet(LIFETIME_MS);

        assertFalse(manager.isUsable(shortSession.token, 0));
        assertFalse(manager.isUsable(longSession.token, 0));
        try {
            manager.validateSessionAndGetMasterKey(shortSession.token, true);
            fail("Expected the short session to lapse once its lifetime has elapsed");
        } catch (Exception expected) {
            assertEquals("Invalid or expired session token", expected.getMessage());
        }
    }

    // A flow the user paces is done whenever the user is, so its grant has to wait that long while
    // an operation's grant still lapses, and it stays spent by its single use.
    @Test
    public void aSessionWithoutADeadlineOutlastsAnyWaitButNotItsUse() throws Exception {
        SessionManager manager = newManager();
        SessionManager.SessionResult userPaced = manager.createSession(
                AuthType.PASSCODE, false, 1, EnclaveManager.NO_SESSION_DEADLINE_MS, new byte[32]);
        SessionManager.SessionResult operation =
                manager.createSession(AuthType.PASSCODE, false, 1, LIFETIME_MS, new byte[32]);

        elapsedClock.addAndGet(30L * 24 * 60 * 60 * 1000);

        assertFalse(manager.isUsable(operation.token, 0));
        assertTrue(manager.isUsable(userPaced.token, 30_000));
        manager.validateSessionAndGetMasterKey(userPaced.token, true);
        assertFalse(manager.isUsable(userPaced.token, 0));
    }

    @Test
    public void releasedUsesAreNoLongerGranted() throws Exception {
        SessionManager manager = newManager();
        SessionManager.SessionResult result =
                manager.createSession(AuthType.PASSCODE, false, 3, LIFETIME_MS, new byte[32]);

        manager.releaseUsages(result.token, 2);
        manager.validateSessionAndGetMasterKey(result.token, true);

        try {
            manager.validateSessionAndGetMasterKey(result.token, true);
            fail("Expected the released uses to be gone");
        } catch (Exception expected) {
            assertEquals("Invalid or expired session token", expected.getMessage());
        }
    }

    // A flow that checks usability before a read must ask for the passcode again rather than meet a
    // session swept between the check and the read.
    @Test
    public void aShortSessionCloseToItsDeadlineIsNotUsable() {
        SessionManager manager = newManager();
        SessionManager.SessionResult result =
                manager.createSession(AuthType.PASSCODE, false, 1, 10_000, new byte[32]);

        assertTrue(manager.isUsable(result.token, 0));
        assertFalse(manager.isUsable(result.token, 30_000));
    }

    // The leftover is precisely the session nobody comes back to, so it has to go without its own
    // token being presented again.
    @Test
    public void aLeftoverSessionIsWipedWithoutAnyoneComingBackForIt() {
        SessionManager manager = newManager();
        byte[] leftover = new byte[32];
        Arrays.fill(leftover, (byte) 7);
        manager.createSession(AuthType.PASSCODE, false, 1, ALREADY_UP_MS, leftover);

        manager.createSession(AuthType.PASSCODE, false, 1, LIFETIME_MS, new byte[32]);

        assertArrayEquals(new byte[32], leftover);
    }

    @Test
    public void concurrentReadsCannotExceedShortSessionBudget() throws Exception {
        SessionManager manager = newManager();
        SessionManager.SessionResult result =
                manager.createSession(AuthType.BIOMETRIC, false, 3, LIFETIME_MS, new byte[32]);
        int readerCount = 20;
        ExecutorService executor = Executors.newFixedThreadPool(readerCount);
        CountDownLatch ready = new CountDownLatch(readerCount);
        CountDownLatch start = new CountDownLatch(1);
        AtomicInteger successfulReads = new AtomicInteger();
        List<Future<?>> futures = new ArrayList<>();

        try {
            for (int i = 0; i < readerCount; i++) {
                futures.add(executor.submit(() -> {
                    ready.countDown();
                    start.await();
                    try {
                        manager.validateSessionAndGetMasterKey(result.token, true);
                        successfulReads.incrementAndGet();
                    } catch (Exception ignored) {
                    }
                    return null;
                }));
            }

            ready.await();
            start.countDown();
            for (Future<?> future : futures) {
                future.get();
            }
        } finally {
            executor.shutdownNow();
        }

        assertEquals(3, successfulReads.get());
    }
}
