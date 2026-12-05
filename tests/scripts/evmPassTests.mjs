import { Interface, Transaction, Wallet } from 'ethers';
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';

import { startBroadcastGuard } from './broadcastGuard.mjs';
import { buildEvmChainKey, getPassEvmPolicy, readEvmAddress, readEvmSpend } from './evmPass.mjs';

const WALLET = Wallet.createRandom();
const STRANGER = Wallet.createRandom();
const FUNDED = '0xf3c6C6948750b4d723d97aD284E4BC631A6B17A5';
const TOKEN = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const BASE_CHAIN_ID = 8453n;
const GAS_LIMIT = 21_000n;
const TOKEN_GAS_LIMIT = 65_000n;
const MAX_FEE_PER_GAS = 2_000_000_000n;
const GAS_PRICE = 1_000_000_000n;
const ERC20 = new Interface([
  'function transfer(address to, uint256 amount)',
  'function approve(address spender, uint256 amount)',
]);

describe('readEvmSpend', () => {
  it('reads an EIP-1559 transfer of one wei to the wallet itself', async () => {
    const raw = await WALLET.signTransaction(dynamicFee({ to: WALLET.address, value: 1n }));
    assert.deepEqual(readEvmSpend(raw, WALLET.address.toLowerCase()), {
      chainId: BASE_CHAIN_ID,
      to: WALLET.address,
      wei: 1n,
      isTokenTransfer: false,
      tokenUnits: 0n,
      feeWei: GAS_LIMIT * MAX_FEE_PER_GAS,
    });
  });

  it('reads a legacy transfer to another address', async () => {
    const raw = await WALLET.signTransaction({
      type: 0, chainId: BASE_CHAIN_ID, nonce: 0, gasLimit: GAS_LIMIT, gasPrice: GAS_PRICE, to: FUNDED, value: 2n,
    });
    assert.deepEqual(readEvmSpend(raw, WALLET.address), {
      chainId: BASE_CHAIN_ID,
      to: FUNDED,
      wei: 2n,
      isTokenTransfer: false,
      tokenUnits: 0n,
      feeWei: GAS_LIMIT * GAS_PRICE,
    });
  });

  it('reads an access-list transfer with an empty list by its gas price', async () => {
    const raw = await WALLET.signTransaction(accessListTransfer([]));
    assert.equal(readEvmSpend(raw, WALLET.address).feeWei, GAS_LIMIT * GAS_PRICE);
  });

  it('refuses a non-empty access list', async () => {
    const accessList = [{ address: TOKEN, storageKeys: [] }];
    const typeOne = await WALLET.signTransaction(accessListTransfer(accessList));
    const typeTwo = await WALLET.signTransaction(dynamicFee({ to: WALLET.address, value: 1n, accessList }));
    assert.equal(readEvmSpend(typeOne, WALLET.address), undefined);
    assert.equal(readEvmSpend(typeTwo, WALLET.address), undefined);
  });

  it('reads an ERC-20 transfer by its amount', async () => {
    const raw = await WALLET.signTransaction(dynamicFee({
      to: TOKEN, gasLimit: TOKEN_GAS_LIMIT, data: ERC20.encodeFunctionData('transfer', [WALLET.address, 7n]),
    }));
    assert.deepEqual(readEvmSpend(raw, WALLET.address), {
      chainId: BASE_CHAIN_ID,
      to: TOKEN,
      wei: 0n,
      isTokenTransfer: true,
      tokenUnits: 7n,
      feeWei: TOKEN_GAS_LIMIT * MAX_FEE_PER_GAS,
    });
  });

  it('refuses a transaction another key signed', async () => {
    const raw = await STRANGER.signTransaction(dynamicFee({ to: WALLET.address, value: 1n }));
    assert.equal(readEvmSpend(raw, WALLET.address), undefined);
  });

  it('refuses an ERC-20 transfer that also sends value', async () => {
    const raw = await WALLET.signTransaction(dynamicFee({
      to: TOKEN, value: 1n, gasLimit: TOKEN_GAS_LIMIT, data: ERC20.encodeFunctionData('transfer', [FUNDED, 7n]),
    }));
    assert.equal(readEvmSpend(raw, WALLET.address), undefined);
  });

  it('refuses a call with another selector', async () => {
    const raw = await WALLET.signTransaction(dynamicFee({
      to: TOKEN, gasLimit: TOKEN_GAS_LIMIT, data: ERC20.encodeFunctionData('approve', [FUNDED, 7n]),
    }));
    assert.equal(readEvmSpend(raw, WALLET.address), undefined);
  });

  it('refuses transfer calldata with extra bytes or a dirty recipient word', async () => {
    const data = ERC20.encodeFunctionData('transfer', [FUNDED, 7n]);
    const padded = await WALLET.signTransaction(dynamicFee({
      to: TOKEN, gasLimit: TOKEN_GAS_LIMIT, data: `${data}00`,
    }));
    const dirty = await WALLET.signTransaction(dynamicFee({
      to: TOKEN, gasLimit: TOKEN_GAS_LIMIT, data: `${data.slice(0, 10)}ff${data.slice(12)}`,
    }));
    assert.equal(readEvmSpend(padded, WALLET.address), undefined);
    assert.equal(readEvmSpend(dirty, WALLET.address), undefined);
  });

  it('refuses a value transfer with data', async () => {
    const raw = await WALLET.signTransaction(dynamicFee({ to: WALLET.address, value: 1n, data: '0x01' }));
    assert.equal(readEvmSpend(raw, WALLET.address), undefined);
  });

  it('refuses a contract creation', async () => {
    const raw = await WALLET.signTransaction(dynamicFee({ to: null, gasLimit: TOKEN_GAS_LIMIT, data: '0x6000' }));
    assert.equal(readEvmSpend(raw, WALLET.address), undefined);
  });

  it('refuses an EIP-7702 transaction', async () => {
    const authorization = WALLET.authorizeSync({ address: TOKEN, nonce: 1, chainId: BASE_CHAIN_ID });
    const raw = await WALLET.signTransaction(dynamicFee({
      type: 4, to: WALLET.address, value: 1n, authorizationList: [authorization],
    }));
    assert.equal(readEvmSpend(raw, WALLET.address), undefined);
  });

  it('refuses a blob transaction', async () => {
    const raw = await WALLET.signTransaction(dynamicFee({
      type: 3, to: WALLET.address, value: 1n, maxFeePerBlobGas: 1n, blobVersionedHashes: [`0x01${'00'.repeat(31)}`],
    }));
    assert.equal(readEvmSpend(raw, WALLET.address), undefined);
  });

  it('refuses a legacy transaction without a chain id', async () => {
    const raw = await WALLET.signTransaction({
      type: 0, nonce: 0, gasLimit: GAS_LIMIT, gasPrice: GAS_PRICE, to: WALLET.address, value: 1n,
    });
    assert.equal(readEvmSpend(raw, WALLET.address), undefined);
  });

  it('refuses bytes that do not read as a signed transaction', async () => {
    const unsigned = dynamicFee({ to: WALLET.address, value: 1n });
    assert.equal(readEvmSpend(Transaction.from(unsigned).unsignedSerialized, WALLET.address), undefined);
    assert.equal(readEvmSpend('0x02deadbeef', WALLET.address), undefined);
    assert.equal(readEvmSpend('not hex', WALLET.address), undefined);
    assert.equal(readEvmSpend('0x', WALLET.address), undefined);
  });
});

