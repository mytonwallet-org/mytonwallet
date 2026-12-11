import { Address } from '@ton/core';

import type {
  ApiBackendStakingState,
  ApiBalanceByTokenId,
  ApiCheckTransactionDraftResult,
  ApiEthenaStakingState,
  ApiJettonStakingState,
  ApiLoyaltyType,
  ApiNetwork,
  ApiStakingCommonData,
  ApiStakingCommonResponse,
  ApiStakingJettonPool,
  ApiStakingState,
  ApiSubmitGasfullTransferResult,
} from '../../types';
import type { StakingPoolConfigUnpacked } from './contracts/JettonStaking/StakingPool';
import type { TonTransferParams } from './types';
import { ApiLiquidUnstakeMode, ApiTransactionDraftError } from '../../types';

import {
  DEBUG,
  ETHENA_STAKING_VAULT,
  JETTON_STAKING_POOLS,
  LIQUID_JETTON,
  LIQUID_POOL,
  TON_TSUSDE,
  TON_USDE,
  TONCOIN,
  UNSTAKE_TON_GRACE_PERIOD,
  VALIDATION_PERIOD_MS,
} from '../../../config';
import { parseAccountId } from '../../../util/account';
import { bigintDivideToNumber, bigintMultiplyToNumber } from '../../../util/bigint';
import { fromDecimal } from '../../../util/decimals';
import { getDevSettings } from '../../../util/devSettings';
import { explainApiTransferFee } from '../../../util/fee/transferFee';
import { logDebugError } from '../../../util/logs';
import { getIsActiveStakingState, getIsStakingUnstakeable, getUnstakeableBalance } from '../../../util/staking';
import { buildTokenId } from '../../../util/tokenId';
import { getNativeToken } from '../../../util/tokens';
import calcJettonStakingApr from '../../../util/ton/calcJettonStakingApr';
import {
  areAddressesEqual,
  buildJettonClaimPayload,
  buildJettonUnstakePayload,
  buildLiquidStakingDepositBody,
  buildLiquidStakingWithdrawBody,
  getJettonPoolStakeWallet,
  getTonClient,
  resolveTokenWalletAddress,
  toBase64Address,
  unpackDicts,
} from './util/tonCore';
import { TsUSDeWallet } from './contracts/Ethena/TsUSDeWallet';
import { StakeWallet } from './contracts/JettonStaking/StakeWallet';
import { StakingPool } from './contracts/JettonStaking/StakingPool';
import { NominatorPool } from './contracts/NominatorPool';
import { fetchStoredChainAccount, fetchStoredWallet } from '../../common/accounts';
import { callBackendGet } from '../../common/backend';
import { getAccountCache, getStakingCommonCache, updateAccountCache } from '../../common/cache';
import { getTokenByAddress, getTokenById } from '../../common/tokens';
import { isKnownStakingPool } from '../../common/utils';
import { MINUTE } from '../../constants';
import { isBackendTransportEnabled } from '../../transport/config';
import { STAKE_COMMENT, TON_GAS, UNSTAKE_COMMENT } from './constants';
import { checkTransactionDraft, submitGasfullTransfer } from './transfer';

import { getBackendTransportSdk } from '../../transport/BackendTransportSdk';

const ETHENA_LOCK_READ_WINDOW = 10 * MINUTE;

