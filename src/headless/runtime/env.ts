/**
 * Runtime settings the owner passes through the environment. The build bakes every `process.env` key the SDK
 * reads, so these are the only ones read at runtime.
 */

export type SecretBackendOverride = 'keychain' | 'file' | 'env';

const SECRET_BACKEND_OVERRIDES = new Set<string>(['keychain', 'file', 'env']);

/** Parent directory of all profiles; `~/.mywallet` by default */
export function getHomeOverride() {
  return process.env.MYWALLET_HOME || undefined;
}

export function getProfileOverride() {
  return process.env.MYWALLET_PROFILE || undefined;
}

export function getSecretBackendOverride(): SecretBackendOverride | undefined {
  const value = process.env.MYWALLET_SECRET_BACKEND;

  return value && SECRET_BACKEND_OVERRIDES.has(value) ? value as SecretBackendOverride : undefined;
}

/** The wallet secret for hosts without a keychain, such as containers */
export function getEnvSecret() {
  return process.env.MYWALLET_PASSCODE || undefined;
}

/** Prints the stack of unexpected errors to standard error */
export function isDebugEnabled() {
  return process.env.MYWALLET_DEBUG === '1';
}
