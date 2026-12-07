import type { GlobalState } from '../types';

import { INITIAL_STATE } from '../initialState';
import { selectAreProviderTermsAccepted } from './settings';

const TERMS_VERSION = 2;

jest.mock('../../config', () => ({
  ...jest.requireActual('../../config'),
  THIRD_PARTY_PROVIDERS_TERMS_VERSION: 2,
}));

describe('selectAreProviderTermsAccepted', () => {
  it('asks for the terms the user has not accepted yet', () => {
    expect(selectAreProviderTermsAccepted(buildGlobal())).toBe(false);
  });

  it('keeps the consent to the current version', () => {
    expect(selectAreProviderTermsAccepted(buildGlobal(TERMS_VERSION))).toBe(true);
  });

  it('asks again after the terms version is raised', () => {
    expect(selectAreProviderTermsAccepted(buildGlobal(TERMS_VERSION - 1))).toBe(false);
  });
});

function buildGlobal(acceptedVersion?: number): GlobalState {
  return {
    ...INITIAL_STATE,
    settings: {
      ...INITIAL_STATE.settings,
      acceptedTermsVersions: acceptedVersion === undefined ? undefined : { thirdPartyProviders: acceptedVersion },
    },
  };
}