export async function checkStakeDraft(accountId: string, amount: bigint, state: ApiStakingState) {
  if (isUnexpectedJettonStakingPool(state)) {
    return { error: ApiTransactionDraftError.InvalidToAddress };
  }

  let result: ApiCheckTransactionDraftResult;

  switch (state.type) {
    case 'nominators': {
      if (amount < TON_GAS.stakeNominators) {
        return { error: ApiTransactionDraftError.InvalidAmount };
      }

      result = await checkTransactionDraft({
        accountId,
        toAddress: state.pool,
        amount: amount + TON_GAS.stakeNominators,
        payload: { type: 'comment', text: STAKE_COMMENT },
      });
      if (result.explainedFee?.fullFee?.nativeSum !== undefined) {
        const baseFee = result.explainedFee.fullFee.nativeSum;
        const baseRealFee = result.explainedFee.realFee?.nativeSum ?? baseFee;

        result.explainedFee = explainApiTransferFee({
          fee: baseFee + TON_GAS.stakeNominators,
          realFee: baseRealFee + TON_GAS.stakeNominators,
          tokenId: getNativeToken('ton').tokenId,
        });
      }
      break;
    }
    case 'liquid': {
      result = await checkTransactionDraft({
        accountId,
        toAddress: LIQUID_POOL,
        amount: amount + TON_GAS.stakeLiquid,
        payload: buildLiquidStakingDepositBody(),
      });
      if (result.explainedFee?.fullFee?.nativeSum !== undefined) {
        const baseFee = result.explainedFee.fullFee.nativeSum;
        const baseRealFee = result.explainedFee.realFee?.nativeSum ?? baseFee;

        result.explainedFee = explainApiTransferFee({
          fee: baseFee + TON_GAS.stakeLiquid,
          realFee: baseRealFee + TON_GAS.stakeLiquid,
          tokenId: getNativeToken('ton').tokenId,
        });
      }
      break;
    }
    case 'jetton': {
      const { tokenId, pool, period } = state;
      const { tokenAddress } = getTokenById(tokenId)!;

      result = await checkTransactionDraft({
        accountId,
        toAddress: pool,
        tokenAddress,
        amount,
        payload: StakingPool.stakePayload(period),
        forwardAmount: TON_GAS.stakeJettonsForward,
      });
      break;
    }
    case 'ethena': {
      result = await checkTransactionDraft({
        accountId,
        toAddress: ETHENA_STAKING_VAULT,
        tokenAddress: TON_USDE.tokenAddress,
        amount,
        forwardAmount: TON_GAS.stakeEthenaForward,
      });
      break;
    }
  }

  return result;
}

export async function checkUnstakeDraft(
  accountId: string,
  amount: bigint, // The amount that the user sees
  state: ApiStakingState,
) {
  if (isUnexpectedJettonStakingPool(state)) {
    return { error: ApiTransactionDraftError.InvalidToAddress };
  }

  const { network } = parseAccountId(accountId);
  const { address } = await fetchStoredWallet(accountId, 'ton');
  const commonData = await getStakingCommonCache('ton');

  let result: ApiCheckTransactionDraftResult;
  let tokenAmount: bigint | undefined;

  switch (state.type) {
    case 'nominators': {
      if (!getIsStakingUnstakeable(state)) {
        return { error: ApiTransactionDraftError.InsufficientBalance };
      }

      result = await checkTransactionDraft({
        accountId,
        toAddress: state.pool,
        amount: TON_GAS.unstakeNominators,
        payload: { type: 'comment', text: UNSTAKE_COMMENT },
      });
      break;
    }
    case 'liquid': {
      const unstakeableBalance = getUnstakeableBalance(state);

      if (amount > unstakeableBalance) {
        return { error: ApiTransactionDraftError.InsufficientBalance };
      } else if (amount === unstakeableBalance) {
        tokenAmount = state.tokenBalance;
      } else {
        tokenAmount = bigintDivideToNumber(amount, commonData.liquid.currentRate);
      }

      if (!tokenAmount) {
        return { error: ApiTransactionDraftError.InvalidAmount };
      }

      const params = await buildLiquidStakingWithdraw(network, address, tokenAmount);

      result = await checkTransactionDraft({
        accountId,
        toAddress: params.toAddress,
        amount: params.amount,
        payload: params.payload,
      });
      break;
    }
    case 'jetton': {
      tokenAmount = amount;

      result = await checkTransactionDraft({
        accountId,
        toAddress: await resolveJettonStakeWalletAddress(network, address, state),
        amount: TON_GAS.unstakeJettons,
        payload: buildJettonUnstakePayload(amount, true),
      });
      break;
    }
    case 'ethena': {
      const unstakeableBalance = getUnstakeableBalance(state);

      if (amount > unstakeableBalance) {
        return { error: ApiTransactionDraftError.InsufficientBalance };
      } else if (amount === unstakeableBalance) {
        tokenAmount = state.tokenBalance;
      } else {
        const rate = network === 'testnet' ? 1 : commonData.ethena.rate;
        tokenAmount = bigintDivideToNumber(amount, rate);
      }

      result = await checkTransactionDraft({
        accountId,
        toAddress: TON_TSUSDE.tokenAddress,
        amount: tokenAmount,
        tokenAddress: TON_TSUSDE.tokenAddress,
        forwardAmount: TON_GAS.unstakeEthenaForward,
      });
      break;
    }
  }

  return {
    ...result,
    type: state.type,
    tokenAmount,
  };
}