describe('getPassEvmPolicy', () => {
  it('passes nothing without a wallet or the flag', () => {
    assert.equal(getPassEvmPolicy({}), undefined);
  });

  it('reads the limits with the wallet in any letter case', () => {
    assert.deepEqual(getPassEvmPolicy({
      BROADCAST_GUARD_PASS_EVM_FROM: FUNDED.toLowerCase(),
      BROADCAST_GUARD_PASS_EVM_MAX_COUNT: '6',
      BROADCAST_GUARD_PASS_EVM_MAX_WEI: '1',
      BROADCAST_GUARD_PASS_EVM_MAX_FEE_WEI: '100000000000000',
      BROADCAST_GUARD_PASS_EVM_CHAIN_IDS: '8453, 42161,10,137,143,43114',
      BROADCAST_GUARD_PASS_EVM_TOKENS: ` 8453:${TOKEN.toLowerCase()} ,10:${TOKEN}`,
      BROADCAST_GUARD_PASS_EVM_RECIPIENTS: `8453:${FUNDED.toLowerCase()}`,
      BROADCAST_GUARD_PASS_EVM_DRY: '1',
    }), {
      from: FUNDED,
      maxWei: 1n,
      maxTokenUnits: 0n,
      maxFeeWei: 100_000_000_000_000n,
      chainIds: new Set([8453n, 42161n, 10n, 137n, 143n, 43114n]),
      tokens: new Set([`8453:${TOKEN}`, `10:${TOKEN}`]),
      recipients: new Set([`8453:${FUNDED}`]),
      maxCount: 6,
      isDry: true,
    });
  });

  it('waits for the wallet with the flag', () => {
    const policy = getPassEvmPolicy({
      BROADCAST_GUARD_PASS_EVM: '1',
      BROADCAST_GUARD_PASS_EVM_MAX_COUNT: '1',
      BROADCAST_GUARD_PASS_EVM_MAX_WEI: '1',
      BROADCAST_GUARD_PASS_EVM_MAX_TOKEN_UNITS: '5',
      BROADCAST_GUARD_PASS_EVM_CHAIN_IDS: '8453',
    });
    assert.equal(policy.from, undefined);
    assert.equal(policy.maxTokenUnits, 5n);
    assert.deepEqual(policy.tokens, new Set());
    assert.deepEqual(policy.recipients, new Set());
    assert.equal(policy.isDry, false);
  });

  it('is dry with the TON dry flag', () => {
    const policy = getPassEvmPolicy({
      BROADCAST_GUARD_PASS_EVM: '1',
      BROADCAST_GUARD_PASS_EVM_MAX_COUNT: '1',
      BROADCAST_GUARD_PASS_EVM_MAX_WEI: '1',
      BROADCAST_GUARD_PASS_EVM_CHAIN_IDS: '8453',
      BROADCAST_GUARD_PASS_TON_DRY: '1',
    });
    assert.equal(policy.isDry, true);
  });

  it('needs a count, a wei limit and chain ids', () => {
    const base = { BROADCAST_GUARD_PASS_EVM: '1' };
    assert.throws(() => getPassEvmPolicy(base), /MAX_COUNT/);
    const counted = { ...base, BROADCAST_GUARD_PASS_EVM_MAX_COUNT: '1' };
    assert.throws(() => getPassEvmPolicy(counted), /MAX_WEI/);
    const capped = { ...counted, BROADCAST_GUARD_PASS_EVM_MAX_WEI: '1' };
    assert.throws(() => getPassEvmPolicy(capped), /CHAIN_IDS/);
    assert.throws(() => getPassEvmPolicy({ ...capped, BROADCAST_GUARD_PASS_EVM_CHAIN_IDS: '8453,0' }), /CHAIN_IDS/);
    const complete = { ...capped, BROADCAST_GUARD_PASS_EVM_CHAIN_IDS: '8453' };
    assert.throws(
      () => getPassEvmPolicy({ ...complete, BROADCAST_GUARD_PASS_EVM_FROM: '0x1234' }),
      /Not an EVM address/,
    );
    assert.throws(
      () => getPassEvmPolicy({ ...complete, BROADCAST_GUARD_PASS_EVM_TOKENS: '8453:usdc' }),
      /Not an EVM address/,
    );
    for (const name of ['BROADCAST_GUARD_PASS_EVM_TOKENS', 'BROADCAST_GUARD_PASS_EVM_RECIPIENTS']) {
      for (const entry of [TOKEN, `0:${TOKEN}`, `8453:${TOKEN}:1`, '8453:']) {
        assert.throws(
          () => getPassEvmPolicy({ ...complete, [name]: entry }),
          new RegExp(`${name} entries must read <chain id>:<address>`),
          entry,
        );
      }
    }
    assert.throws(
      () => getPassEvmPolicy({ ...complete, BROADCAST_GUARD_PASS_EVM_RECIPIENTS: '8453:0x1234' }),
      /Not an EVM address/,
    );
  });

  it('reads an address in any letter case', () => {
    assert.equal(readEvmAddress(FUNDED.toUpperCase().replace('0X', '0x')), FUNDED);
    assert.throws(() => readEvmAddress('wallet'), /Not an EVM address/);
  });
});

