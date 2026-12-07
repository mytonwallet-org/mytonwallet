import { Address, Cell, Dictionary } from '@ton/core';

import type { ApiNetwork } from '../../types';

import { raceWithAbortSignal, throwIfAborted } from '../../../util/abortSignal';
import { logDebugError } from '../../../util/logs';
import withCacheAsync from '../../../util/withCacheAsync';
import { getTonClient } from './util/tonCore';
import { getContractInfo } from './wallet';

// Mainnet block 104490013, calculator eaea62c24c5fe25d7517f0921e981b96a252f14c
// https://github.com/i582/jetton-and-nft-fee-calculator
// Keys are measured raw code hashes, not jetton master hashes
// Budgets cover all measured states plus 0.0002 TON for bounded serialization differences
const JETTON_TRANSFER_AMOUNTS: Record<string, bigint> = {
  b8b2fb226e29921f3c1b8860075d38e53b0bec2981676f2bd199569fef25f203: 30_500_000n, // v100
  '4adf48135cb575adbaed476799c87ff2904269b1f949ada4d0479e9104b6f217': 30_500_000n, // v101
  '42945230abfb0f98b197445c3880faf26a164455fe8f93b6425786b3e2889c8b': 30_500_000n, // v102
  cd2705487b1848dd5731a4b6533606c407a33ad82925216908ad2c87c543294a: 30_500_000n, // v103
  d1b97ebd0e1b1b038dbe8af9c87e77ca1773eb699131dc12c7979cced9dd00fc: 30_600_000n, // v105
  a760d629d5343e76d045017d9dc216fc8a307a8377815feb2b0a5c490e733486: 40_600_000n, // v107
  ddac4389ae1e0949d3562c6a534fc1500e22f2277906d570d69b7fc9ac9977a9: 30_500_000n, // m101
  '6bcf6e383a4cce2b8b3cc8ea5b6a092e3550a260ac6e2a0e348b6ddbd398672b': 30_500_000n, // m102
  '73d255a3c1d9f81566dcdc598ee4d5aa137c2c5d800f30f76df1457846c85d00': 30_500_000n, // m103
  beb0683ebeb8927fe9fc8ec0a18bc7dd17899689825a121eab46c5a3a860d0ce: 30_600_000n, // m105
  '8f452d7a4dfd74066b682365177259ed05734435be76b5fd4bd5d8af2b7c3d68': 1_800_000n, // StablecoinWallet
  ba2918c8947e9b25af9ac1b883357754173e5812f807a3d6e642a14709595395: 3_100_000n, // JettonNotcoinWallet
  '346250c205f56acfb6afa6fe7b76550805d256c6d8e47dd4f94ff672b47d19d3': 3_000_000n, // Jetton2Wallet
  '7bfa53bce90ce26cd368ec2989eba2bd15d286104742f0e04659f485a03012ba': 2_600_000n, // JettonWallet
};

// A library-reference cell hash identifies exactly one measured raw code hash
const JETTON_LIBRARY_HASHES: Record<string, string> = {
  '89468f02c78e570802e39979c8516fc38df07ea76a48357e0536f2ba7b3ee37b':
    '8f452d7a4dfd74066b682365177259ed05734435be76b5fd4bd5d8af2b7c3d68',
  '8d28ea421b77e805fea52acf335296499f03aec8e9fd21ddb5f2564aa65c48de':
    'ba2918c8947e9b25af9ac1b883357754173e5812f807a3d6e642a14709595395',
  '7602922348e199739f56d7a063c37e30f1cf1450ab86efb06ed048c0ca74e8a1':
    '346250c205f56acfb6afa6fe7b76550805d256c6d8e47dd4f94ff672b47d19d3',
};

const NFT_CODE_HASHES = new Set([
  'ba4d975d2b66231c1f0a0ccca6e8ff8f7ba0610c4b7639584b8e98303dc3128c',
  'e9d46f1ad4f3d05866b9800a3dc2202e4730bed1d344a54999b5e20f7f5226cc',
  '02e3a2370ea36b24eabff810cd84ef63dc180443d0b51adb9d3be4c0ea8f7319',
  '585913bfeb388db1997d2befb1806f2c79f1821337e1b0e8fb182bdec40e28c2',
]);

// Includes the full 0.05 TON reserve even when the NFT has no remaining balance
const KNOWN_NFT_TRANSFER_AMOUNT = 50_600_000n;
const MEASURED_CONFIG_HASHES: Record<number, string> = {
  18: '0721d497c31b355ceb1ce1885d51a7d1b1f84a30a40400ebc6c792d76b23d5d8',
  21: 'aaec03367c3035ee7af9fbb39460de98098b29c1006239ea2f8b27757fafc173',
  25: '260f1bacb2955389bda680175cb5d0c9dfdebe6f3b611812416140fbdd5a8b61',
  45: '7af14f53473d5d766ddd8a943935a17e5827969adb9ba004cc04085ef30b0b6b',
};

// Share concurrent batch requests without retaining a stale network configuration
const checkMeasuredConfig = withCacheAsync(async () => {
  const { config } = await getTonClient('mainnet').callRpc('getConfigAll', {});
  const params = Dictionary.loadDirect(
    Dictionary.Keys.Int(32), Dictionary.Values.Cell(), Cell.fromBase64(config.bytes),
  );
  return Object.entries(MEASURED_CONFIG_HASHES).every(([id, hash]) => {
    return params.get(Number(id))?.hash().toString('hex') === hash;
  });
}, () => false);

/** Only ordinary transfers with bounded payloads may use the measured budgets */
export async function getKnownTransferAmount(
  network: ApiNetwork,
  address: string,
  kind: 'jetton' | 'nft',
  fallback: bigint,
  signal?: AbortSignal,
): Promise<bigint> {
  if (network !== 'mainnet' || Address.parse(address).workChain !== 0) return fallback;

  try {
    const { isInitialized, codeHash } = await getContractInfo(network, address, signal);
    if (!isInitialized || !codeHash) return fallback;

    // Full-code deployment has different forwarding costs and no library precompile discount
    if (kind === 'jetton' && Object.values(JETTON_LIBRARY_HASHES).includes(codeHash)) return fallback;
    const rawCodeHash = JETTON_LIBRARY_HASHES[codeHash] ?? codeHash;
    const amount = kind === 'jetton'
      ? JETTON_TRANSFER_AMOUNTS[rawCodeHash]
      : NFT_CODE_HASHES.has(codeHash) ? KNOWN_NFT_TRANSFER_AMOUNT : undefined;
    if (amount === undefined || amount >= fallback) return fallback;
    if (!await raceWithAbortSignal(checkMeasuredConfig, signal)) return fallback;

    return amount;
  } catch (err) {
    throwIfAborted(signal);
    logDebugError('Failed to resolve measured transfer budget', err);
    return fallback;
  }
}
