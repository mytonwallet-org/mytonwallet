import {
  AccountRole, appendTransactionMessageInstructions, compileTransaction,
  compressTransactionMessageUsingAddressLookupTables, createTransactionMessage, getBase58Decoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder, getTransactionEncoder, pipe,
  setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash,
} from '@solana/kit';
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';

import { startBroadcastGuard } from './broadcastGuard.mjs';
import { getPassSolanaPolicy, readSolanaSpend } from './solanaPass.mjs';

const WALLET = 'AJJZr7dFxUx71jdL7iNLAfcnKNZjgFtCq1sitXq13Bd';
const OTHER = 'Vote111111111111111111111111111111111111111';
const MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const OTHER_MINT = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
const MINTS = new Set([MINT]);
const TOKEN_ACCOUNT = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM';
const OTHER_TOKEN_ACCOUNT = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const LOOKUP_TABLE = 'AddressLookupTab1e1111111111111111111111111';
const SYSTEM_PROGRAM = '11111111111111111111111111111111';
const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const ATA_PROGRAM = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const MEMO_PROGRAM = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
const STAKE_PROGRAM = 'Stake11111111111111111111111111111111111111';
const BLOCKHASH = { blockhash: '4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM', lastValidBlockHeight: 0n };
const SIGNATURE_FEE = 5000n;
const TOKEN_ACCOUNT_RENT = 2_039_280n;
const PASS_LIMITS = {
  maxLamports: 10n, maxTokenUnits: 0n, maxFeeLamports: 20_000n, mints: MINTS, maxCount: 2, isDry: false,
};
const TOKEN_PASS_LIMITS = { ...PASS_LIMITS, maxLamports: TOKEN_ACCOUNT_RENT, maxTokenUnits: 10n };
const SYSTEM_ALLOCATE = 8;
const SYSTEM_ADVANCE_NONCE = 4;