export async function submitStake(
  accountId: string,
  enclaveToken: string | undefined,
  amount: bigint,
  state: ApiStakingState,
) {
  if (isUnexpectedJettonStakingPool(state)) {
    return { error: ApiTransactionDraftError.InvalidToAddress };
  }

  let result: ApiSubmitGasfullTransferResult | { error: string };
  let toAddress: string;

  const { network } = parseAccountId(accountId);
  const { address } = await fetchStoredWallet(accountId, 'ton');

  switch (state.type) {
    case 'nominators': {
      toAddress = toBase64Address(state.pool, true, network);
      result = await submitGasfullTransfer({
        accountId,
        enclaveToken,
        toAddress,
        amount: amount + TON_GAS.stakeNominators,
        payload: { type: 'comment', text: STAKE_COMMENT },
      });
      break;
    }
    case 'liquid': {
      toAddress = LIQUID_POOL;
      result = await submitGasfullTransfer({
        accountId,
        enclaveToken,
        toAddress,
        amount: amount + TON_GAS.stakeLiquid,
        payload: buildLiquidStakingDepositBody(),
      });
      break;
    }
    case 'jetton': {
      const { tokenId, pool, period } = state;
      const { tokenAddress } = getTokenById(tokenId)!;
      toAddress = pool;

      result = await submitGasfullTransfer({
        accountId,
        enclaveToken,
        toAddress,
        tokenAddress,
        amount,
        payload: StakingPool.stakePayload(period),
        forwardAmount: TON_GAS.stakeJettonsForward,
      });
      break;
    }
    case 'ethena': {
      toAddress = ETHENA_STAKING_VAULT;
      result = await submitGasfullTransfer({
        accountId,
        enclaveToken,
        toAddress,
        tokenAddress: TON_USDE.tokenAddress,
        amount,
        forwardAmount: TON_GAS.stakeEthenaForward,
      });
      break;
    }
  }

  if ('error' in result) {
    return result;
  }

  updateAccountCache(accountId, address, { stakedAt: Date.now() });

  return {
    ...result,
    localActivityParams: {
      ...result.localActivityParams,
      toAddress,
    },
  };
}

