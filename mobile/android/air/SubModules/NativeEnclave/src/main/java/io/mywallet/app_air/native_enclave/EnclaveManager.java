package io.mywallet.app_air.native_enclave;

import android.content.Context;

import androidx.fragment.app.FragmentActivity;

import io.mywallet.app_air.native_enclave.auth.AuthType;
import io.mywallet.app_air.native_enclave.auth.BiometricAuth;
import io.mywallet.app_air.native_enclave.auth.EnclaveAuth;
import io.mywallet.app_air.native_enclave.auth.PasscodeAuth;
import io.mywallet.app_air.native_enclave.crypto.AesGcm;
import io.mywallet.app_air.native_enclave.crypto.KeyDerivation;
import io.mywallet.app_air.native_enclave.storage.EnclaveStorage;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.EnumMap;
import java.util.List;
import java.util.Objects;
import java.util.function.Consumer;
import java.util.function.IntConsumer;

import javax.crypto.SecretKey;

public class EnclaveManager {

    public static EnclaveManager sharedInstance;

    /**
     * A short-session lifetime that never lapses. The app lock leaves such a grant alone too, as
     * the flow holding it may already be past a step it cannot undo, like the SDK storing accounts.
     */
    public static final long NO_SESSION_DEADLINE_MS = Long.MAX_VALUE;

    private final EnclaveStorage storage;
    private final SessionManager sessionManager;
    private final EnumMap<AuthType, EnclaveAuth> auths;

    public EnclaveManager(Context context) {
        this.storage = new EnclaveStorage(context);
        this.sessionManager = new SessionManager();
        this.auths = new EnumMap<>(AuthType.class);
        auths.put(AuthType.PASSCODE, new PasscodeAuth(storage));
        auths.put(AuthType.BIOMETRIC, new BiometricAuth(storage));
    }

    // --- Callback ---

    public interface SessionCallback {
        void onSuccess(String token, long validUntil);

        void onError(String error);

        default void onRemembered(String token, long validUntil) {
        }
    }

    // --- Auth: Setup ---

    /**
     * The lifetime is asked for rather than assumed: the grant this mints is never spent by the
     * call that asked for it, it continues into whatever the caller does next, so there is no
     * lifetime that is right unless the caller says which one.
     */
    public void setupAuth(AuthType authType, String passcode, long shortSessionLifetimeMs,
                          FragmentActivity activity, SessionCallback callback) {
        try {
            ensureStorageCanBeInitialized();
            reset();
        } catch (Exception e) {
            callback.onError("setupAuth: " + e.getMessage());
            return;
        }

        byte[] masterKey = KeyDerivation.generateMasterKey();
        Objects.requireNonNull(auths.get(authType)).setup(activity, masterKey, passcode, new EnclaveAuth.SetupCallback() {
            @Override
            public void onSuccess() {
                try {
                    storage.storeCurrentVersion();
                    resolveWithSession(authType, false, 1, shortSessionLifetimeMs, masterKey,
                            callback);
                } catch (Exception e) {
                    reset();
                    callback.onError("setupAuth: " + e.getMessage());
                }
            }

            @Override
            public void onError(String error) {
                callback.onError(error);
            }
        });
    }

    // --- Auth: Authorize ---

    public void authorize(AuthType authType, boolean isLong, String passcode,
                          FragmentActivity activity, SessionCallback callback) {
        authorize(authType, isLong, 1, SessionManager.DEFAULT_SHORT_SESSION_LIFETIME_MS, passcode,
                activity, callback);
    }

    public void authorize(AuthType authType, boolean isLong, int usageCount,
                          long shortSessionLifetimeMs, String passcode,
                          FragmentActivity activity, SessionCallback callback) {
        authorize(authType, isLong, shortSessionLifetimeMs, passcode, activity,
            createSession -> createSession.accept(usageCount), callback);
    }