describe('readSolanaSpend', () => {
  it('reads a SOL transfer with a priority fee and a memo', () => {
    const spend = readSolanaSpend(buildTransaction(WALLET, [
      computeUnitLimit(10_000),
      computeUnitPrice(1_000_000n),
      solTransfer(WALLET, WALLET, 1n),
      { programAddress: MEMO_PROGRAM, accounts: [], data: new TextEncoder().encode('e2e') },
    ]), WALLET, MINTS);
    assert.deepEqual(spend, { lamports: 1n, tokenUnits: 0n, feeLamports: SIGNATURE_FEE + 10_000n });
  });

  it('reads a token transfer to the wallet itself and counts the token account rent', () => {
    const spend = readSolanaSpend(buildTransaction(WALLET, [
      createOwnTokenAccount(WALLET),
      tokenTransfer(TOKEN_ACCOUNT, TOKEN_ACCOUNT, WALLET, 7n),
    ]), WALLET, MINTS);
    assert.deepEqual(spend, { lamports: TOKEN_ACCOUNT_RENT, tokenUnits: 7n, feeLamports: SIGNATURE_FEE });
  });

  it('sums the token transfers of one transaction', () => {
    const spend = readSolanaSpend(buildTransaction(WALLET, [
      createOwnTokenAccount(WALLET),
      tokenTransfer(TOKEN_ACCOUNT, TOKEN_ACCOUNT, WALLET, 7n),
      tokenTransfer(TOKEN_ACCOUNT, TOKEN_ACCOUNT, WALLET, 7n),
      tokenTransferChecked(TOKEN_ACCOUNT, MINT, OTHER_TOKEN_ACCOUNT, 7n),
    ]), WALLET, MINTS);
    assert.equal(spend.tokenUnits, 21n);
  });

  it('reads a checked token transfer of a listed mint to any account', () => {
    const spend = readSolanaSpend(
      buildTransaction(WALLET, [tokenTransferChecked(TOKEN_ACCOUNT, MINT, OTHER_TOKEN_ACCOUNT, 3n)]),
      WALLET,
      MINTS,
    );
    assert.deepEqual(spend, { lamports: 0n, tokenUnits: 3n, feeLamports: SIGNATURE_FEE });
  });

  it('refuses a Token-2022 checked transfer of a listed mint', () => {
    const transaction = buildTransaction(WALLET, [
      tokenTransferChecked(TOKEN_ACCOUNT, MINT, OTHER_TOKEN_ACCOUNT, 3n, TOKEN_2022_PROGRAM),
    ]);
    assert.equal(readSolanaSpend(transaction, WALLET, MINTS), undefined);
  });

  it('refuses a checked token transfer of another mint', () => {
    const transaction = buildTransaction(WALLET, [tokenTransferChecked(TOKEN_ACCOUNT, OTHER_MINT, TOKEN_ACCOUNT, 3n)]);
    assert.equal(readSolanaSpend(transaction, WALLET, MINTS), undefined);
  });

  it('refuses every token transfer without a mint list', () => {
    const checked = buildTransaction(WALLET, [tokenTransferChecked(TOKEN_ACCOUNT, MINT, TOKEN_ACCOUNT, 3n)]);
    const plain = buildTransaction(WALLET, [
      createOwnTokenAccount(WALLET),
      tokenTransfer(TOKEN_ACCOUNT, TOKEN_ACCOUNT, WALLET, 3n),
    ]);
    assert.equal(readSolanaSpend(checked, WALLET, new Set()), undefined);
    assert.equal(readSolanaSpend(plain, WALLET, new Set()), undefined);
  });

  it('refuses a plain token transfer to an account the transaction does not create for a listed mint', () => {
    const unbound = buildTransaction(WALLET, [tokenTransfer(TOKEN_ACCOUNT, TOKEN_ACCOUNT, WALLET, 3n)]);
    const elsewhere = buildTransaction(WALLET, [
      createOwnTokenAccount(WALLET),
      tokenTransfer(TOKEN_ACCOUNT, OTHER_TOKEN_ACCOUNT, WALLET, 3n),
    ]);
    const otherMint = buildTransaction(WALLET, [
      createOwnTokenAccount(WALLET, { mint: OTHER_MINT }),
      tokenTransfer(TOKEN_ACCOUNT, TOKEN_ACCOUNT, WALLET, 3n),
    ]);
    for (const transaction of [unbound, elsewhere, otherMint]) {
      assert.equal(readSolanaSpend(transaction, WALLET, MINTS), undefined);
    }
  });

  it('refuses a token account creation without a token transfer', () => {
    assert.equal(readSolanaSpend(buildTransaction(WALLET, [createOwnTokenAccount(WALLET)]), WALLET, MINTS), undefined);
  });

  it('refuses a token account creation another account pays for or under another program', () => {
    const transfer = tokenTransfer(TOKEN_ACCOUNT, TOKEN_ACCOUNT, WALLET, 1n);
    const variants = [
      { payer: OTHER },
      { tokenProgram: STAKE_PROGRAM },
      { tokenProgram: TOKEN_2022_PROGRAM },
      { systemProgram: STAKE_PROGRAM },
    ];
    for (const variant of variants) {
      const transaction = buildTransaction(WALLET, [createOwnTokenAccount(WALLET, variant), transfer]);
      assert.equal(readSolanaSpend(transaction, WALLET, MINTS), undefined, JSON.stringify(variant));
    }
  });

  it('charges the default compute units when no limit is set', () => {
    const spend = readSolanaSpend(buildTransaction(WALLET, [
      computeUnitPrice(1_000_000n),
      solTransfer(WALLET, OTHER, 1n),
    ]), WALLET, MINTS);
    assert.equal(spend.feeLamports, SIGNATURE_FEE + 400_000n);
  });

  it('refuses a second unit limit or price', () => {
    const limits = [
      computeUnitLimit(1), computeUnitLimit(10_000), computeUnitPrice(1n), solTransfer(WALLET, WALLET, 1n),
    ];
    const prices = [computeUnitPrice(1n), computeUnitPrice(2n), solTransfer(WALLET, WALLET, 1n)];
    assert.equal(readSolanaSpend(buildTransaction(WALLET, limits), WALLET, MINTS), undefined);
    assert.equal(readSolanaSpend(buildTransaction(WALLET, prices), WALLET, MINTS), undefined);
  });

  it('refuses another fee payer', () => {
    assert.equal(readSolanaSpend(buildTransaction(OTHER, [solTransfer(OTHER, WALLET, 1n)]), WALLET, MINTS), undefined);
  });

  it('refuses a transfer from another account', () => {
    assert.equal(readSolanaSpend(buildTransaction(WALLET, [solTransfer(OTHER, WALLET, 1n)]), WALLET, MINTS), undefined);
  });

  it('refuses a token account created for someone else', () => {
    const transaction = buildTransaction(WALLET, [
      createOwnTokenAccount(OTHER),
      tokenTransfer(TOKEN_ACCOUNT, TOKEN_ACCOUNT, WALLET, 1n),
    ]);
    assert.equal(readSolanaSpend(transaction, WALLET, MINTS), undefined);
  });

  it('refuses a token transfer another account authorizes', () => {
    const transaction = buildTransaction(WALLET, [
      createOwnTokenAccount(WALLET),
      tokenTransfer(TOKEN_ACCOUNT, TOKEN_ACCOUNT, OTHER, 1n),
    ]);
    assert.equal(readSolanaSpend(transaction, WALLET, MINTS), undefined);
  });

  it('refuses other programs', () => {
    const stake = { programAddress: STAKE_PROGRAM, accounts: [signer(WALLET)], data: new Uint8Array([2, 0, 0, 0]) };
    assert.equal(readSolanaSpend(buildTransaction(WALLET, [stake]), WALLET, MINTS), undefined);
  });

  it('refuses a system instruction other than a transfer', () => {
    const allocate = { programAddress: SYSTEM_PROGRAM, accounts: [signer(WALLET)], data: u32Then(SYSTEM_ALLOCATE, 8n) };
    assert.equal(readSolanaSpend(buildTransaction(WALLET, [allocate]), WALLET, MINTS), undefined);
  });

  it('refuses a nonce advance', () => {
    const data = new Uint8Array(4);
    new DataView(data.buffer).setUint32(0, SYSTEM_ADVANCE_NONCE, true);
    const advance = { programAddress: SYSTEM_PROGRAM, accounts: [writable(OTHER), signer(WALLET)], data };
    const transaction = buildTransaction(WALLET, [advance, solTransfer(WALLET, WALLET, 1n)]);
    assert.equal(readSolanaSpend(transaction, WALLET, MINTS), undefined);
  });

  it('refuses address lookups', () => {
    const transaction = buildTransaction(WALLET, [solTransfer(WALLET, OTHER, 1n)], { [LOOKUP_TABLE]: [OTHER] });
    const { messageBytes } = getTransactionDecoder().decode(transaction);
    const message = getCompiledTransactionMessageDecoder().decode(messageBytes);
    assert.equal(message.addressTableLookups.length, 1);
    assert.equal(readSolanaSpend(transaction, WALLET, MINTS), undefined);
  });

  it('refuses bytes past the transaction', () => {
    const transaction = buildTransaction(WALLET, [solTransfer(WALLET, WALLET, 1n)]);
    assert.ok(readSolanaSpend(transaction, WALLET, MINTS));
    assert.equal(readSolanaSpend(new Uint8Array([...transaction, 0]), WALLET, MINTS), undefined);
  });

  it('refuses bytes that do not read', () => {
    assert.equal(readSolanaSpend(new Uint8Array([1, 2, 3]), WALLET, MINTS), undefined);
  });
});

