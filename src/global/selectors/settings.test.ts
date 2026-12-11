import type { GlobalState } from '../types';

import { INITIAL_STATE } from '../initialState';
import { selectAreProviderTermsAccepted, selectIsTransportEnabled } from './settings';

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

describe('selectIsTransportEnabled', () => {
  it('is off until a backend config turns it on', () => {
    expect(selectIsTransportEnabled({ ...INITIAL_STATE, isTransportEnabled: undefined })).toBe(false);
    expect(selectIsTransportEnabled({ ...INITIAL_STATE, isTransportEnabled: true })).toBe(true);
  });

  it('keeps what the developer switched it to, whatever the backend config says', () => {
    expect(selectIsTransportEnabled(buildGlobalWithTransport(false, true))).toBe(false);
    expect(selectIsTransportEnabled(buildGlobalWithTransport(true, false))).toBe(true);
  });
});

function buildGlobalWithTransport(developerChoice: boolean, backendValue?: boolean): GlobalState {
  return {
    ...INITIAL_STATE,
    isTransportEnabled: backendValue,
    settings: {
      ...INITIAL_STATE.settings,
      developerSettingsOverrides: { isTransportEnabled: developerChoice },
    },
  };
}

function buildGlobal(acceptedVersion?: number): GlobalState {
  return {
    ...INITIAL_STATE,
    settings: {
      ...INITIAL_STATE.settings,
      acceptedTermsVersions: acceptedVersion === undefined ? undefined : { thirdPartyProviders: acceptedVersion },
    },
  };
}