    public void authorize(AuthType authType, boolean isLong, long shortSessionLifetimeMs, String passcode,
                          FragmentActivity activity, Consumer<IntConsumer> onAuthenticated,
                          SessionCallback callback) {
        authorize(authType, isLong, false, shortSessionLifetimeMs, passcode, activity, onAuthenticated,
            callback);
    }

    /**
     * With {@code remember}, a remembered session is created beside the caller's grant rather than in
     * its place, so remembering changes neither the grant's lifetime nor its usage budget.
     */
    public void authorize(AuthType authType, boolean isLong, boolean remember, long shortSessionLifetimeMs,
                          String passcode, FragmentActivity activity, Consumer<IntConsumer> onAuthenticated,
                          SessionCallback callback) {
        try {
            requireCurrentStorageVersion();
        } catch (Exception e) {
            callback.onError("authorize: " + e.getMessage());
            return;
        }

        Objects.requireNonNull(auths.get(authType)).authorize(activity, passcode, new EnclaveAuth.AuthorizeCallback() {
            @Override
            public void onSuccess(byte[] masterKey) {
                onAuthenticated.accept(usageCount -> {
                    if (remember && !isLong) {
                        SessionManager.SessionResult remembered = sessionManager.createSession(
                            authType, true, masterKey.clone());
                        callback.onRemembered(remembered.token, remembered.validUntil);
                    }
                    resolveWithSession(
                        authType, isLong, usageCount, shortSessionLifetimeMs, masterKey, callback);
                });
            }

            @Override
            public void onError(String error) {
                if (error == null)
                    callback.onSuccess(null, 0);
                else
                    callback.onError(error);
            }
        });
    }

    public void authorizeWithBiometrics(FragmentActivity activity,
                                        long shortSessionLifetimeMs,
                                        Consumer<IntConsumer> onAuthenticated,
                                        SessionCallback callback) {
        try {
            requireCurrentStorageVersion();
        } catch (Exception e) {
            callback.onError("authorize: " + e.getMessage());
            return;
        }

        Objects.requireNonNull(auths.get(AuthType.BIOMETRIC)).authorize(
            activity,
            null,
            new EnclaveAuth.AuthorizeCallback() {
                @Override
                public void onSuccess(byte[] masterKey) {
                    onAuthenticated.accept(usageCount -> resolveWithSession(
                        AuthType.BIOMETRIC,
                        false,
                        usageCount,
                        shortSessionLifetimeMs,
                        masterKey,
                        callback
                    ));
                }

                @Override
                public void onError(String error) {
                    if (error == null)
                        callback.onSuccess(null, 0);
                    else
                        callback.onError(error);
                }
            }
        );
    }

    // --- Auth: Migrate ---

    public void migrateAuth(String currentToken, AuthType newAuthType, String passcode,
                            boolean shouldReplace, FragmentActivity activity, SessionCallback callback) {
        migrateAuth(currentToken, newAuthType, passcode, shouldReplace, 1,
                SessionManager.DEFAULT_SHORT_SESSION_LIFETIME_MS, activity, callback);
    }

    public void migrateAuth(String currentToken, AuthType newAuthType, String passcode,
                            boolean shouldReplace, int usageCount, long shortSessionLifetimeMs,
                            FragmentActivity activity, SessionCallback callback) {
        try {
            requireCurrentStorageVersion();

            // Survives `invalidateShortSession` below: a read hands back a copy, not the array the
            // old session is about to have wiped.
            byte[] masterKey = sessionManager.validateSessionAndGetMasterKey(currentToken, false);
            AuthType currentAuthType = parseAuthTypeFromToken(currentToken);

            Objects.requireNonNull(auths.get(newAuthType)).setup(activity, masterKey, passcode, new EnclaveAuth.SetupCallback() {
                @Override
                public void onSuccess() {
                    sessionManager.invalidateShortSession(currentToken);
                    if (shouldReplace && currentAuthType != newAuthType) {
                        Objects.requireNonNull(auths.get(currentAuthType)).destroy();
                    }
                    resolveWithSession(newAuthType, false, usageCount, shortSessionLifetimeMs,
                            masterKey, callback);
                }

                @Override
                public void onError(String error) {
                    callback.onError(error);
                }
            });
        } catch (Exception e) {
            callback.onError("migrateAuth: " + e.getMessage());
        }
    }