describe('getPassSolanaPolicy', () => {
  it('passes nothing without a wallet', () => {
    assert.equal(getPassSolanaPolicy({}), undefined);
  });

  it('reads the limits', () => {
    assert.deepEqual(getPassSolanaPolicy({
      BROADCAST_GUARD_PASS_SOLANA_FROM: WALLET,
      BROADCAST_GUARD_PASS_SOLANA_MAX_COUNT: '2',
      BROADCAST_GUARD_PASS_SOLANA_MAX_LAMPORTS: '10',
      BROADCAST_GUARD_PASS_SOLANA_MAX_TOKEN_UNITS: '5',
      BROADCAST_GUARD_PASS_SOLANA_MAX_FEE_LAMPORTS: '20000',
      BROADCAST_GUARD_PASS_SOLANA_MINTS: ` ${MINT}, ${OTHER_MINT}`,
    }), {
      from: WALLET,
      maxLamports: 10n,
      maxTokenUnits: 5n,
      maxFeeLamports: 20000n,
      mints: new Set([MINT, OTHER_MINT]),
      maxCount: 2,
      isDry: false,
    });
  });

  it('lists no mints and is dry with its own flag or the TON one', () => {
    const base = {
      BROADCAST_GUARD_PASS_SOLANA: '1',
      BROADCAST_GUARD_PASS_SOLANA_MAX_COUNT: '1',
      BROADCAST_GUARD_PASS_SOLANA_MAX_LAMPORTS: '1',
    };
    assert.deepEqual(getPassSolanaPolicy(base).mints, new Set());
    assert.equal(getPassSolanaPolicy(base).isDry, false);
    assert.equal(getPassSolanaPolicy({ ...base, BROADCAST_GUARD_PASS_SOLANA_DRY: '1' }).isDry, true);
    assert.equal(getPassSolanaPolicy({ ...base, BROADCAST_GUARD_PASS_TON_DRY: '1' }).isDry, true);
  });

  it('refuses a mint that is not an address', () => {
    assert.throws(() => getPassSolanaPolicy({
      BROADCAST_GUARD_PASS_SOLANA_FROM: WALLET,
      BROADCAST_GUARD_PASS_SOLANA_MAX_COUNT: '1',
      BROADCAST_GUARD_PASS_SOLANA_MAX_LAMPORTS: '1',
      BROADCAST_GUARD_PASS_SOLANA_MINTS: 'usdc',
    }), /Not a Solana address/);
  });

  it('needs a count and a lamport limit', () => {
    assert.throws(() => getPassSolanaPolicy({ BROADCAST_GUARD_PASS_SOLANA: '1' }), /MAX_COUNT/);
    assert.throws(
      () => getPassSolanaPolicy({ BROADCAST_GUARD_PASS_SOLANA: '1', BROADCAST_GUARD_PASS_SOLANA_MAX_COUNT: '1' }),
      /MAX_LAMPORTS/,
    );
  });
});

