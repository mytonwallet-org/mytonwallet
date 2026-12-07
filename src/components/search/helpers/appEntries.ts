import type { SearchActionEntry, SearchSettingEntry } from '../types';
import { SettingsState } from '../../../global/types';

import aboutImg from '../../../assets/settings/settings_about.svg';
import appearanceImg from '../../../assets/settings/settings_appearance.svg';
import assetsActivityImg from '../../../assets/settings/settings_assets-activity.svg';
import connectedDappsImg from '../../../assets/settings/settings_connected-dapps.svg';
import disclaimerImg from '../../../assets/settings/settings_disclaimer.svg';
import languageImg from '../../../assets/settings/settings_language.svg';
import notificationsImg from '../../../assets/settings/settings_notifications.svg';
import securityImg from '../../../assets/settings/settings_security.svg';
import tonWalletsImg from '../../../assets/settings/settings_ton-wallets.svg';
import walletVersionImg from '../../../assets/settings/settings_wallet-version.svg';

// Titles, aliases and keywords follow the iOS `UniversalSearchAppEntries` and the Android `AppSearchEntries`

export const SEARCH_ACTION_ENTRIES: SearchActionEntry[] = [
  {
    id: 'fund',
    titleKey: 'Fund',
    aliasKeys: ['Receive', 'Add Crypto'],
    keywords: ['deposit'],
    iconClassName: 'icon-action-add',
  },
  {
    id: 'send',
    titleKey: 'Send',
    keywords: ['transfer'],
    iconClassName: 'icon-action-send',
  },
  {
    id: 'swap',
    titleKey: 'Swap',
    aliasKeys: ['Trade'],
    keywords: ['exchange', 'convert'],
    iconClassName: 'icon-action-swap',
  },
  {
    id: 'earn',
    titleKey: 'Earn',
    aliasKeys: ['Stake'],
    keywords: ['staking'],
    iconClassName: 'icon-action-earn',
  },
  {
    id: 'buyWithCard',
    titleKey: 'Buy with Card',
    aliasKeys: ['Buy'],
    iconClassName: 'icon-card',
  },
];

export const SEARCH_SETTING_ENTRIES: SearchSettingEntry[] = [
  {
    state: SettingsState.Appearance,
    titleKey: 'Appearance',
    subtitleKey: 'Night Mode, Palette, Card',
    aliasKeys: ['Theme', 'Palette'],
    keywords: ['night mode', 'dark mode'],
    iconUrl: appearanceImg,
  },
  {
    state: SettingsState.PushNotifications,
    titleKey: 'Notifications & Sounds',
    subtitleKey: 'Wallets, Sounds',
    aliasKeys: ['Notifications', 'Sounds'],
    iconUrl: notificationsImg,
  },
  {
    state: SettingsState.Assets,
    titleKey: 'Assets & Activity',
    subtitleKey: 'Base Currency, Token Order, Hidden NFTs',
    aliasKeys: ['Base Currency'],
    keywords: ['token order'],
    iconUrl: assetsActivityImg,
  },
  {
    state: SettingsState.Dapps,
    titleKey: 'Connected Apps',
    aliasKeys: ['Connected Sites'],
    keywords: ['dapps', 'disconnect'],
    iconUrl: connectedDappsImg,
  },
  {
    state: SettingsState.Language,
    titleKey: 'Language',
    iconUrl: languageImg,
  },
  {
    state: SettingsState.WalletVersions,
    titleKey: 'Wallet Versions',
    subtitleKey: 'Your assets on other TON contracts',
    iconUrl: tonWalletsImg,
  },
  {
    state: SettingsState.Security,
    titleKey: 'Security',
    iconUrl: securityImg,
  },
  {
    state: SettingsState.WalletVariants,
    titleKey: 'Subwallets',
    subtitleKey: 'Other addresses for this wallet',
    iconUrl: walletVersionImg,
  },
  {
    state: SettingsState.HiddenNfts,
    titleKey: 'Hidden NFTs',
    iconUrl: assetsActivityImg,
  },
  {
    state: SettingsState.Disclaimer,
    titleKey: 'Use Responsibly',
    iconUrl: disclaimerImg,
  },
  {
    state: SettingsState.About,
    titleKey: 'About',
    iconUrl: aboutImg,
  },
];