    /**
     * Whether the session behind `token` can still be used for at least `marginMs`, without spending a use. A
     * remembered passcode's session lapses after a few minutes, so a flow that asked for it early checks it again.
     */
    public boolean isSessionUsable(String token, long marginMs) {
        return sessionManager.isUsable(token, marginMs);
    }

    /**
     * Takes the grant for an operation about to make something it cannot take back, so the grant can
     * no longer lapse under it; a grant already gone fails here, before that step.
     */
    public void claimSession(String token) throws Exception {
        zeroize(sessionManager.validateSessionAndGetMasterKey(token, false));
    }

    public void releaseSessionUsages(String token, int count) {
        sessionManager.releaseUsages(token, count);
    }

    public void removeAuth(AuthType authType) {
        Objects.requireNonNull(auths.get(authType)).destroy();
    }

    // --- Secrets ---

    public void importSecret(String id, String secret, String token) throws Exception {
        requireCurrentStorageVersion();
        byte[] masterKey = sessionManager.validateSessionAndGetMasterKey(token, true);
        try {
            storage.storeSecret(id, encryptForStorage(secret.getBytes(StandardCharsets.UTF_8), masterKey));
        } finally {
            zeroize(masterKey);
        }
    }

    public String exportSecret(String id, String token) throws Exception {
        requireCurrentStorageVersion();
        byte[] masterKey = sessionManager.validateSessionAndGetMasterKey(token, true);
        byte[] decrypted;
        try {
            decrypted = decryptFromStorage(storage.loadSecret(id), masterKey);
        } finally {
            zeroize(masterKey);
        }
        return new String(decrypted, StandardCharsets.UTF_8);
    }

    public void duplicateSecret(String fromId, String toId) throws Exception {
        requireCurrentStorageVersion();
        storage.copySecret(fromId, toId);
    }

    public void removeSecret(String id) {
        storage.removeSecret(id);
    }

    public void sign(String id, String ignoredData, String token) throws Exception {
        requireCurrentStorageVersion();
        // Signing needs the session spent, not the key it holds, so the copy the read hands back is
        // erased here rather than left for the collector to get to.
        zeroize(sessionManager.validateSessionAndGetMasterKey(token, true));
        if (!storage.hasSecret(id)) {
            throw new Exception("Secret not found: " + id);
        }
        // Stub: signing not yet implemented
    }

    // --- Reset ---

    public void reset() {
        sessionManager.clearAll();
        for (EnclaveAuth auth : auths.values()) {
            auth.destroy();
        }
        storage.clear();
    }

    // --- Migration from JS enclave ---

    public void migrateSecrets(List<String[]> secrets, AuthType authType, String passcode,
                               FragmentActivity activity, SessionCallback callback) {
        migrateSecrets(secrets, authType, passcode, 1,
                SessionManager.DEFAULT_SHORT_SESSION_LIFETIME_MS, activity, callback);
    }