export async function submitUnstake(
  accountId: string,
  enclaveToken: string | undefined,
  amount: bigint, // Token amount (not the amount that the user sees)
  state: ApiStakingState,
) {
  if (isUnexpectedJettonStakingPool(state)) {
    return { error: ApiTransactionDraftError.InvalidToAddress };
  }

  const { network } = parseAccountId(accountId);
  const { address } = await fetchStoredWallet(accountId, 'ton');

  let result: ApiSubmitGasfullTransferResult | { error: string };
  let toAddress: string;
  let tokenId: string = TONCOIN.tokenId;

  switch (state.type) {
    case 'nominators': {
      toAddress = toBase64Address(state.pool, true, network);
      result = await submitGasfullTransfer({
        accountId,
        enclaveToken,
        toAddress,
        amount: TON_GAS.unstakeNominators,
        payload: { type: 'comment', text: UNSTAKE_COMMENT },
      });
      break;
    }
    case 'liquid': {
      const mode = !state.instantAvailable
        ? ApiLiquidUnstakeMode.BestRate
        : ApiLiquidUnstakeMode.Default;

      const params = await buildLiquidStakingWithdraw(network, address, amount, mode);

      toAddress = params.toAddress;
      result = await submitGasfullTransfer({
        accountId,
        enclaveToken,
        toAddress,
        amount: params.amount,
        payload: params.payload,
      });
      break;
    }
    case 'jetton': {
      toAddress = await resolveJettonStakeWalletAddress(network, address, state);
      result = await submitGasfullTransfer({
        accountId,
        enclaveToken,
        toAddress,
        amount: TON_GAS.unstakeJettons,
        payload: buildJettonUnstakePayload(amount, true),
      });
      break;
    }
    case 'ethena': {
      toAddress = TON_TSUSDE.tokenAddress;
      tokenId = TON_TSUSDE.tokenId;
      result = await submitGasfullTransfer({
        accountId,
        enclaveToken,
        toAddress,
        amount,
        tokenAddress: TON_TSUSDE.tokenAddress,
        forwardAmount: TON_GAS.unstakeEthenaForward,
      });
    }
  }

  if ('error' in result) {
    return result;
  }

  return {
    ...result,
    localActivityParams: {
      ...result.localActivityParams,
      toAddress,
      tokenId,
    },
  };
}

export async function buildLiquidStakingWithdraw(
  network: ApiNetwork,
  address: string,
  amount: bigint,
  mode: ApiLiquidUnstakeMode = ApiLiquidUnstakeMode.Default,
): Promise<TonTransferParams> {
  const tokenWalletAddress = await resolveTokenWalletAddress(network, address, LIQUID_JETTON);

  const payload = buildLiquidStakingWithdrawBody({
    amount,
    responseAddress: address,
    fillOrKill: mode === ApiLiquidUnstakeMode.Instant,
    waitTillRoundEnd: mode === ApiLiquidUnstakeMode.BestRate,
  });

  return {
    amount: TON_GAS.unstakeLiquid,
    toAddress: tokenWalletAddress,
    payload,
  };
}

type StakingStateOptions = {
  accountId: string;
  backendState: ApiBackendStakingState;
  commonData: ApiStakingCommonData;
  address: string;
  loyaltyType?: ApiLoyaltyType;
  network: ApiNetwork;
  balances: ApiBalanceByTokenId;
  previousStates?: ApiStakingState[];
};

export async function getStakingStates(
  accountId: string,
  commonData: ApiStakingCommonData,
  backendState: ApiBackendStakingState,
  balances: ApiBalanceByTokenId,
  previousStates?: ApiStakingState[],
): Promise<ApiStakingState[]> {
  const { network } = parseAccountId(accountId);
  const { address } = await fetchStoredWallet(accountId, 'ton');

  const {
    loyaltyType,
    shouldUseNominators,
    type: backendType,
  } = backendState;

  const options: StakingStateOptions = {
    accountId,
    backendState,
    commonData,
    address,
    loyaltyType,
    network,
    balances,
    previousStates,
  };

  const promises: Promise<ApiStakingState>[] = [];

  for (const poolConfig of commonData.jettonPools) {
    if (!isKnownJettonStakingPool(poolConfig.pool, poolConfig.token)) {
      continue;
    }

    const tokenId = buildTokenId('ton', poolConfig.token);
    if (tokenId in balances) {
      promises.push(buildJettonState(options, poolConfig));
    }
  }

  if (shouldUseNominators || backendType === 'nominators') {
    promises.push(buildNominatorsState(options));
  }

  if (!commonData.ethena.isDisabled || DEBUG) {
    promises.push(buildEthenaState(options).catch((err) => {
      logDebugError('buildEthenaState', err);
      const previousState = previousStates?.find((state) => state.type === 'ethena');
      if (!previousState) {
        throw err;
      }
      return previousState;
    }));
  }

  return [buildLiquidState(options), ...await Promise.all(promises)];
}

