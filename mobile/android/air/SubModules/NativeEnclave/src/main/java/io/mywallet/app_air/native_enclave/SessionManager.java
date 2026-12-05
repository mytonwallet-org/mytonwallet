package io.mywallet.app_air.native_enclave;

import android.os.SystemClock;

import io.mywallet.app_air.native_enclave.auth.AuthType;

import java.security.SecureRandom;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;
import java.util.function.LongSupplier;

class SessionManager {

    private static final long LONG_SESSION_DURATION_MS = 5 * 60 * 1000; // 5 min

    /**
     * A usage-counted session dies by being spent, so a grant its operation never took would stay a
     * live permission to read the master key for as long as the process runs, and sessions are kept
     * per token rather than one at a time, so leftovers accumulate instead of replacing each other.
     * How long a grant may sit unspent is the caller's to state, because it depends on what asked
     * for it: an operation takes its read moments later, while a flow the user paces spends it
     * whenever the user is done and so asks for no deadline at all.
     */
    static final long DEFAULT_SHORT_SESSION_LIFETIME_MS = 5 * 60 * 1000; // 5 min

    private final Map<String, Session> sessions = new HashMap<>();

    // Deadlines run on a clock the user cannot set back, or a time change would keep a grant alive
    // past its lifetime; the wall clock only fills the `validUntil` reported to the caller.
    private final LongSupplier elapsedClock;

    SessionManager() {
        this(SystemClock::elapsedRealtime);
    }

    SessionManager(LongSupplier elapsedClock) {
        this.elapsedClock = elapsedClock;
    }

    static class Session {
        final String token;
        final long validUntil;
        long expiresAt;
        final long lifetimeMs;
        final byte[] masterKey;
        int remainingUsages;

        Session(String token, long validUntil, long expiresAt, long lifetimeMs, int remainingUsages,
                byte[] masterKey) {
            this.token = token;
            this.validUntil = validUntil;
            this.expiresAt = expiresAt;
            this.lifetimeMs = lifetimeMs;
            this.remainingUsages = remainingUsages;
            this.masterKey = masterKey;
        }

        void zeroize() {
            if (masterKey != null) {
                Arrays.fill(masterKey, (byte) 0);
            }
        }
    }

    static class SessionResult {
        final String token;
        final long validUntil;

        SessionResult(String token, long validUntil) {
            this.token = token;
            this.validUntil = validUntil;
        }
    }

    synchronized SessionResult createSession(AuthType authType, boolean isLong, byte[] masterKey) {
        return createSession(authType, isLong, 1, DEFAULT_SHORT_SESSION_LIFETIME_MS, masterKey);
    }

    synchronized SessionResult createSession(AuthType authType, boolean isLong, int usageCount,
                                             long shortSessionLifetimeMs, byte[] masterKey) {
        String token = authType.key + ":" + randomHex(16);
        long now = elapsedClock.getAsLong();
        purgeExpired(now);
        long lifetimeMs = isLong ? LONG_SESSION_DURATION_MS : shortSessionLifetimeMs;
        long validUntil = isLong ? System.currentTimeMillis() + LONG_SESSION_DURATION_MS : 0;
        sessions.put(token,
                new Session(token, validUntil, deadline(now, lifetimeMs), lifetimeMs, Math.max(usageCount, 1),
                        masterKey));
        return new SessionResult(token, validUntil);
    }

    /**
     * Every read hands back a copy rather than the session's own array. A session is wiped the
     * moment it dies - spent, aged out, retired by a migration or wiped by a reset - and
     * a caller still holding that array would go on to encrypt a secret with an all-zero key
     * without failing anywhere, storing it unrecoverably.
     */
    synchronized byte[] validateSessionAndGetMasterKey(String token, Boolean invalidateShortSession)
        throws Exception {
        purgeExpired(elapsedClock.getAsLong());

        // Anything past its deadline is already gone, so reaching a session here means it is live.
        Session session = sessions.get(token);
        if (session == null) {
            throw new Exception("Invalid or expired session token");
        }

        // A long session is granted for a span rather than for a count, so reading does not spend it.
        if (session.validUntil > 0) {
            return copyMasterKey(session);
        }

        if (session.remainingUsages <= 0) {
            session.zeroize();
            sessions.remove(token);
            throw new Exception("Invalid or expired session token");
        }

        byte[] masterKey = copyMasterKey(session);

        // Each read restarts the deadline, so an operation between its reads is not cut off midway, such as
        // a wallet whose SDK accounts already exist, while uses it never takes still lapse.
        session.expiresAt = deadline(elapsedClock.getAsLong(), session.lifetimeMs);

        // Short session (validUntil == 0): consume one configured use when requested.
        if (invalidateShortSession) {
            session.remainingUsages -= 1;
            if (session.remainingUsages == 0) {
                // A session that is gone must not leave the master key behind for as long as the
                // collector takes to notice.
                session.zeroize();
                sessions.remove(token);
            }
        }

        return masterKey;
    }

    // A lifetime of `NO_SESSION_DEADLINE_MS` has to stay endless rather than wrap into the past.
    private static long deadline(long now, long lifetimeMs) {
        return lifetimeMs > Long.MAX_VALUE - now ? Long.MAX_VALUE : now + lifetimeMs;
    }

    private static byte[] copyMasterKey(Session session) {
        return session.masterKey == null ? null : session.masterKey.clone();
    }

    // Whether the session can still be used, now and for the next `marginMs`, without spending a use
    synchronized boolean isUsable(String token, long marginMs) {
        Session session = sessions.get(token);
        if (session == null) {
            return false;
        }
        boolean hasUsesLeft = session.validUntil > 0 || session.remainingUsages > 0;
        return hasUsesLeft && session.expiresAt - elapsedClock.getAsLong() > marginMs;
    }

    synchronized void releaseUsages(String token, int count) {
        Session session = sessions.get(token);
        if (session == null || session.validUntil > 0 || count <= 0) {
            return;
        }
        session.remainingUsages -= count;
        if (session.remainingUsages <= 0) {
            session.zeroize();
            sessions.remove(token);
        }
    }

    synchronized void invalidateShortSession(String token) {
        Session session = sessions.get(token);
        if (session == null || session.validUntil > 0) {
            return;
        }
        session.zeroize();
        sessions.remove(token);
    }

    /**
     * A leftover is by definition the session nobody comes back to, so it cannot be relied on to
     * remove itself on the next read. Sweeping whenever the enclave is used next bounds how long a
     * dead session keeps the master key without a timer thread to own and cancel.
     */
    private void purgeExpired(long now) {
        Iterator<Map.Entry<String, Session>> iterator = sessions.entrySet().iterator();

        while (iterator.hasNext()) {
            Session session = iterator.next().getValue();

            if (now >= session.expiresAt) {
                session.zeroize();
                iterator.remove();
            }
        }
    }

    synchronized void clearAll() {
        for (Session session : sessions.values()) {
            session.zeroize();
        }
        sessions.clear();
    }

    private static String randomHex(int bytes) {
        byte[] buf = new byte[bytes];
        new SecureRandom().nextBytes(buf);
        StringBuilder sb = new StringBuilder(buf.length * 2);
        for (byte b : buf) {
            sb.append(String.format("%02x", b & 0xff));
        }
        return sb.toString();
    }
}
