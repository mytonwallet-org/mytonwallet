import type { DeveloperSettingsOverrideValue, GlobalState, ProviderTerms } from '../types';

import { ANIMATION_LEVEL_MIN, IS_GRAM_WALLET } from '../../config';
import { getProviderTermsVersion } from '../helpers/providerTerms';

function selectOverriddenValue<Value>(
  originalValue: Value | undefined,
  overrideValue: DeveloperSettingsOverrideValue<Value> | undefined,
) {
  if (overrideValue === undefined) {
    return originalValue;
  }

  if (overrideValue === '__undefined') {
    return undefined;
  }

  return overrideValue;
}

export function selectDeveloperSettingsOverrides(global: GlobalState) {
  return global.settings.developerSettingsOverrides;
}

export function selectSeasonalThemeOverride(global: GlobalState) {
  return selectDeveloperSettingsOverrides(global)?.seasonalTheme;
}

export function selectSeasonalTheme(global: GlobalState) {
  return selectOverriddenValue(global.seasonalTheme, selectSeasonalThemeOverride(global));
}

/**
 * Whether the account data comes through the backend transport rather than the direct requests of the wallet: what
 * the developer chose, else what the backend config said last, which is off until a config turns it on.
 */
export function selectIsTransportEnabled(global: GlobalState) {
  return selectDeveloperSettingsOverrides(global)?.isTransportEnabled ?? global.isTransportEnabled ?? false;
}

export function selectIsGaslessPreferred(global: GlobalState) {
  return Boolean(selectDeveloperSettingsOverrides(global)?.isGaslessPreferred);
}

// Gram Wallet always shows the 3D diamond for GRAM, other builds only after the developer override
export function selectIsGramDiamondEnabled(global: GlobalState) {
  return IS_GRAM_WALLET || Boolean(selectDeveloperSettingsOverrides(global)?.isGramDiamondEnabled);
}

/**
 * The 3D card is a motion effect, so it obeys the global animation switch as well as its own
 * setting. A user who turned animations off does not expect the card to keep moving.
 */
export function selectIs3dCardDisabled(global: GlobalState) {
  return Boolean(global.settings.is3dCardDisabled)
    || global.settings.animationLevel === ANIMATION_LEVEL_MIN;
}

export function selectAreProviderTermsAccepted(global: GlobalState, terms: ProviderTerms = 'thirdPartyProviders') {
  const version = getProviderTermsVersion(terms);
  return version !== undefined && (global.settings.acceptedTermsVersions?.[terms] ?? 0) >= version;
}