function buildLiquidState({
  accountId,
  address,
  backendState,
  commonData,
  loyaltyType,
  balances,
}: StakingStateOptions): ApiStakingState {
  const { currentRate } = commonData.liquid;
  const tokenId = buildTokenId('ton', LIQUID_JETTON);
  const tokenBalance = balances[tokenId] ?? 0n;
  const unstakeRequestAmount = fromDecimal(backendState.liquid?.unstakeRequestAmount ?? 0);

  const accountCache = getAccountCache(accountId, address);
  const stakedAt = Math.max(accountCache.stakedAt ?? 0, backendState.stakedAt ?? 0);

  const isInstantUnstake = Date.now() - stakedAt > VALIDATION_PERIOD_MS && !getDevSettings().simulateLongUnstaking;
  const liquidAvailable = isInstantUnstake ? commonData.liquid.available : 0n;
  const { start, end } = getLiquidStakingTimeRange(commonData);

  let liquidApy = commonData.liquid.apy;
  if (loyaltyType && loyaltyType in commonData.liquid.loyaltyApy) {
    liquidApy = commonData.liquid.loyaltyApy[loyaltyType];
  }

  const balance = bigintMultiplyToNumber(tokenBalance, currentRate) + unstakeRequestAmount;

  return {
    type: 'liquid',
    id: 'liquid',
    tokenId: TONCOIN.tokenId,
    pool: LIQUID_POOL,
    balance,
    annualYield: liquidApy,
    yieldType: 'APY',
    tokenBalance,
    loyaltyBalance: backendState.loyaltyBalance ?? 0n,
    tvl: commonData.liquid.tvl,
    totalStakers: commonData.liquid.totalStakers,
    unstakeRequestAmount,
    instantAvailable: liquidAvailable,
    start,
    end,
  };
}

async function buildNominatorsState({
  network,
  address,
  backendState,
}: StakingStateOptions): Promise<ApiStakingState> {
  const { address: pool, apy, start, end } = backendState.nominatorsPool;

  const nominatorPool = getTonClient(network).open(new NominatorPool(Address.parse(pool)));
  const nominators = await nominatorPool.getListNominators();
  const addressObject = Address.parse(address);
  const nominator = nominators.find((n) => n.address.equals(addressObject));

  let balance = 0n;
  if (backendState.type === 'nominators') {
    // The backend state includes the loyalty bonus, so it takes priority.
    balance = backendState.balance;
  } else if (nominator) {
    // A rare state when a user has two types of staking or switches between them.
    balance = nominator.amount + nominator.pendingDepositAmount;
  }

  return {
    type: 'nominators',
    id: 'nominators',
    tokenId: TONCOIN.tokenId,
    balance,
    annualYield: apy,
    yieldType: 'APY',
    pool,
    start,
    end: end + UNSTAKE_TON_GRACE_PERIOD,
    unstakeRequestAmount: nominator?.withdrawRequested ? balance : 0n,
  };
}

async function buildJettonState(
  options: StakingStateOptions,
  pool: ApiStakingJettonPool,
): Promise<ApiJettonStakingState> {
  const { network } = options;

  // common
  const {
    pool: poolAddress,
    token: tokenAddress,
    poolConfig,
  } = pool;

  const { decimals, tokenId: tokenId } = getTokenByAddress(tokenAddress)!;

  // pool
  const { tvl, rewardJettons } = unpackDicts(poolConfig) as StakingPoolConfigUnpacked;
  const { rewardsDeposits } = Object.values(rewardJettons!)[0];
  const now = Math.floor(Date.now() / 1000);

  let dailyReward: bigint = 0n;
  for (const { startTime, endTime, distributionSpeed } of Object.values(rewardsDeposits)) {
    if (startTime < now && endTime > now) {
      dailyReward += distributionSpeed;
    }
  }

  const apr = calcJettonStakingApr({ tvl, dailyReward, decimals });

  // wallet
  const { address, balances } = options;
  const periodConfig = pool.periods[0];
  const stakedTokenId = buildTokenId('ton', periodConfig.token);

  const stakeWallet = await getJettonPoolStakeWallet(network, poolAddress, periodConfig.period, address);

  let unclaimedRewards = 0n;
  let balance = 0n;
  let poolWallets: string[] | undefined;

  if (stakedTokenId in balances) { // Avoiding the request when it's unnecessary
    const walletData = await stakeWallet.getStorageData().catch(() => undefined);

    if (walletData) {
      const poolWalletAddress = await resolveTokenWalletAddress(network, poolAddress, tokenAddress);
      const rewards = StakeWallet.getAvailableRewards(walletData, poolConfig);
      unclaimedRewards = (rewards && rewards[poolWalletAddress]) ?? 0n;
      balance = walletData.jettonBalance;
      poolWallets = Object.keys(rewards);
    }
  }

  const state: ApiJettonStakingState = {
    type: 'jetton',
    id: poolAddress,
    pool: poolAddress,
    tokenAddress,
    tokenId,
    annualYield: apr,
    yieldType: 'APR',
    balance,
    unclaimedRewards,
    poolWallets,
    stakeWalletAddress: toBase64Address(stakeWallet.address, true),
    tokenAmount: 0n,
    tvl,
    dailyReward,
    period: periodConfig.period,
  };

  return state;
}