describe('broadcastGuard Solana pass', () => {
  let upstream;
  let upstreamCalls;
  let guard;

  before(async () => {
    upstream = await startUpstream((call) => {
      upstreamCalls.push(call);
    });
  });

  after(async () => {
    await guard?.close();
    await new Promise((resolve) => upstream.close(resolve));
  });

  beforeEach(async () => {
    upstreamCalls = [];
    await useGuard({ ...PASS_LIMITS, from: WALLET });
  });

  async function useGuard(passSolana) {
    await guard?.close();
    guard = await startBroadcastGuard({
      upstreams: [{ env: ['solana'], port: 0, target: `http://127.0.0.1:${upstream.address().port}`, chain: 'solana' }],
      controlPort: 0,
      passSolana,
    });
  }

  it('passes a transfer within the limits once and answers a resend the same way', async () => {
    const transaction = buildTransaction(WALLET, [solTransfer(WALLET, WALLET, 1n)]);
    const first = await sendSolanaTransaction(guard, transaction);
    const second = await sendSolanaTransaction(guard, transaction);
    const third = await sendSolanaTransaction(guard, buildTransaction(WALLET, [solTransfer(WALLET, WALLET, 2n)]));

    assert.equal(first.result, 'from-upstream');
    assert.equal(second.result, 'from-upstream');
    assert.equal(third.result, 'from-upstream');
    assert.deepEqual(upstreamCalls.map((call) => call.method), Array(3).fill('sendTransaction'));
    assert.deepEqual(upstreamCalls[0].params, [Buffer.from(transaction).toString('base64'), { encoding: 'base64' }]);
    assert.equal(guard.broadcasts.filter((broadcast) => broadcast.details.isPassed).length, 3);
  });

  it('passes the send options the RPC reads, in base64, and drops the rest', async () => {
    const transaction = buildTransaction(WALLET, [solTransfer(WALLET, WALLET, 1n)]);
    await sendSolanaTransaction(guard, transaction, {
      preflightCommitment: 'confirmed',
      skipPreflight: false,
      maxRetries: 0,
      minContextSlot: 42,
      sigVerify: true,
      replaceRecentBlockhash: true,
    });
    const other = buildTransaction(WALLET, [solTransfer(WALLET, WALLET, 2n)]);
    await sendSolanaTransaction(guard, other, {
      encoding: 'base64', preflightCommitment: 'recent', skipPreflight: 'yes', maxRetries: -1, minContextSlot: 1.5,
    });

    assert.deepEqual(upstreamCalls.map((call) => call.params), [
      [
        Buffer.from(transaction).toString('base64'),
        {
          encoding: 'base64', preflightCommitment: 'confirmed', skipPreflight: false, maxRetries: 0, minContextSlot: 42,
        },
      ],
      [Buffer.from(other).toString('base64'), { encoding: 'base64' }],
    ]);
  });

  it('refuses a transfer over the lamport limit', async () => {
    const answer = await sendSolanaTransaction(guard, buildTransaction(WALLET, [solTransfer(WALLET, WALLET, 11n)]));

    assert.ok(answer.error);
    assert.equal(upstreamCalls.length, 0);
    assert.equal(guard.broadcasts[0].details.isBlocked, true);
  });

  it('refuses a transfer whose priority fee is over the fee limit', async () => {
    const answer = await sendSolanaTransaction(guard, buildTransaction(WALLET, [
      computeUnitLimit(20_000),
      computeUnitPrice(1_000_000n),
      solTransfer(WALLET, WALLET, 1n),
    ]));

    assert.ok(answer.error);
    assert.equal(upstreamCalls.length, 0);
  });

  it('refuses a priced transfer without a unit limit by the default units', async () => {
    const answer = await sendSolanaTransaction(guard, buildTransaction(WALLET, [
      computeUnitPrice(100_000n),
      solTransfer(WALLET, WALLET, 1n),
    ]));

    assert.ok(answer.error);
    assert.equal(upstreamCalls.length, 0);
  });

  it('refuses token transfers whose sum is over the token limit', async () => {
    await useGuard({ ...TOKEN_PASS_LIMITS, from: WALLET });
    const within = await sendSolanaTransaction(guard, buildTransaction(WALLET, [
      createOwnTokenAccount(WALLET),
      tokenTransfer(TOKEN_ACCOUNT, TOKEN_ACCOUNT, WALLET, 10n),
    ]));
    const over = await sendSolanaTransaction(guard, buildTransaction(WALLET, [
      createOwnTokenAccount(WALLET),
      tokenTransfer(TOKEN_ACCOUNT, TOKEN_ACCOUNT, WALLET, 6n),
      tokenTransfer(TOKEN_ACCOUNT, TOKEN_ACCOUNT, WALLET, 6n),
    ]));

    assert.equal(within.result, 'from-upstream');
    assert.ok(over.error);
    assert.equal(upstreamCalls.length, 1);
  });

  it('refuses a token transfer when the token account rent is over the lamport limit', async () => {
    await useGuard({ ...TOKEN_PASS_LIMITS, maxLamports: TOKEN_ACCOUNT_RENT - 1n, from: WALLET });
    const answer = await sendSolanaTransaction(guard, buildTransaction(WALLET, [
      createOwnTokenAccount(WALLET),
      tokenTransfer(TOKEN_ACCOUNT, TOKEN_ACCOUNT, WALLET, 1n),
    ]));

    assert.ok(answer.error);
    assert.equal(upstreamCalls.length, 0);
  });

  it('passes a checked token transfer of a listed mint and refuses another mint', async () => {
    await useGuard({ ...TOKEN_PASS_LIMITS, from: WALLET });
    const listed = await sendSolanaTransaction(guard, buildTransaction(WALLET, [
      tokenTransferChecked(TOKEN_ACCOUNT, MINT, TOKEN_ACCOUNT, 1n),
    ]));
    const unlisted = await sendSolanaTransaction(guard, buildTransaction(WALLET, [
      tokenTransferChecked(TOKEN_ACCOUNT, OTHER_MINT, TOKEN_ACCOUNT, 1n),
    ]));

    assert.equal(listed.result, 'from-upstream');
    assert.ok(unlisted.error);
    assert.equal(upstreamCalls.length, 1);
  });

  it('refuses bytes past a passed transaction', async () => {
    const transaction = buildTransaction(WALLET, [solTransfer(WALLET, WALLET, 1n)]);
    await sendSolanaTransaction(guard, transaction);
    const answer = await sendSolanaTransaction(guard, new Uint8Array([...transaction, 0]));

    assert.ok(answer.error);
    assert.equal(upstreamCalls.length, 1);
  });

  it('refuses the wallet\'s transfers past the count', async () => {
    for (const lamports of [1n, 2n]) {
      await sendSolanaTransaction(guard, buildTransaction(WALLET, [solTransfer(WALLET, WALLET, lamports)]));
    }
    const answer = await sendSolanaTransaction(guard, buildTransaction(WALLET, [solTransfer(WALLET, WALLET, 3n)]));

    assert.ok(answer.error);
    assert.equal(upstreamCalls.length, 2);
  });

  it('refuses the wallet\'s transaction that does something else', async () => {
    const stake = { programAddress: STAKE_PROGRAM, accounts: [signer(WALLET)], data: new Uint8Array([2, 0, 0, 0]) };
    const answer = await sendSolanaTransaction(guard, buildTransaction(WALLET, [stake]));

    assert.ok(answer.error);
    assert.equal(upstreamCalls.length, 0);
  });

  it('answers another wallet\'s transfer locally', async () => {
    const transaction = buildTransaction(OTHER, [solTransfer(OTHER, OTHER, 1n)]);
    const answer = await sendSolanaTransaction(guard, transaction);

    assert.equal(typeof answer.result, 'string');
    assert.notEqual(answer.result, 'from-upstream');
    assert.equal(upstreamCalls.length, 0);
    assert.equal(guard.broadcasts[0].details.isPassed, undefined);
  });

  it('answers a transaction locally until the wallet is set', async () => {
    await useGuard({ ...PASS_LIMITS });
    const answer = await sendSolanaTransaction(guard, buildTransaction(WALLET, [solTransfer(WALLET, WALLET, 1n)]));

    assert.notEqual(answer.result, 'from-upstream');
    assert.equal(answer.error, undefined);
    assert.equal(upstreamCalls.length, 0);
  });

  it('answers a passable transfer locally when dry', async () => {
    await useGuard({ ...PASS_LIMITS, from: WALLET, isDry: true });
    const answer = await sendSolanaTransaction(guard, buildTransaction(WALLET, [solTransfer(WALLET, WALLET, 1n)]));

    assert.notEqual(answer.result, 'from-upstream');
    assert.equal(upstreamCalls.length, 0);
    assert.equal(guard.broadcasts[0].details.isPassed, true);
    assert.equal(guard.broadcasts[0].details.isDry, true);
  });

  it('is dry under the TON dry flag', async () => {
    const policy = getPassSolanaPolicy({
      BROADCAST_GUARD_PASS_SOLANA_FROM: WALLET,
      BROADCAST_GUARD_PASS_SOLANA_MAX_COUNT: '1',
      BROADCAST_GUARD_PASS_SOLANA_MAX_LAMPORTS: '1',
      BROADCAST_GUARD_PASS_SOLANA_MAX_FEE_LAMPORTS: String(SIGNATURE_FEE),
      BROADCAST_GUARD_PASS_TON_DRY: '1',
    });
    await useGuard(policy);
    const answer = await sendSolanaTransaction(guard, buildTransaction(WALLET, [solTransfer(WALLET, WALLET, 1n)]));

    assert.notEqual(answer.result, 'from-upstream');
    assert.equal(upstreamCalls.length, 0);
    assert.equal(guard.broadcasts[0].details.isDry, true);
  });

  it('forwards a batch with the passed transaction and the reads', async () => {
    const transaction = buildTransaction(WALLET, [solTransfer(WALLET, WALLET, 1n)]);
    const answer = await postRpc(guard, [
      { jsonrpc: '2.0', id: 1, method: 'getBalance', params: [WALLET] },
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'sendTransaction',
        params: [Buffer.from(transaction).toString('base64'), { encoding: 'base64', skipPreflight: true }],
      },
    ]);

    assert.deepEqual(answer.map((reply) => [reply.id, reply.result]), [[1, 'read'], [2, 'from-upstream']]);
    assert.deepEqual(upstreamCalls.map((call) => call.method), ['getBalance', 'sendTransaction']);
    assert.deepEqual(
      upstreamCalls[1].params,
      [Buffer.from(transaction).toString('base64'), { encoding: 'base64', skipPreflight: true }],
    );
  });

  it('sets the wallet once through POST /pass and reads it through GET /pass', async () => {
    await useGuard({ ...PASS_LIMITS });
    const set = await setPassWallet(guard, 'solana', WALLET);
    const again = await setPassWallet(guard, 'solana', WALLET);
    const other = await setPassWallet(guard, 'solana', OTHER);
    const read = await (await fetch(`http://127.0.0.1:${guard.controlPort}/pass?chain=solana`)).json();

    assert.equal(set.status, 200);
    assert.equal(again.status, 200);
    assert.equal(other.status, 409);
    assert.deepEqual(read, { chain: 'solana', from: WALLET, isDry: false });
    const answer = await sendSolanaTransaction(guard, buildTransaction(WALLET, [solTransfer(WALLET, WALLET, 1n)]));
    assert.equal(answer.result, 'from-upstream');
  });

  it('answers POST /pass with 409 when Solana passes nothing', async () => {
    await useGuard(undefined);
    const answer = await setPassWallet(guard, 'solana', WALLET);
    const read = await fetch(`http://127.0.0.1:${guard.controlPort}/pass?chain=solana`);

    assert.equal(answer.status, 409);
    assert.equal(read.status, 409);
  });
});

