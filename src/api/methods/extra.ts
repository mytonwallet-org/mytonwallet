/**
 * Methods a plain send/receive wallet never calls.
 *
 * Kept out of `methods/index` because the connector dispatches with `methods[fnName]`, and a dynamic
 * lookup on a namespace pins every export in it: nothing re-exported there can ever be tree-shaken. These
 * reach the dispatch table in `methods/registry.ts` only when `NO_EXTRA_FEATURES` is off, so such a build drops them.
 */
export * from './exploreSites';
export * from './legacyAuth';
export * from './mfa';
export * from './notifications';
export * from './portfolio';
export {
  initPerps,
  perpsGetPositions,
  perpsGetOpenOrders,
  perpsGetActivities,
  perpsGetAssets,
  perpsGetDepositAssets,
  perpsGetAsset,
  perpsGetAssetChart,
} from './perps';
export * from './staking';
export * from './swap';
export * from './walletConnectPay';

export * from './perpsTrading';
export { perpsRefreshPositions } from './perpsPositions';

export * from './operations';

/** The native apps ask it about the typed text, while the web checks the text itself */
export { getHasSentSecret } from '../../util/secretPhrase';