/** Whether `pool` is an allowlisted jetton staking pool accepting `token`, with the addresses in any format */
export function isKnownJettonStakingPool(pool: string, token: string) {
  return Object.entries(JETTON_STAKING_POOLS).some(([knownPool, knownToken]) => (
    areAddressesSafelyEqual(pool, knownPool) && areAddressesSafelyEqual(token, knownToken)
  ));
}

/** Checks the pool and the jetton that a stake sends, which is resolved from the state's token tokenId */
function isUnexpectedJettonStakingPool(state: ApiStakingState) {
  if (state.type !== 'jetton') {
    return false;
  }

  const tokenAddress = getTokenById(state.tokenId)?.tokenAddress;
  return !tokenAddress || !isKnownJettonStakingPool(state.pool, tokenAddress);
}

function areAddressesSafelyEqual(address1: string, address2: string) {
  try {
    return areAddressesEqual(address1, address2);
  } catch {
    return false;
  }
}

/** The user's stake wallet, resolved by the pool contract rather than taken from the state */
async function resolveJettonStakeWalletAddress(network: ApiNetwork, address: string, state: ApiJettonStakingState) {
  const stakeWallet = await getJettonPoolStakeWallet(network, state.pool, state.period, address);
  return toBase64Address(stakeWallet.address, true);
}

async function buildEthenaState(options: StakingStateOptions): Promise<ApiEthenaStakingState> {
  const {
    accountId, network, balances, address: walletAddress,
    commonData, commonData: { ethena: { apy, apyVerified } },
    backendState: { ethena: { isVerified, isBoostAvailable } },
    previousStates,
  } = options;
  const verifiedApy = apyVerified ?? apy;

  const rate = network === 'testnet' ? 1 : commonData.ethena.rate;

  const tokenBalance = balances[TON_TSUSDE.tokenId] ?? 0n;
  const previousState = previousStates?.find((state) => state.type === 'ethena');
  const accountCache = getAccountCache(accountId, walletAddress);
  const previousTokenBalance = accountCache.ethenaTokenBalance ?? previousState?.tokenBalance ?? 0n;
  const now = Date.now();
  let { ethenaDepletedAt } = accountCache;
  if (tokenBalance > 0n) {
    ethenaDepletedAt = undefined;
  } else if (previousTokenBalance > 0n) {
    ethenaDepletedAt = now;
  }
  updateAccountCache(accountId, walletAddress, { ethenaTokenBalance: tokenBalance, ethenaDepletedAt });

  const tsUsdeWalletAddress = await resolveTokenWalletAddress(network, walletAddress, TON_TSUSDE.tokenAddress);
  let lockedUsdeBalance = 0n;
  let unlockTime: number | undefined;

  if (!previousState || tokenBalance > 0n || previousState.unstakeRequestAmount > 0n
    || (previousState.unlockTime ?? 0) > now
    || (ethenaDepletedAt !== undefined && now - ethenaDepletedAt < ETHENA_LOCK_READ_WINDOW)) {
    const tonClient = getTonClient(network);
    const tsUsdeWallet = tonClient.open(TsUSDeWallet.createFromAddress(Address.parse(tsUsdeWalletAddress)));
    ({ lockedUsdeBalance, unlockTime } = await tsUsdeWallet.getTimeLockData());
  }

  const balance = bigintMultiplyToNumber(tokenBalance, rate);
  const unlockTimeMs = unlockTime ? unlockTime * 1000 : undefined;

  const state: ApiEthenaStakingState = {
    id: 'ethena',
    type: 'ethena',
    tokenId: TON_USDE.tokenId,
    yieldType: 'APY',
    annualYield: isVerified && isBoostAvailable ? verifiedApy : apy,
    annualYieldStandard: apy,
    annualYieldVerified: isBoostAvailable ? verifiedApy : undefined,
    balance,
    pool: ETHENA_STAKING_VAULT,
    tokenBalance,
    unstakeRequestAmount: lockedUsdeBalance,
    unlockTime: lockedUsdeBalance > 0n || (unlockTimeMs ?? 0) > Date.now() ? unlockTimeMs : undefined,
    isBoostAvailable,
    tsUsdeWalletAddress,
  };

  // If the user never passed verification and has no active USDe staking, we should optimistically show the high APY.
  if (isBoostAvailable && isVerified === undefined && !getIsActiveStakingState(state)) {
    state.annualYield = verifiedApy;
  }

  return state;
}