function startUpstream(onCall) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const rpc = JSON.parse(Buffer.concat(chunks).toString());
        const replies = [].concat(rpc).map((call) => {
          onCall(call);
          return { jsonrpc: '2.0', id: call.id, result: call.method === 'sendTransaction' ? 'from-upstream' : 'read' };
        });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(Array.isArray(rpc) ? replies : replies[0]));
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function sendSolanaTransaction(guardToUse, transaction, options = { encoding: 'base64' }) {
  const encoded = options.encoding === 'base64'
    ? Buffer.from(transaction).toString('base64')
    : getBase58Decoder().decode(transaction);
  return postRpc(guardToUse, { jsonrpc: '2.0', id: 1, method: 'sendTransaction', params: [encoded, options] });
}

async function postRpc(guardToUse, rpc) {
  const response = await fetch(`http://127.0.0.1:${guardToUse.ports[0]}/`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(rpc),
  });
  return response.json();
}

function setPassWallet(guardToUse, chain, from) {
  return fetch(`http://127.0.0.1:${guardToUse.controlPort}/pass`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chain, from }),
  });
}

function buildTransaction(feePayer, instructions, lookupTables = {}) {
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (draft) => setTransactionMessageFeePayer(feePayer, draft),
    (draft) => setTransactionMessageLifetimeUsingBlockhash(BLOCKHASH, draft),
    (draft) => appendTransactionMessageInstructions(instructions, draft),
    (draft) => compressTransactionMessageUsingAddressLookupTables(draft, lookupTables),
  );
  return new Uint8Array(getTransactionEncoder().encode(compileTransaction(message)));
}

