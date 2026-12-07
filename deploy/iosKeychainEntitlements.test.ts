const { readFileSync, readdirSync } = require('fs');
const path = require('path');

const ENTITLEMENTS_DIRECTORY = path.join(__dirname, '../mobile/ios/App/Entitlements');
const WALLET_KEYCHAIN_SOURCE = path.join(
  __dirname,
  '../mobile/ios/Air/SubModules/WalletKeychain/WalletKeychain.swift',
);

// A build that drops its group cannot reach any wallet, so every future build has to keep it.
const WALLET_GROUP_BY_APP: Record<string, string> = {
  'MyTonWallet.entitlements': 'group.org.mytonwallet.app.keychain',
  'MyTonWallet_AirOnly.entitlements': 'group.org.mytonwallet.app.keychain',
  'MyTonWallet_Preview.entitlements': 'group.org.mytonwallet.app.preview.keychain',
  'GramWallet.entitlements': 'group.io.gramwallet.app.keychain',
  'KeychainTestHost.entitlements': 'group.org.mytonwallet.keychain-tests',
};

const BUNDLE_ID_BY_GROUP: Record<string, string> = {
  'group.org.mytonwallet.app.keychain': 'org.mytonwallet.app',
  'group.org.mytonwallet.app.preview.keychain': 'org.mytonwallet.app.preview',
  'group.io.gramwallet.app.keychain': 'io.gramwallet.app',
  'group.org.mytonwallet.keychain-tests': 'org.mytonwallet.KeychainTestHost',
};

// Every member of an App Group can query Keychain items in it, whatever their service name.
const EXTENSIONS = [
  'AirWidgetExtension.entitlements',
  'AirWidgetExtension_Preview.entitlements',
  'GramWalletWidgetExtension.entitlements',
  'GramWalletNotificationServiceExtension.entitlements',
  'MyTonWalletNotificationServiceExtension.entitlements',
  'MyTonWalletNotificationServiceExtension_Preview.entitlements',
];

function readEntitlements(file: string): string {
  return readFileSync(path.join(ENTITLEMENTS_DIRECTORY, file), 'utf8');
}

function applicationGroups(file: string): string[] {
  const groups = /<key>com\.apple\.security\.application-groups<\/key>\s*<array>([\s\S]*?)<\/array>/
    .exec(readEntitlements(file))?.[1] ?? '';
  return [...groups.matchAll(/<string>([^<]+)<\/string>/g)].map((match) => match[1]);
}

describe('wallet keychain entitlements', () => {
  it('classifies every entitlements file, so a new target has to choose a side', () => {
    expect(readdirSync(ENTITLEMENTS_DIRECTORY).sort()).toEqual(
      [...Object.keys(WALLET_GROUP_BY_APP), ...EXTENSIONS].sort(),
    );
  });

  it.each(Object.entries(WALLET_GROUP_BY_APP))('%s keeps its wallet group', (file, group) => {
    expect(applicationGroups(file)).toContain(group);
  });

  it.each(EXTENSIONS)('%s stays outside every wallet group', (file) => {
    const walletGroups = new Set(Object.values(WALLET_GROUP_BY_APP));
    expect(applicationGroups(file).filter((group) => walletGroups.has(group))).toEqual([]);
  });

  it('keeps each flavor out of the wallet groups of the others', () => {
    Object.entries(WALLET_GROUP_BY_APP).forEach(([file, ownGroup]) => {
      const otherGroups = Object.values(WALLET_GROUP_BY_APP).filter((group) => group !== ownGroup);
      expect(applicationGroups(file).filter((group) => otherGroups.includes(group))).toEqual([]);
    });
  });

  // This entitlement would change where unscoped writes of every target land.
  it('does not declare a keychain sharing group', () => {
    [...Object.keys(WALLET_GROUP_BY_APP), ...EXTENSIONS].forEach((file) => {
      expect(readEntitlements(file)).not.toContain('keychain-access-groups');
    });
  });

  it.each(Object.entries(BUNDLE_ID_BY_GROUP))('maps %s to %s in the code', (group, bundleId) => {
    expect(readFileSync(WALLET_KEYCHAIN_SOURCE, 'utf8')).toContain(`case "${bundleId}": "${group}"`);
  });
});