function getLiquidStakingTimeRange(commonData: ApiStakingCommonData) {
  const { prevRound, round: currentRound } = commonData;
  const now = Date.now();
  const gracePeriod = UNSTAKE_TON_GRACE_PERIOD;

  const round = (
    // Show date of next unlock plus few minutes
    // (except when grace period is active and payout has already occurred — i.e. collection has disappeared).
    (now > prevRound.unlock && now < prevRound.unlock + gracePeriod && !commonData.liquid.collection)
    || now >= prevRound.unlock + gracePeriod
  ) ? currentRound : prevRound;

  return {
    start: round.start,
    end: round.unlock + gracePeriod,
  };
}

/**
 * The staking states the backend transport sends, checked and completed as the legacy flow built them on the device:
 * - A nominators pool the app does not know means a malicious backend (`fetchBackendStakingState`), so the whole update
 *   is refused and the previous staking stays.
 * - A jetton pool the app does not know is left out (`getStakingStates`).
 * - The backend learns of a stake only once its records catch up, so the time of the last stake this device made holds
 *   back the instant unstake as well (`buildLiquidState`).
 */
export function adaptTransportStakingStates(
  accountId: string,
  address: string,
  states: ApiStakingState[],
): ApiStakingState[] | undefined {
  if (states.some((state) => state.type === 'nominators' && !isKnownStakingPool(state.pool))) {
    return undefined;
  }

  const { stakedAt = 0 } = getAccountCache(accountId, address);
  const isInstantUnstake = Date.now() - stakedAt > VALIDATION_PERIOD_MS && !getDevSettings().simulateLongUnstaking;

  return states
    .filter((state) => state.type !== 'jetton' || isKnownJettonStakingPool(state.pool, state.tokenAddress))
    .map((state) => (state.type === 'liquid' && !isInstantUnstake ? { ...state, instantAvailable: 0n } : state));
}

export async function getBackendStakingState(accountId: string): Promise<ApiBackendStakingState> {
  const account = await fetchStoredChainAccount(accountId, 'ton');
  return fetchBackendStakingState(account.byChain.ton.address, account.type === 'view');
}

export async function fetchBackendStakingState(address: string, isViewOnly: boolean): Promise<ApiBackendStakingState> {
  const stakingState = await callBackendGet(`/staking/state/${address}`, {
    isViewMode: isViewOnly ? 1 : undefined,
  });

  stakingState.balance = fromDecimal(stakingState.balance);
  stakingState.totalProfit = fromDecimal(stakingState.totalProfit);
  stakingState.loyaltyBalance = fromDecimal(stakingState.loyaltyBalance ?? '0');

  if (!isKnownStakingPool(stakingState.nominatorsPool.address)) {
    throw Error('Unexpected pool address, likely a malicious activity');
  }

  return stakingState as ApiBackendStakingState;
}