    public void migrateSecrets(List<String[]> secrets, AuthType authType, String passcode,
                               int usageCount, long shortSessionLifetimeMs,
                               FragmentActivity activity, SessionCallback callback) {
        try {
            ensureStorageCanBeInitialized();
        } catch (Exception e) {
            callback.onError("migrateSecrets: " + e.getMessage());
            return;
        }

        reset();
        try {
            byte[] masterKey = KeyDerivation.generateMasterKey();
            List<String[]> encryptedPairs = new ArrayList<>();
            for (String[] entry : secrets) {
                String enclaveEncrypted = encryptForStorage(entry[1].getBytes(StandardCharsets.UTF_8), masterKey);
                encryptedPairs.add(new String[]{entry[0], enclaveEncrypted});
            }

            Objects.requireNonNull(auths.get(authType)).setup(activity, masterKey, passcode, new EnclaveAuth.SetupCallback() {
                @Override
                public void onSuccess() {
                    try {
                        storage.storeSecretsBatch(encryptedPairs);
                        storage.storeCurrentVersionWithLegacyCleanupPending();
                        resolveWithSession(authType, false, usageCount, shortSessionLifetimeMs,
                                masterKey, callback);
                    } catch (Exception e) {
                        reset();
                        callback.onError("migrateSecrets: " + e.getMessage());
                    }
                }

                @Override
                public void onError(String error) {
                    reset();
                    callback.onError(error);
                }
            });
        } catch (Exception e) {
            reset();
            callback.onError("migrateSecrets: " + e.getMessage());
        }
    }

    // --- Helpers ---

    public boolean isLegacyMigrationAllowed() {
        try {
            return storage.loadVersion() == null;
        } catch (Exception e) {
            return false;
        }
    }

    public boolean isLegacyCleanupPending() {
        try {
            requireCurrentStorageVersion();
            return storage.isLegacyCleanupPending();
        } catch (Exception e) {
            return false;
        }
    }

    public boolean isPasscodeAuthConfigured() {
        try {
            requireCurrentStorageVersion();
            return storage.hasPasscodeCredential();
        } catch (Exception e) {
            return false;
        }
    }

    public boolean isBiometricAuthConfigured() {
        try {
            requireCurrentStorageVersion();
            return storage.hasMasterKey(AuthType.BIOMETRIC);
        } catch (Exception e) {
            return false;
        }
    }

    public boolean hasSecret(String id) {
        return storage.hasSecret(id);
    }

    public void completeLegacyCleanup() {
        storage.completeLegacyCleanup();
    }

    private void ensureStorageCanBeInitialized() throws Exception {
        Integer version = storage.loadVersion();
        if (version == null) {
            return;
        }
        if (version == EnclaveStorage.CURRENT_VERSION) {
            throw new Exception("Authentication is already configured");
        }
        throw new Exception("Unsupported enclave version: " + version);
    }

    private void requireCurrentStorageVersion() throws Exception {
        Integer version = storage.loadVersion();
        if (version == null) {
            throw new Exception("Enclave storage is not configured");
        }
        if (version != EnclaveStorage.CURRENT_VERSION) {
            throw new Exception("Unsupported enclave version: " + version);
        }
    }

    private String encryptForStorage(byte[] data, byte[] masterKey) throws Exception {
        SecretKey aesKey = KeyDerivation.importMasterKey(masterKey);
        return AesGcm.encrypt(data, aesKey);
    }

    private byte[] decryptFromStorage(String stored, byte[] masterKey) throws Exception {
        SecretKey aesKey = KeyDerivation.importMasterKey(masterKey);
        return AesGcm.decrypt(stored, aesKey);
    }

    /** A read hands back a copy of the key, and a copy nobody erases outlives the session it came from. */
    private static void zeroize(byte[] keyBytes) {
        if (keyBytes != null) {
            Arrays.fill(keyBytes, (byte) 0);
        }
    }

    private void resolveWithSession(AuthType authType, boolean isLong, int usageCount,
                                    long shortSessionLifetimeMs, byte[] masterKey,
                                    SessionCallback callback) {
        SessionManager.SessionResult result = sessionManager.createSession(
            authType, isLong, usageCount, shortSessionLifetimeMs, masterKey);
        callback.onSuccess(result.token, result.validUntil);
    }

    public static AuthType parseAuthTypeFromToken(String token) {
        String prefix = token.split(":")[0];
        for (AuthType type : AuthType.values()) {
            if (type.key.equals(prefix)) return type;
        }
        return null;
    }
}