function signer(address) {
  return { address, role: AccountRole.WRITABLE_SIGNER };
}

function writable(address) {
  return { address, role: AccountRole.WRITABLE };
}

function readonly(address) {
  return { address, role: AccountRole.READONLY };
}

function solTransfer(from, to, lamports) {
  return { programAddress: SYSTEM_PROGRAM, accounts: [signer(from), writable(to)], data: u32Then(2, lamports) };
}

function computeUnitLimit(units) {
  const data = new Uint8Array(5);
  data[0] = 2;
  new DataView(data.buffer).setUint32(1, units, true);
  return { programAddress: COMPUTE_BUDGET_PROGRAM, accounts: [], data };
}

function computeUnitPrice(microLamports) {
  const data = new Uint8Array(9);
  data[0] = 3;
  new DataView(data.buffer).setBigUint64(1, microLamports, true);
  return { programAddress: COMPUTE_BUDGET_PROGRAM, accounts: [], data };
}

function createOwnTokenAccount(owner, {
  payer = WALLET, mint = MINT, systemProgram = SYSTEM_PROGRAM, tokenProgram = TOKEN_PROGRAM,
} = {}) {
  return {
    programAddress: ATA_PROGRAM,
    accounts: [
      payer === WALLET ? signer(payer) : writable(payer), writable(TOKEN_ACCOUNT), readonly(owner), readonly(mint),
      readonly(systemProgram), readonly(tokenProgram),
    ],
    data: new Uint8Array([1]),
  };
}

function tokenTransfer(source, destination, authority, units) {
  const data = new Uint8Array(9);
  data[0] = 3;
  new DataView(data.buffer).setBigUint64(1, units, true);
  const authorityMeta = authority === WALLET
    ? signer(authority)
    : { address: authority, role: AccountRole.READONLY_SIGNER };
  return { programAddress: TOKEN_PROGRAM, accounts: [writable(source), writable(destination), authorityMeta], data };
}

function tokenTransferChecked(source, mint, destination, units, programAddress = TOKEN_PROGRAM) {
  const data = new Uint8Array(10);
  data[0] = 12;
  new DataView(data.buffer).setBigUint64(1, units, true);
  data[9] = 6;
  return {
    programAddress,
    accounts: [writable(source), readonly(mint), writable(destination), signer(WALLET)],
    data,
  };
}

function u32Then(index, amount) {
  const data = new Uint8Array(12);
  const view = new DataView(data.buffer);
  view.setUint32(0, index, true);
  view.setBigUint64(4, amount, true);
  return data;
}