export async function submitTokenStakingClaim(
  accountId: string,
  enclaveToken: string | undefined,
  state: ApiJettonStakingState,
) {
  if (isUnexpectedJettonStakingPool(state)) {
    return { error: ApiTransactionDraftError.InvalidToAddress };
  }

  const { network } = parseAccountId(accountId);
  const { address } = await fetchStoredWallet(accountId, 'ton');
  const toAddress = await resolveJettonStakeWalletAddress(network, address, state);
  const amount = TON_GAS.claimJettons;
  const result = await submitGasfullTransfer({
    accountId,
    enclaveToken,
    toAddress,
    amount,
    payload: buildJettonClaimPayload(state.poolWallets!),
  });

  if ('error' in result) {
    return result;
  }

  return {
    ...result,
    localActivityParams: {
      ...result.localActivityParams,
      toAddress,
      amount,
      tokenId: TONCOIN.tokenId,
    },
  };
}

export async function submitUnstakeEthenaLocked(
  accountId: string,
  enclaveToken: string | undefined,
  state: ApiEthenaStakingState,
) {
  const { network } = parseAccountId(accountId);
  const { address } = await fetchStoredWallet(accountId, 'ton');
  // Derived rather than taken from the state, which the backend transport builds
  const tsUsdeWalletAddress = await resolveTokenWalletAddress(network, address, TON_TSUSDE.tokenAddress);

  const result = await submitGasfullTransfer({
    accountId,
    enclaveToken,
    toAddress: tsUsdeWalletAddress,
    amount: TON_GAS.unstakeEthenaLocked,
    payload: TsUSDeWallet.transferTimelockedMessage({
      jettonAmount: state.unstakeRequestAmount,
      to: Address.parse(TON_TSUSDE.tokenAddress),
      responseAddress: Address.parse(address),
      forwardTonAmount: TON_GAS.unstakeEthenaLockedForward,
    }),
  });

  if ('error' in result) {
    return result;
  }

  return {
    ...result,
    localActivityParams: {
      ...result.localActivityParams,
      type: 'unstake' as const,
      amount: state.unstakeRequestAmount,
      isIncoming: true,
      tokenId: TON_USDE.tokenId,
      fromAddress: ETHENA_STAKING_VAULT,
      toAddress: address,
    },
  };
}

export async function getStakingCommonData(): Promise<ApiStakingCommonData> {
  if (isBackendTransportEnabled()) {
    const data = await getBackendTransportSdk('mainnet').ton.getCommonData();
    return {
      ...data,
      jettonPools: data.jettonPools.filter(({ pool, token }) => isKnownJettonStakingPool(pool, token)),
    };
  }

  const tonClient = getTonClient('mainnet');
  const response = await callBackendGet<ApiStakingCommonResponse>('/staking/common');
  const knownJettonPools = response.jettonPools.filter(({ pool, token }) => isKnownJettonStakingPool(pool, token));

  const data: ApiStakingCommonData = {
    ...response,
    liquid: {
      ...response.liquid,
      available: fromDecimal(response.liquid.available),
      tvl: fromDecimal(response.liquid.tvl),
    },
    jettonPools: await Promise.all(knownJettonPools.map(async (pool) => {
      const poolContract = tonClient.open(StakingPool.createFromAddress(Address.parse(pool.pool)));
      const poolConfig = await poolContract.getStorageData();
      return {
        ...pool,
        poolConfig,
      };
    })),
  };
  data.round.start *= 1000;
  data.round.end *= 1000;
  data.round.unlock *= 1000;
  data.prevRound.start *= 1000;
  data.prevRound.end *= 1000;
  data.prevRound.unlock *= 1000;

  return data;
}