describe('broadcastGuard EVM pass', () => {
  const OTHER_CHAIN_ID = 1n;
  const OTHER_TOKEN = '0xdAC17F958D2ee523a2206206994597C13D831ec7';
  const OPTIMISM_CHAIN_ID = 10n;
  const PASS_LIMITS = {
    maxWei: 1n,
    maxTokenUnits: 10n,
    maxFeeWei: TOKEN_GAS_LIMIT * MAX_FEE_PER_GAS,
    chainIds: new Set([BASE_CHAIN_ID, OPTIMISM_CHAIN_ID]),
    tokens: new Set([buildEvmChainKey(BASE_CHAIN_ID, TOKEN)]),
    recipients: new Set([buildEvmChainKey(BASE_CHAIN_ID, FUNDED)]),
    maxCount: 2,
    isDry: false,
  };
  let upstream;
  let upstreamCalls;
  let guard;

  before(async () => {
    upstream = await new Promise((resolve) => {
      const server = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', () => {
          const rpc = JSON.parse(Buffer.concat(chunks).toString());
          const replies = [].concat(rpc).map((call) => {
            upstreamCalls.push(call);
            const result = call.method === 'eth_sendRawTransaction' ? 'from-upstream' : 'read';
            return { jsonrpc: '2.0', id: call.id, result };
          });
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(Array.isArray(rpc) ? replies : replies[0]));
        });
      });
      server.listen(0, '127.0.0.1', () => resolve(server));
    });
  });

  beforeEach(async () => {
    upstreamCalls = [];
    await useGuard({ ...PASS_LIMITS, from: WALLET.address });
  });

  after(async () => {
    await guard.close();
    await new Promise((resolve) => upstream.close(resolve));
  });

  async function useGuard(passEvm) {
    await guard?.close();
    guard = await startBroadcastGuard({
      upstreams: [{ env: ['evm'], port: 0, target: `http://127.0.0.1:${upstream.address().port}`, chain: 'evm' }],
      controlPort: 0,
      passEvm,
    });
  }

  it('passes one wei to the chain with only the checked transaction', async () => {
    const raw = await WALLET.signTransaction(dynamicFee({ to: WALLET.address, value: 1n }));
    const answer = await sendRawTransaction(guard, raw);

    assert.equal(answer.result, 'from-upstream');
    assert.deepEqual(upstreamCalls.map((call) => [call.method, call.params]), [['eth_sendRawTransaction', [raw]]]);
    assert.equal(guard.broadcasts[0].details.isPassed, true);
  });

  it('passes value to a listed recipient and refuses an unlisted one or another chain\'s listing', async () => {
    const listed = await WALLET.signTransaction(dynamicFee({ to: FUNDED, value: 1n, nonce: 0 }));
    const unlisted = await WALLET.signTransaction(dynamicFee({ to: STRANGER.address, value: 1n, nonce: 1 }));
    const otherChain = await WALLET.signTransaction(dynamicFee({
      to: FUNDED, value: 1n, nonce: 1, chainId: OPTIMISM_CHAIN_ID,
    }));
    const answers = [];
    for (const raw of [listed, unlisted, otherChain]) {
      answers.push(await sendRawTransaction(guard, raw));
    }

    assert.equal(answers[0].result, 'from-upstream');
    assert.ok(answers[1].error);
    assert.ok(answers[2].error);
    assert.equal(upstreamCalls.length, 1);
  });

  it('passes value to the wallet itself without a recipient list', async () => {
    await useGuard({ ...PASS_LIMITS, recipients: new Set(), from: WALLET.address.toLowerCase() });
    const raw = await WALLET.signTransaction(dynamicFee({ to: WALLET.address, value: 1n }));

    assert.equal((await sendRawTransaction(guard, raw)).result, 'from-upstream');
  });

  it('refuses more than the wei limit', async () => {
    const raw = await WALLET.signTransaction(dynamicFee({ to: WALLET.address, value: 2n }));
    const answer = await sendRawTransaction(guard, raw);

    assert.ok(answer.error);
    assert.equal(upstreamCalls.length, 0);
    assert.equal(guard.broadcasts[0].details.isBlocked, true);
  });

  it('refuses a chain outside the list', async () => {
    const raw = await WALLET.signTransaction(dynamicFee({ to: WALLET.address, value: 1n, chainId: OTHER_CHAIN_ID }));
    const answer = await sendRawTransaction(guard, raw);

    assert.ok(answer.error);
    assert.equal(upstreamCalls.length, 0);
  });

  it('refuses the wallet\'s transfers past the count and passes a resend in its slot', async () => {
    const first = await WALLET.signTransaction(dynamicFee({ to: WALLET.address, value: 1n, nonce: 0 }));
    const second = await WALLET.signTransaction(dynamicFee({ to: WALLET.address, value: 1n, nonce: 1 }));
    const third = await WALLET.signTransaction(dynamicFee({ to: WALLET.address, value: 1n, nonce: 2 }));
    const answers = [];
    for (const raw of [first, second, first.toUpperCase().replace('0X', '0x'), third]) {
      answers.push(await sendRawTransaction(guard, raw));
    }

    assert.deepEqual(answers.slice(0, 3).map((answer) => answer.result), Array(3).fill('from-upstream'));
    assert.ok(answers[3].error);
    assert.equal(upstreamCalls.length, 3);
  });

  it('refuses a fee over the fee limit', async () => {
    const raw = await WALLET.signTransaction(dynamicFee({
      to: WALLET.address, value: 1n, gasLimit: TOKEN_GAS_LIMIT + 1n,
    }));
    const answer = await sendRawTransaction(guard, raw);

    assert.ok(answer.error);
    assert.equal(upstreamCalls.length, 0);
  });

  it('passes a token transfer within the token limit and refuses one over it', async () => {
    const within = await WALLET.signTransaction(dynamicFee({
      to: TOKEN, gasLimit: TOKEN_GAS_LIMIT, nonce: 0, data: ERC20.encodeFunctionData('transfer', [FUNDED, 10n]),
    }));
    const over = await WALLET.signTransaction(dynamicFee({
      to: TOKEN, gasLimit: TOKEN_GAS_LIMIT, nonce: 1, data: ERC20.encodeFunctionData('transfer', [FUNDED, 11n]),
    }));

    assert.equal((await sendRawTransaction(guard, within)).result, 'from-upstream');
    assert.ok((await sendRawTransaction(guard, over)).error);
    assert.equal(upstreamCalls.length, 1);
  });

  it('refuses a token transfer on a contract outside the list', async () => {
    const raw = await WALLET.signTransaction(dynamicFee({
      to: OTHER_TOKEN, gasLimit: TOKEN_GAS_LIMIT, data: ERC20.encodeFunctionData('transfer', [FUNDED, 1n]),
    }));
    const answer = await sendRawTransaction(guard, raw);

    assert.ok(answer.error);
    assert.equal(upstreamCalls.length, 0);
  });

  it('refuses a listed token contract on another chain', async () => {
    const raw = await WALLET.signTransaction(dynamicFee({
      to: TOKEN,
      chainId: OPTIMISM_CHAIN_ID,
      gasLimit: TOKEN_GAS_LIMIT,
      data: ERC20.encodeFunctionData('transfer', [FUNDED, 1n]),
    }));
    const answer = await sendRawTransaction(guard, raw);

    assert.ok(answer.error);
    assert.equal(upstreamCalls.length, 0);
  });

  it('refuses every token transfer without a token list', async () => {
    await useGuard({ ...PASS_LIMITS, tokens: new Set(), from: WALLET.address });
    const raw = await WALLET.signTransaction(dynamicFee({
      to: TOKEN, gasLimit: TOKEN_GAS_LIMIT, data: ERC20.encodeFunctionData('transfer', [FUNDED, 0n]),
    }));
    const answer = await sendRawTransaction(guard, raw);

    assert.ok(answer.error);
    assert.equal(upstreamCalls.length, 0);
  });

  it('refuses a transfer with an access list', async () => {
    const raw = await WALLET.signTransaction(dynamicFee({
      to: WALLET.address, value: 1n, accessList: [{ address: TOKEN, storageKeys: [] }],
    }));
    const answer = await sendRawTransaction(guard, raw);

    assert.ok(answer.error);
    assert.equal(upstreamCalls.length, 0);
  });

  it('answers another wallet\'s transfer locally', async () => {
    const raw = await STRANGER.signTransaction(dynamicFee({ to: STRANGER.address, value: 1n }));
    const answer = await sendRawTransaction(guard, raw);

    assert.equal(answer.result, Transaction.from(raw).hash);
    assert.equal(upstreamCalls.length, 0);
  });

  it('answers a transfer locally until the wallet is set', async () => {
    await useGuard({ ...PASS_LIMITS });
    const raw = await WALLET.signTransaction(dynamicFee({ to: WALLET.address, value: 1n }));
    const answer = await sendRawTransaction(guard, raw);

    assert.equal(answer.result, Transaction.from(raw).hash);
    assert.equal(upstreamCalls.length, 0);
  });

  it('answers a passable transfer locally when dry, also under the TON dry flag', async () => {
    const policy = getPassEvmPolicy({
      BROADCAST_GUARD_PASS_EVM_FROM: WALLET.address,
      BROADCAST_GUARD_PASS_EVM_MAX_COUNT: '1',
      BROADCAST_GUARD_PASS_EVM_MAX_WEI: '1',
      BROADCAST_GUARD_PASS_EVM_MAX_FEE_WEI: String(GAS_LIMIT * MAX_FEE_PER_GAS),
      BROADCAST_GUARD_PASS_EVM_CHAIN_IDS: String(BASE_CHAIN_ID),
      BROADCAST_GUARD_PASS_TON_DRY: '1',
    });
    await useGuard(policy);
    const raw = await WALLET.signTransaction(dynamicFee({ to: WALLET.address, value: 1n }));
    const answer = await sendRawTransaction(guard, raw);

    assert.equal(answer.result, Transaction.from(raw).hash);
    assert.equal(upstreamCalls.length, 0);
    assert.equal(guard.broadcasts[0].details.isPassed, true);
    assert.equal(guard.broadcasts[0].details.isDry, true);
  });

  it('forwards a batch with the passed transaction and the reads', async () => {
    const raw = await WALLET.signTransaction(dynamicFee({ to: WALLET.address, value: 1n }));
    const answer = await postRpc(guard, [
      { jsonrpc: '2.0', id: 1, method: 'eth_getTransactionCount', params: [WALLET.address, 'latest'] },
      { jsonrpc: '2.0', id: 2, method: 'eth_sendRawTransaction', params: [raw] },
      { jsonrpc: '2.0', id: 3, method: 'eth_chainId', params: [] },
    ]);

    assert.deepEqual(answer.map((reply) => [reply.id, reply.result]), [[1, 'read'], [2, 'from-upstream'], [3, 'read']]);
    assert.deepEqual(
      upstreamCalls.map((call) => call.method),
      ['eth_getTransactionCount', 'eth_sendRawTransaction', 'eth_chainId'],
    );
  });

  it('sets the wallet once through POST /pass and reads it through GET /pass', async () => {
    await useGuard({ ...PASS_LIMITS });
    const set = await setPassWallet(guard, WALLET.address.toLowerCase());
    const other = await setPassWallet(guard, STRANGER.address);
    const read = await (await fetch(`http://127.0.0.1:${guard.controlPort}/pass?chain=evm`)).json();

    assert.equal(set.status, 200);
    assert.equal(other.status, 409);
    assert.deepEqual(read, { chain: 'evm', from: WALLET.address, isDry: false });
    const raw = await WALLET.signTransaction(dynamicFee({ to: WALLET.address, value: 1n }));
    assert.equal((await sendRawTransaction(guard, raw)).result, 'from-upstream');
  });

  it('answers /pass for an unknown chain with 400', async () => {
    const read = await fetch(`http://127.0.0.1:${guard.controlPort}/pass?chain=tron`);
    const set = await fetch(`http://127.0.0.1:${guard.controlPort}/pass`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chain: 'Solana', from: WALLET.address }),
    });

    assert.equal(read.status, 400);
    assert.equal(set.status, 400);
  });

  it('answers POST /pass with 409 when EVM passes nothing', async () => {
    await useGuard(undefined);
    const answer = await setPassWallet(guard, WALLET.address);
    const read = await fetch(`http://127.0.0.1:${guard.controlPort}/pass?chain=evm`);

    assert.equal(answer.status, 409);
    assert.equal(read.status, 409);
  });
});

async function sendRawTransaction(guardToUse, raw) {
  return postRpc(guardToUse, { jsonrpc: '2.0', id: 1, method: 'eth_sendRawTransaction', params: [raw] });
}

async function postRpc(guardToUse, rpc) {
  const response = await fetch(`http://127.0.0.1:${guardToUse.ports[0]}/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(rpc),
  });
  return response.json();
}

function setPassWallet(guardToUse, from) {
  return fetch(`http://127.0.0.1:${guardToUse.controlPort}/pass`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chain: 'evm', from }),
  });
}

function accessListTransfer(accessList) {
  return {
    type: 1,
    chainId: BASE_CHAIN_ID,
    nonce: 0,
    gasLimit: GAS_LIMIT,
    gasPrice: GAS_PRICE,
    to: WALLET.address,
    value: 1n,
    accessList,
  };
}

function dynamicFee(overrides) {
  return {
    type: 2,
    chainId: BASE_CHAIN_ID,
    nonce: 0,
    gasLimit: GAS_LIMIT,
    maxFeePerGas: MAX_FEE_PER_GAS,
    maxPriorityFeePerGas: 1n,
    ...overrides,
  };
}
