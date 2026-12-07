export type SecretBackendKind = 'macosKeychain' | 'linuxSecretService' | 'file' | 'env';

/** Where the wallet secret, the passcode that unlocks the Enclave, is kept */
export interface SecretStore {
  kind: SecretBackendKind;
  read(): Promise<string | undefined>;
  write(secret: string): Promise<void>;
  remove(): Promise<void>;
}
