import { getBase58Decoder } from '@solana/kit';
import {
  Address, beginCell, external, internal, SendMode, storeMessage, storeMessageRelaxed, toNano,
} from '@ton/core';
import { keyPairFromSeed } from '@ton/crypto';
import { WalletContractV3R2, WalletContractV4, WalletContractV5R1 } from '@ton/ton';
import { Wallet } from 'ethers';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';

import { getAddonBuildConfigs } from './addonBuildConfigs.mjs';
import { getDefaultUpstreams, getPassTonPolicy, startBroadcastGuard } from './broadcastGuard.mjs';

const CHAINS = ['ton', 'tron', 'solana', 'evm', 'utxo', 'backend'];
const TON_WALLET = Address.parse('0:' + '11'.repeat(32));
const TON_RECIPIENT = Address.parse('0:' + '22'.repeat(32));
const TON_JETTON_WALLET = Address.parse('0:' + '33'.repeat(32));
const STON_V1_PTON_WALLET = Address.parse('0:1150b518b2626ad51899f98887f8824b70065456455f7fe2813f012699a4061f');
// Bitcoin genesis coinbase transaction
const BTC_GENESIS_HEX = '01000000010000000000000000000000000000000000000000000000000000000000000000ffffffff4d04ffff001d0104455468652054696d65732030332f4a616e2f32303039204368616e63656c6c6f72206f6e206272696e6b206f66207365636f6e64206261696c6f757420666f722062616e6b73ffffffff0100f2052a01000000434104678afdb0fe5548271967f1a67130b7105cd6a828e03909a67962e0ea1f61deb649f6bc3f4cef38c4f35504e51ec112de5c384df7ba0b8d578a4c702b6bf11d5fac00000000';
const BTC_GENESIS_TXID = '4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b';
const TON_DETAILS_SEQNO = 7;
const ENCRYPTED_COMMENT_OP = 0x2167da4b;
const JETTON_TRANSFER_OP = 0x0f8a7ea5;
const UPSTREAM_CORS_ORIGIN = 'https://upstream.example';
const UPSTREAM_EXPOSED_HEADERS = 'X-Snapshot-At, Date';
const ESTIMATE = { chain: 'backend', method: 'POST', path: '^/swap/estimate$' };
const GUARD_SCRIPT = path.join(import.meta.dirname, 'broadcastGuard.mjs');
const CONFIG_FILE = path.join(import.meta.dirname, '../../src/config.ts');
// A constant whose value spells an address, unless it takes the address from the environment first
const HARD_CODED_ADDRESS = /^export const (\w+) = (?!process\.env)[^\n]*['`](?:https?|wss):\/\//gm;
// The addresses the app hard-codes that a case never needs a fixture of, as the app reads no state from them. An
// address the app reads state from goes through the guard instead: `process.env` first in src/config.ts, and an
// upstream in `getDefaultUpstreams`
const UNGUARDED_ADDRESSES = {
  ELECTRON_HOST_URL: 'the origin the Electron app serves its own pages from',
  PRODUCTION_URL: 'the web app, which the app links to',
  BETA_URL: 'the beta web app, which the app links to',
  BETA_UPDATE_URL: 'the beta updates of the desktop app, which no case runs',
  APP_INSTALL_URL: 'a link',
  APP_REPO_URL: 'a link',
  SELF_UNIVERSAL_HOST_URL: 'the host of the app\'s universal links',
  APP_WEBSITE_URL: 'a link',
  IPFS_GATEWAY_BASE_URL: 'the media an NFT\'s record links to, which a fixture of the record sets',
  SSE_BRIDGE_URL: 'TON Connect\'s bridge, an event stream the guard does not proxy',
  TON_CONNECT_ANALYTICS_URL: 'events the app reports',
  WALLET_CONNECT_BRIDGE_PATTERNS: 'patterns of the CSP',
  MW_STATIC_BASE_URL: 'the app\'s static files',
  APP_PROMO_URL: 'a link',
  SUPPORT_URL: 'a link',
  NFT_MARKETPLACE_URL: 'a link',
  TON_NFT_MARKETPLACE_URL: 'a link',
  GETGEMS_BASE_MAINNET_URL: 'a link',
  GETGEMS_BASE_TESTNET_URL: 'a link',
  SUBPROJECT_URL_MASK: 'a pattern of the CSP',
  CHANGELLY_TRACKING_URL: 'a link',
  NEAR_INTENTS_EXPLORER_URL: 'a link',
  MW_CARDS_WEBSITE: 'a link',
  ETHENA_ELIGIBILITY_CHECK_URL: 'a link',
  DNS_IMAGE_GEN_URL: 'the pictures of TON DNS names, which a fixture of the names sets',
  JVAULT_URL: 'a link',
  ...Object.assign({}, ...getAddonBuildConfigs().map(({ broadcastGuard }) => broadcastGuard?.unguardedAddresses)),
};
// An addon keeps its addresses in its own `config.ts`
const CONFIG_FILES = [CONFIG_FILE, ...getAddonBuildConfigs().map(({ dir }) => path.join(dir, 'config.ts'))]
  .filter((file) => fs.existsSync(file));
const AMOUNT_IN = '"fromAmount":';
// Only a swap of a typed amount into TON has a route: the broader refusal goes first, and the narrower match wins
const ESTIMATE_FIXTURES = [
  { ...ESTIMATE, requestBody: AMOUNT_IN, status: 400, body: { error: 'Pair is not supported' } },
  { ...ESTIMATE, requestBody: [AMOUNT_IN, '"to":"ton:native"'], body: { toAmount: '9.95' } },
];
const OTHER_PAIR = { from: 'ton:native', to: 'tron:usdt', fromAmount: '10' };
const INTO_TON = { to: 'ton:native', fromAmount: '10', from: 'tron:usdt' };
const BODY_MARKER = 'BODY-MARKER-7f3a';
// Matches the marker without spelling it, so a fixture that lists it does not leak it
const BODY_MARKER_PATTERN = 'BODY-MARKER-[0-9a-f]{4}';

// Every safety case also runs with the read cache, which must not change what reaches the upstream
for (const readCacheMs of [0, 2000]) describe(`broadcastGuard, read cache ${readCacheMs} ms`, () => {
  let upstream;
  let upstreamRequests;
  let guard;
  let ports;

  before(async () => {
    upstream = await startFakeUpstream((request) => upstreamRequests.push(request));
    const target = `http://127.0.0.1:${upstream.address().port}`;
    guard = await startBroadcastGuard({
      upstreams: CHAINS.map((chain) => ({ env: [chain], port: 0, target, chain })),
      controlPort: 0,
      readCacheMs,
    });
    ports = Object.fromEntries(CHAINS.map((chain, i) => [chain, guard.ports[i]]));
  });

  after(async () => {
    await guard.close();
    await new Promise((resolve) => upstream.close(resolve));
  });

  beforeEach(async () => {
    upstreamRequests = [];
    await fetch(`http://127.0.0.1:${guard.controlPort}/broadcasts`, { method: 'DELETE' });
  });

  it('serves a page that opens its link in a new window or navigates to it', async () => {
    const page = (query) => fetch(`http://127.0.0.1:${guard.controlPort}/link-page?${query}`).then((r) => r.text());
    const href = 'mtw://e2e-unlock?passcode=1111&next="><script>';

    const newWindow = await page(new URLSearchParams({ href }));
    assert.match(newWindow, /<a id="link" href="mtw:\/\/e2e-unlock\?passcode=1111&#38;next=&#34;&#62;&#60;script&#62;" target="_blank">/);

    const navigation = await page(new URLSearchParams({ href: 'mtw://swap', open: 'navigation' }));
    assert.match(navigation, /<button id="link" type="button" onclick="location.href = this.dataset.href" data-href="mtw:\/\/swap">/);
    assert.doesNotMatch(navigation, /<script>/);
  });

  it('keeps the last backend read of a path for the cases', async () => {
    const since = Date.now();
    await fetch(`http://127.0.0.1:${ports.backend}/prices/chart/ton%3AGRAM?period=1D`);
    await fetch(`http://127.0.0.1:${ports.backend}/prices/chart/ton%3AGRAM?period=7D`);
    await fetch(`http://127.0.0.1:${ports.backend}/prices/chart/ton%3AEQUSDT?period=1D`);

    const response = await fetch(
      `http://127.0.0.1:${guard.controlPort}/backend-reads?path=/prices/chart/ton:GRAM&since=${since}`,
    );
    assert.equal(response.status, 200);
    const read = await response.json();
    assert.equal(read.path, '/prices/chart/ton%3AGRAM?period=7D');
    assert.deepEqual(read.body, { echo: null });
  });

  it('leaves out a backend read from before the case', async () => {
    await fetch(`http://127.0.0.1:${ports.backend}/prices/chart/bitcoin%3ABTC?period=1D`);
    const since = Date.now() + 1;

    const response = await fetch(
      `http://127.0.0.1:${guard.controlPort}/backend-reads?path=/prices/chart/bitcoin:BTC&since=${since}`,
    );
    assert.equal(response.status, 404);
  });

  it('keeps no failed, chain or write answers as backend reads', async () => {
    await fetch(`http://127.0.0.1:${ports.backend}/refuse/kept-read`);
    await fetch(`http://127.0.0.1:${ports.ton}/chain/kept-read`);
    await postJson(ports.backend, '/swap/estimate/kept-read', {});

    for (const prefix of ['/refuse/kept-read', '/chain/kept-read', '/swap/estimate/kept-read', '/never-read']) {
      const response = await fetch(`http://127.0.0.1:${guard.controlPort}/backend-reads?path=${prefix}`);
      assert.equal(response.status, 404, prefix);
    }
  });

  it('forwards reads to the upstream', async () => {
    const response = await postJson(ports.ton, '/api/v2/jsonRPC', { id: 1, jsonrpc: '2.0', method: 'getAddressBalance' });

    assert.deepEqual(response, { echo: { id: 1, jsonrpc: '2.0', method: 'getAddressBalance' } });
    assert.equal(upstreamRequests.length, 1);
    assert.deepEqual(await (await fetch(`http://127.0.0.1:${guard.controlPort}/proxied`)).json(), { ton: 1 });
  });

  it('intercepts a TON send and decodes its recipient', async () => {
    const boc = buildTonExternalBoc();
    const response = await postJson(ports.ton, '/api/v2/jsonRPC', {
      id: 1, jsonrpc: '2.0', method: 'sendBocReturnHashNoError', params: { boc },
    });

    assert.equal(response.result['@type'], 'raw.extMessageInfo');
    assert.equal(upstreamRequests.length, 0);

    const recipient = TON_RECIPIENT.toString({ bounceable: false });
    const [broadcast] = await getBroadcasts(`?chain=ton&to=${recipient}`);
    assert.equal(broadcast.details.from, TON_WALLET.toRawString());
    assert.deepEqual(broadcast.details.messages, [{
      to: TON_RECIPIENT.toRawString(), amount: toNano('1.5').toString(), isBounceable: false, hasStateInit: false,
    }]);
  });

  it('decodes the recipient and amount of a jetton transfer', async () => {
    const jettonTransfer = beginCell()
      .storeUint(0x0f8a7ea5, 32).storeUint(0, 64).storeCoins(20_000_000n)
      .storeAddress(TON_RECIPIENT).storeAddress(TON_WALLET).storeBit(false).storeCoins(1n).storeBit(false)
      .endCell();
    const boc = buildTonExternalBoc(internal({ to: TON_JETTON_WALLET, value: toNano('0.05'), body: jettonTransfer }));

    await postJson(ports.ton, '/api/v2/jsonRPC', { id: 1, jsonrpc: '2.0', method: 'sendBoc', params: { boc } });

    const [broadcast] = await getBroadcasts(`?chain=ton&to=${TON_RECIPIENT.toRawString()}`);
    assert.deepEqual(broadcast.toMessages.map((message) => message.jetton), [{
      to: TON_RECIPIENT.toRawString(), amount: '20000000', forwardTonAmount: '1', hasCustomPayload: false,
    }]);
  });

  it('intercepts a gasless TON send to the backend', async () => {
    const response = await postJson(ports.backend, '/diesel/w5/sendBoc', { boc: buildTonExternalBoc(), isAddition: true });

    assert.deepEqual(response, { result: 'ok' });
    assert.equal(upstreamRequests.length, 0);

    const [broadcast] = await getBroadcasts(`?chain=ton&to=${TON_RECIPIENT.toRawString()}`);
    assert.equal(broadcast.details.isGasless, true);
  });

  it('refuses gasless Solana and EVM sends relayed by the backend', async () => {
    const solana = await fetch(`http://127.0.0.1:${ports.backend}/diesel/solana/signAndSend`, {
      method: 'POST', body: JSON.stringify({ transaction: 'AA==' }),
    });
    const evm = await fetch(`http://127.0.0.1:${ports.backend}/diesel/evm/send`, {
      method: 'POST', body: JSON.stringify({ chain: 'ethereum', userOperation: {} }),
    });

    assert.deepEqual([solana.status, evm.status], [503, 503]);
    assert.equal(upstreamRequests.length, 0);
    assert.deepEqual((await getBroadcasts('')).map((broadcast) => [broadcast.chain, broadcast.details.isBlocked]), [
      ['solana', true], ['evm', true],
    ]);
  });

  it('refuses an EVM gasless send through the wallet API', async () => {
    const response = await postJson(ports.evm, '/v2', {
      id: 1, jsonrpc: '2.0', method: 'wallet_sendPreparedCalls', params: [{}],
    });

    assert.equal(response.error.code, -32000);
    assert.equal(upstreamRequests.length, 0);
    assert.equal((await getBroadcasts('?chain=evm'))[0].details.isBlocked, true);
  });

  it('answers an EVM batch with the send intercepted and the rest forwarded', async () => {
    const signer = Wallet.createRandom();
    const to = Wallet.createRandom().address;
    const raw = await signer.signTransaction({
      to, value: 10n, chainId: 1, nonce: 0, gasLimit: 21000, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n,
    });

    const response = await postJson(ports.evm, '/ethereum/v2', [
      { id: 1, jsonrpc: '2.0', method: 'eth_chainId' },
      { id: 2, jsonrpc: '2.0', method: 'eth_sendRawTransaction', params: [raw] },
    ]);

    const [broadcast] = await getBroadcasts(`?chain=evm&to=${to}`);
    assert.deepEqual(response[0], { echo: { id: 1, jsonrpc: '2.0', method: 'eth_chainId' } });
    assert.equal(response[1].result, broadcast.hash);
    assert.equal(broadcast.details.from, signer.address);
    assert.equal(upstreamRequests[0].body.length, 1);
  });

  it('retries the rest of a batch with a send when the upstream rate limits it', async () => {
    const to = Wallet.createRandom().address;
    const raw = await Wallet.createRandom().signTransaction({
      to, value: 10n, chainId: 1, nonce: 0, gasLimit: 21000, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n,
    });

    const response = await postJson(ports.evm, '/ethereum/v2?limited=1&times=1', [
      { id: 1, jsonrpc: '2.0', method: 'eth_chainId' },
      { id: 2, jsonrpc: '2.0', method: 'eth_sendRawTransaction', params: [raw] },
    ]);

    assert.deepEqual(response[0], { echo: { id: 1, jsonrpc: '2.0', method: 'eth_chainId' } });
    assert.equal(upstreamRequests.length, 2);
  });

  it('returns the first signature of a Solana transaction', async () => {
    const signature = randomBytes(64);
    const wire = Buffer.concat([Buffer.from([1]), signature, randomBytes(100)]);

    const response = await postJson(ports.solana, '/', {
      id: 1, jsonrpc: '2.0', method: 'sendTransaction', params: [wire.toString('base64'), { encoding: 'base64' }],
    });

    assert.equal(response.result, getBase58Decoder().decode(signature));
    assert.equal(upstreamRequests.length, 0);
  });

  it('intercepts a TRON broadcast', async () => {
    const transaction = {
      txID: 'ab'.repeat(32),
      raw_data: { contract: [{ type: 'TransferContract', parameter: { value: { to_address: '41aa', amount: 5 } } }] },
    };

    const response = await postJson(ports.tron, '/wallet/broadcasttransaction', transaction);

    assert.deepEqual(response, { result: true, txid: transaction.txID });
    assert.equal((await getBroadcasts('?chain=tron&to=41aa')).length, 1);
    assert.equal(upstreamRequests.length, 0);
  });

  it('refuses a TRON hex broadcast instead of forwarding it', async () => {
    const response = await fetch(`http://127.0.0.1:${ports.tron}/wallet/broadcasthex`, {
      method: 'POST', body: JSON.stringify({ transaction: 'ab' }),
    });

    assert.equal(response.status, 503);
    assert.equal(upstreamRequests.length, 0);
  });

  it('intercepts a UTXO broadcast and returns its txid', async () => {
    const response = await fetch(`http://127.0.0.1:${ports.utxo}/bitcoin/api/v2/sendtx/`, {
      method: 'POST', body: BTC_GENESIS_HEX,
    }).then((r) => r.json());

    assert.deepEqual(response, { result: BTC_GENESIS_TXID });
    assert.equal(upstreamRequests.length, 0);
  });

  it('refuses backend POSTs that are not known reads, such as signed swap and perps actions', async () => {
    const statuses = [];
    for (const target of ['/swap/execute', '/perps/position/execute', '/perps/position/close/execute', '/new/relay']) {
      statuses.push((await fetch(`http://127.0.0.1:${ports.backend}${target}`, { method: 'POST', body: '{}' })).status);
    }
    const read = await postJson(ports.backend, '/swap/estimate', { from: 'TON' });
    await postJson(ports.backend, '/assets?langCode=en', { assets: ['TON'] });
    await postJson(ports.backend, '/perps/enrichActivities', { chain: 'hyperliquid', ids: [] });
    await postJson(ports.backend, '/hyperliquid/info', { type: 'meta', dex: 'xyz' });
    await postJson(ports.backend, '/v2/perps/position/estimate', { chain: 'hyperliquid', price: '1' });
    await postJson(ports.backend, '/diesel/evm/status', { chain: 'ethereum', userOpHash: '0x1' });
    statuses.push((await fetch(`http://127.0.0.1:${ports.backend}/diesel/sendBoc?boc=x`)).status);

    assert.deepEqual(statuses, [503, 503, 503, 503, 503]);
    assert.deepEqual(read, { echo: { from: 'TON' } });
    assert.deepEqual(
      upstreamRequests.map((request) => request.path),
      [
        '/swap/estimate', '/assets?langCode=en', '/perps/enrichActivities', '/hyperliquid/info',
        '/v2/perps/position/estimate', '/diesel/evm/status',
      ],
    );
    assert.equal((await getBroadcasts('?chain=backend')).length, 5);
  });

  it('refuses a swap build that would open an exchange order, but forwards the build of a DEX quote', async () => {
    // What the apps send for a CEX order: no DEX quote's minimum amount or DEX, and a provider when one is picked
    const order = { from: 'ton:native', to: 'tron:usdt', fromAmount: '10', toAddress: 'T-recipient' };
    const quote = { from: 'ton:native', to: 'ton:usdt', fromAmount: '10', toMinAmount: '9.9' };
    // A repeated key, which `JSON.parse` reads as its last value and an upstream may read as its first
    const repeated = '{"from":"ton:native","to":"tron:usdt","cexLabel":"changelly","cexLabel":null,'
      + '"toMinAmount":"9.9"}';
    const statuses = [];
    for (const build of [order, { ...order, cexLabel: 'changelly' }, { ...quote, cexLabel: 'changelly' }, repeated]) {
      statuses.push((await fetch(`http://127.0.0.1:${ports.backend}/swap/buildTransaction`, {
        method: 'POST', body: typeof build === 'string' ? build : JSON.stringify(build),
      })).status);
    }
    const built = [
      await postJson(ports.backend, '/swap/buildTransaction', quote),
      await postJson(ports.backend, '/swap/buildTransaction', { ...order, dexLabel: 'dedust' }),
    ];

    assert.deepEqual(statuses, [503, 503, 503, 503]);
    assert.deepEqual(built, [{ echo: quote }, { echo: { ...order, dexLabel: 'dedust' } }]);
    assert.equal(upstreamRequests.length, 2);
    assert.deepEqual((await getBroadcasts('?chain=backend')).map(({ details }) => details.path),
      Array(4).fill('/swap/buildTransaction'));
  });

  it('intercepts TON REST sends with a trailing slash and refuses other send forms', async () => {
    await postJson(ports.ton, '/api/v3/message/', { boc: buildTonExternalBoc() });
    const tonGet = await fetch(`http://127.0.0.1:${ports.ton}/api/v2/sendBoc?boc=x`);
    const utxoGet = await fetch(`http://127.0.0.1:${ports.utxo}/bitcoin/api/v2/sendtx/${BTC_GENESIS_HEX}`);

    assert.deepEqual([tonGet.status, utxoGet.status], [503, 503]);
    assert.equal(upstreamRequests.length, 0);
    assert.equal((await getBroadcasts(`?chain=ton&to=${TON_RECIPIENT.toRawString()}`)).length, 1);
  });

  it('finds a send behind a malformed batch member and refuses unknown send methods', async () => {
    const boc = buildTonExternalBoc();
    const ton = await postJson(ports.ton, '/api/v2/jsonRPC', [
      { id: 0 }, { id: 1, jsonrpc: '2.0', method: 'sendBoc', params: { boc } },
    ]);
    const evm = await postJson(ports.evm, '/ethereum/v2', { id: 1, jsonrpc: '2.0', method: 'eth_sendBundle', params: [] });

    assert.equal(ton[1].result['@type'], 'raw.extMessageInfo');
    assert.equal(evm.error.code, -32000);
    assert.equal(upstreamRequests.every((request) => !JSON.stringify(request.body).includes('send')), true);
  });

  it('answers CORS for a browser app on another origin itself', async () => {
    const origin = 'http://127.0.0.1:4180';
    const preflight = await fetch(`http://127.0.0.1:${ports.ton}/api/v3/walletStates`, {
      method: 'OPTIONS',
      headers: { origin, 'access-control-request-method': 'GET', 'access-control-request-headers': 'x-app-env' },
    });
    const read = await fetch(`http://127.0.0.1:${ports.ton}/api/v3/walletStates`, { headers: { origin } });

    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
    assert.equal(preflight.headers.get('access-control-allow-headers'), 'x-app-env');
    assert.equal(read.headers.get('access-control-allow-origin'), origin);
    assert.equal(read.headers.get('access-control-expose-headers'), UPSTREAM_EXPOSED_HEADERS);
    assert.equal(upstreamRequests.length, 1);
  });

  it('leaves a page outside the local machine to the upstream CORS policy', async () => {
    const origin = 'https://example.com';
    const preflight = await fetch(`http://127.0.0.1:${ports.ton}/api/v3/walletStates`, {
      method: 'OPTIONS',
      headers: { origin, 'access-control-request-method': 'POST' },
    });
    const read = await fetch(`http://127.0.0.1:${ports.ton}/api/v3/walletStates`, { headers: { origin } });

    assert.equal(preflight.headers.get('access-control-allow-origin'), UPSTREAM_CORS_ORIGIN);
    assert.equal(read.headers.get('access-control-allow-origin'), UPSTREAM_CORS_ORIGIN);
    assert.equal(read.headers.get('access-control-allow-credentials'), null);
    assert.equal(upstreamRequests.length, 2);
  });

  it('waits out a rate limit given as an HTTP date', async () => {
    const startedAt = Date.now();
    const read = await fetch(`http://127.0.0.1:${ports.ton}/rate-limited-until?times=1`);

    assert.equal(read.status, 200);
    assert.ok(Date.now() - startedAt >= 1500);
  });

  it('does not resend a backend POST the upstream rate limits', async () => {
    const response = await fetch(`http://127.0.0.1:${ports.backend}/assets?limited=1&times=1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"ids":[]}',
    });

    assert.equal(response.status, 429);
    assert.equal(upstreamRequests.length, 1);
  });

  it('retries a read the upstream rate limits, then passes the limit on', async () => {
    const recovered = await fetch(`http://127.0.0.1:${ports.ton}/rate-limited?times=2`);
    const stuck = await fetch(`http://127.0.0.1:${ports.ton}/rate-limited?times=9`);

    assert.equal(recovered.status, 200);
    assert.equal(stuck.status, 429);
    assert.equal(upstreamRequests.length, 3 + 4);
  });

  it('does not pass an upstream redirect to another host on to the app', async () => {
    const statuses = [];
    for (const location of ['https://example.com/x', 'https:example.com/x', '/\\example.com/x', '//example.com/x']) {
      const response = await fetch(`http://127.0.0.1:${ports.ton}/redirect?to=${encodeURIComponent(location)}`, {
        redirect: 'manual',
      });
      statuses.push(response.status);
    }

    assert.deepEqual(statuses, [502, 502, 502, 502]);
  });

  it('does not follow a redirect with the forwarded part of a batch', async () => {
    const raw = await Wallet.createRandom().signTransaction({
      to: Wallet.createRandom().address, value: 1n, chainId: 1, nonce: 0, gasLimit: 21000, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n,
    });
    // The fake upstream records every request, so a followed redirect would show up as a second one
    const elsewhere = `http://127.0.0.1:${upstream.address().port}/elsewhere`;
    const response = await fetch(`http://127.0.0.1:${ports.evm}/redirect?to=${encodeURIComponent(elsewhere)}`, {
      method: 'POST',
      body: JSON.stringify([
        { id: 1, jsonrpc: '2.0', method: 'eth_chainId' },
        { id: 2, jsonrpc: '2.0', method: 'eth_sendRawTransaction', params: [raw] },
      ]),
    });

    assert.equal(response.status, 502);
    assert.deepEqual(upstreamRequests.map((request) => request.path.split('?')[0]), ['/redirect']);
  });

  it('logs the reads an upstream refuses, alone or in a batch with a send, without their query', async () => {
    const raw = await Wallet.createRandom().signTransaction({
      to: Wallet.createRandom().address, value: 1n, chainId: 1, nonce: 0, gasLimit: 21000, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n,
    });
    const errors = [];
    const consoleError = console.error;
    console.error = (line) => errors.push(String(line));
    try {
      await fetch(`http://127.0.0.1:${ports.ton}/refuse/read?key=secret`, { method: 'POST', body: '{}' });
      await fetch(`http://127.0.0.1:${ports.evm}/refuse/batch?key=secret`, {
        method: 'POST',
        body: JSON.stringify([
          { id: 1, jsonrpc: '2.0', method: 'eth_chainId' },
          { id: 2, jsonrpc: '2.0', method: 'eth_sendRawTransaction', params: [raw] },
        ]),
      });
    } finally {
      console.error = consoleError;
    }

    assert.deepEqual(errors.filter((line) => line.includes('HTTP')), [
      'ton POST /refuse/read: HTTP 503',
      'evm POST /refuse/batch: HTTP 503',
    ]);
  });

  it('matches sends on the path servers see, whatever its spelling', async () => {
    const statuses = [];
    const targets = [
      [ports.ton, '/api/v2/send%42oc'], [ports.ton, '/api/v3//message'], [ports.ton, '/api/v3/message;a=1'],
      [ports.ton, '/api/v2/sendQuery'], [ports.tron, '/walletsolidity/broadcasttransaction'],
      [ports.utxo, '/api/v1/sendtx/ab'], [ports.backend, '/staking/..%2fswap/execute'],
    ];
    for (const [port, target] of targets) {
      statuses.push((await fetch(`http://127.0.0.1:${port}${target}`, { method: 'POST', body: '{}' })).status);
    }

    assert.equal(statuses.every((status) => status >= 500), true, String(statuses));
    assert.equal(upstreamRequests.length, 0);
  });

  it('refuses RPC bodies it cannot read for sends but forwards a read with a method param', async () => {
    const boc = buildTonExternalBoc();
    const send = JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'sendBoc', params: { boc } });
    const statuses = [];
    for (const [method, body] of [
      ['PUT', send], ['POST', `\uFEFF${send}`], ['POST', `[[${send}]]`],
      ['POST', `{"method":"sendBoc","params":{"boc":"${boc}"},"method":"getMasterchainInfo"}`],
    ]) {
      statuses.push((await fetch(`http://127.0.0.1:${ports.ton}/api/v2/jsonRPC`, { method, body })).status);
    }
    const read = await postJson(ports.ton, '/api/v2/jsonRPC', {
      id: 1, jsonrpc: '2.0', method: 'runGetMethod', params: { address: 'x', method: 'seqno', stack: [] },
    });

    assert.deepEqual(statuses, [200, 200, 503, 503]);
    assert.equal((await getBroadcasts('?chain=ton')).filter((broadcast) => broadcast.hash).length, 2);
    assert.equal(read.echo.method, 'runGetMethod');
    assert.deepEqual(upstreamRequests.map((request) => request.body.method), ['runGetMethod']);
  });

  it('keeps a `//host` request target on the guarded upstream', async () => {
    await fetch(`http://127.0.0.1:${ports.ton}/api/v2/jsonRPC`, { method: 'GET' });
    const response = await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port: ports.ton, path: '//127.0.0.1:1/api/v3/actions' }, resolve).on('error', reject);
    });
    response.resume();

    assert.equal(response.statusCode, 200);
    assert.equal(upstreamRequests.at(-1).path, '//127.0.0.1:1/api/v3/actions');
  });

  async function getBroadcasts(query) {
    return (await fetch(`http://127.0.0.1:${guard.controlPort}/broadcasts${query}`)).json();
  }
});

describe('broadcastGuard TON details', () => {
  const keyPair = keyPairFromSeed(randomBytes(32));
  const w5 = WalletContractV5R1.create({ workchain: 0, publicKey: keyPair.publicKey });
  const v4 = WalletContractV4.create({ workchain: 0, publicKey: keyPair.publicKey });
  let upstream;
  let guard;
  let tonPort;

  before(async () => {
    upstream = await startFakeUpstream(() => {});
    const target = `http://127.0.0.1:${upstream.address().port}`;
    guard = await startBroadcastGuard({ upstreams: [{ env: ['ton'], port: 0, target, chain: 'ton' }], controlPort: 0 });
    [tonPort] = guard.ports;
  });

  after(async () => {
    await guard.close();
    await new Promise((resolve) => upstream.close(resolve));
  });

  beforeEach(async () => {
    await fetch(`http://127.0.0.1:${guard.controlPort}/broadcasts`, { method: 'DELETE' });
  });

  for (const [version, wallet] of [['w5', w5], ['v4', v4]]) {
    it(`reads the version, seqno and expiry of a ${version} wallet`, async () => {
      const { details } = await sendAndRead(wallet, [internal({ to: TON_RECIPIENT, value: toNano('1') })]);

      assert.equal(details.wallet.version, version);
      assert.equal(details.wallet.seqno, TON_DETAILS_SEQNO);
      assert.ok(details.wallet.validUntil > Date.now() / 1000);
    });
  }

  for (const [version, wallet] of [['w5', w5], ['v4', v4]]) {
    it(`reads the send mode, bounce flag and state init of each message of a ${version} wallet`, async () => {
      const init = { code: beginCell().storeUint(1, 8).endCell(), data: beginCell().endCell() };
      const mode = SendMode.CARRY_ALL_REMAINING_BALANCE + SendMode.IGNORE_ERRORS;
      const { details } = await sendAndRead(wallet, [
        internal({ to: TON_RECIPIENT, value: toNano('1'), bounce: true }),
        internal({ to: TON_JETTON_WALLET, value: toNano('1'), bounce: false, init }),
      ], mode);

      // The order follows the wallet's action list, which W5 and v4 lay out differently
      const messages = details.messages.map(({ to, mode: messageMode, isBounceable, hasStateInit }) => ({
        to, mode: messageMode, isBounceable, hasStateInit,
      })).sort((first, second) => first.to.localeCompare(second.to));
      assert.deepEqual(messages, [
        { to: TON_RECIPIENT.toRawString(), mode, isBounceable: true, hasStateInit: false },
        { to: TON_JETTON_WALLET.toRawString(), mode, isBounceable: false, hasStateInit: true },
      ]);
    });
  }

  it('lists a message the wallet sends twice once for each send', async () => {
    const message = internal({ to: TON_RECIPIENT, value: toNano('1') });
    const { details } = await sendAndRead(w5, [message, message]);

    assert.equal(details.messages.length, 2);
    assert.ok(details.messages.every(({ mode }) => mode === SendMode.PAY_GAS_SEPARATELY + SendMode.IGNORE_ERRORS));
  });

  it('leaves the wallet out for a v3 wallet', async () => {
    const v3 = WalletContractV3R2.create({ workchain: 0, publicKey: keyPair.publicKey });
    const { details } = await sendAndRead(v3, [internal({ to: TON_RECIPIENT, value: toNano('1') })]);

    assert.equal(details.wallet, undefined);
  });

  it('keeps the recipient and amount of a jetton transfer cut short after them', async () => {
    const jettonTransfer = beginCell()
      .storeUint(JETTON_TRANSFER_OP, 32).storeUint(0, 64).storeCoins(5_000_000n).storeAddress(TON_RECIPIENT)
      .endCell();
    const { details } = await sendAndRead(w5, [internal({ to: TON_JETTON_WALLET, value: toNano('0.05'), body: jettonTransfer })]);

    assert.deepEqual(details.messages[0].jetton, { to: TON_RECIPIENT.toRawString(), amount: '5000000' });
  });

  it('reads a comment longer than one cell in full', async () => {
    const text = 'A comment that does not fit one cell. '.repeat(10);
    const { details } = await sendAndRead(w5, [internal({ to: TON_RECIPIENT, value: toNano('1'), body: text })]);

    assert.deepEqual(details.messages[0].comment, { text });
  });

  it('marks an encrypted comment and keeps its content out', async () => {
    const body = beginCell().storeUint(ENCRYPTED_COMMENT_OP, 32).storeBuffer(randomBytes(48)).endCell();
    const { details } = await sendAndRead(w5, [internal({ to: TON_RECIPIENT, value: toNano('1'), body })]);

    assert.deepEqual(details.messages[0].comment, { isEncrypted: true });
  });

  it('reads the forward amount, custom payload and comment of a jetton transfer', async () => {
    const comment = beginCell().storeUint(0, 32).storeStringTail('Invoice 42').endCell();
    const jettonTransfer = beginCell()
      .storeUint(JETTON_TRANSFER_OP, 32).storeUint(0, 64).storeCoins(5_000_000n)
      .storeAddress(TON_RECIPIENT).storeAddress(w5.address).storeMaybeRef(beginCell().storeUint(7, 8).endCell())
      .storeCoins(1n).storeBit(true).storeRef(comment)
      .endCell();
    const { details } = await sendAndRead(w5, [internal({ to: TON_JETTON_WALLET, value: toNano('0.05'), body: jettonTransfer })]);

    assert.deepEqual(details.messages[0].jetton, {
      to: TON_RECIPIENT.toRawString(), amount: '5000000', forwardTonAmount: '1', hasCustomPayload: true,
      comment: { text: 'Invoice 42' },
    });
  });

  it('leaves the wallet out when the body is no W5 or v4 send', async () => {
    await postJson(tonPort, '/api/v2/jsonRPC', {
      id: 1, jsonrpc: '2.0', method: 'sendBoc', params: { boc: buildTonExternalBoc() },
    });
    const [broadcast] = await getBroadcasts();

    assert.equal(broadcast.details.wallet, undefined);
    assert.equal(broadcast.details.messages[0].mode, undefined);
  });

  async function sendAndRead(wallet, messages, sendMode = SendMode.PAY_GAS_SEPARATELY) {
    const body = wallet.createTransfer({ seqno: TON_DETAILS_SEQNO, secretKey: keyPair.secretKey, messages, sendMode });
    const boc = beginCell().store(storeMessage(external({ to: wallet.address, body }))).endCell().toBoc().toString('base64');
    await postJson(tonPort, '/api/v2/jsonRPC', { id: 1, jsonrpc: '2.0', method: 'sendBoc', params: { boc } });
    const [broadcast] = await getBroadcasts();

    return broadcast;
  }

  async function getBroadcasts() {
    return (await fetch(`http://127.0.0.1:${guard.controlPort}/broadcasts?chain=ton`)).json();
  }
});

describe('broadcastGuard fixtures', () => {
  const delayMs = 300;
  let upstream;
  let upstreamRequests;
  let guard;
  let ports;
  let recordDir;
  let fixturesDir;

  before(async () => {
    upstream = await startFakeUpstream((request) => upstreamRequests.push(request));
    recordDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-record-'));
    fixturesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-fixtures-'));
    const target = `http://127.0.0.1:${upstream.address().port}`;
    const chains = ['ton', 'tron', 'backend', 'evm'];
    guard = await startBroadcastGuard({
      upstreams: chains.map((chain) => ({ env: [chain], port: 0, target, chain })),
      controlPort: 0,
      fixturesDir,
      recordDir,
      recordPaths: '^/api/v3/actions',
    });
    ports = Object.fromEntries(chains.map((chain, i) => [chain, guard.ports[i]]));
  });

  after(async () => {
    await guard.close();
    await new Promise((resolve) => upstream.close(resolve));
    fs.rmSync(recordDir, { recursive: true });
    fs.rmSync(fixturesDir, { recursive: true });
  });

  beforeEach(async () => {
    upstreamRequests = [];
    await fetch(`http://127.0.0.1:${guard.controlPort}/fixtures`, { method: 'DELETE' });
    await fetch(`http://127.0.0.1:${guard.controlPort}/broadcasts`, { method: 'DELETE' });
  });

  it('answers a matching read with the latest fixture instead of the upstream', async () => {
    await setFixtures('POST', [
      { chain: 'ton', path: '^/api/v3/actions', body: { actions: ['shared'] } },
      { chain: 'ton', path: '^/api/v3/actions\\?.*limit=1', body: { actions: ['pending'] } },
    ]);

    const response = await fetch(`http://127.0.0.1:${guard.ports[0]}/api/v3/actions?account=x&limit=1`);

    assert.deepEqual(await response.json(), { actions: ['pending'] });
    assert.equal(upstreamRequests.length, 0);
  });

  it('forwards reads no fixture matches and records the answers to the recorded paths', async () => {
    await setFixtures('PUT', [{ chain: 'ton', path: '^/api/v3/traces', body: {} }]);

    await fetch(`http://127.0.0.1:${guard.ports[0]}/api/v3/actions?account=x`);
    await fetch(`http://127.0.0.1:${guard.ports[0]}/api/v3/walletStates?address=x`);

    assert.equal(upstreamRequests.length, 2);
    const recorded = fs.readdirSync(recordDir).map((name) => JSON.parse(fs.readFileSync(path.join(recordDir, name))));
    assert.deepEqual(recorded.map(({ chain, method, path: target }) => [chain, method, target]), [
      ['ton', 'GET', '/api/v3/actions?account=x'],
    ]);
  });

  it('loads fixtures by name from the fixtures folder', async () => {
    fs.writeFileSync(path.join(fixturesDir, 'pending.json'), JSON.stringify([
      { chain: 'ton', path: '^/api/v3/actions', body: { actions: ['from file'] } },
    ]));

    const escaping = await fetch(`http://127.0.0.1:${guard.controlPort}/fixtures?load=../secret`, { method: 'POST' });
    await fetch(`http://127.0.0.1:${guard.controlPort}/fixtures?load=pending`, { method: 'POST' });
    const response = await fetch(`http://127.0.0.1:${guard.ports[0]}/api/v3/actions?account=x`);

    assert.equal(escaping.status, 400);
    assert.deepEqual(await response.json(), { actions: ['from file'] });
  });

  it('loads a single fixture from a YAML file, ahead of a JSON one of the same name', async () => {
    fs.mkdirSync(path.join(fixturesDir, 'perps'), { recursive: true });
    fs.writeFileSync(path.join(fixturesDir, 'perps', 'execute.json'), JSON.stringify([
      { chain: 'backend', method: 'POST', path: '^/perps/position/execute$', body: { from: 'json' } },
    ]));
    fs.writeFileSync(path.join(fixturesDir, 'perps', 'execute.yaml'), [
      'chain: backend',
      'method: POST',
      'path: ^/perps/position/execute$',
      'status: 500',
      'body:',
      '  error: Order rejected',
      '  at: 2026-01-01',
    ].join('\n'));

    const loaded = await fetch(`http://127.0.0.1:${guard.controlPort}/fixtures?load=perps/execute`, { method: 'POST' });
    const missing = await fetch(`http://127.0.0.1:${guard.controlPort}/fixtures?load=perps/none`, { method: 'POST' });
    const response = await fetch(`http://127.0.0.1:${ports.backend}/perps/position/execute`, { method: 'POST', body: '{}' });

    assert.equal(loaded.status, 200);
    assert.equal(missing.status, 404);
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: 'Order rejected', at: '2026-01-01' });
  });

  it('answers a backend submit the guard refuses with a matching fixture, never forwarding it', async () => {
    await setFixtures('POST', [
      { chain: 'backend', method: 'POST', path: '^/perps/position/execute$', body: { orderId: 'order-1' } },
      { chain: 'backend', method: 'POST', path: '^/diesel/evm/send$', body: { hash: '0x1' } },
    ]);

    const execute = await fetch(`http://127.0.0.1:${ports.backend}/perps/position/execute`, { method: 'POST', body: '{}' });
    const relayed = await fetch(`http://127.0.0.1:${ports.backend}/diesel/evm/send`, { method: 'POST', body: '{}' });

    assert.deepEqual([await execute.json(), await relayed.json()], [{ orderId: 'order-1' }, { hash: '0x1' }]);
    assert.equal(upstreamRequests.length, 0);
    assert.deepEqual((await getBroadcasts()).map(({ chain, details }) => [chain, details]), [
      ['backend', { isBlocked: true, isAnsweredByFixture: true, method: 'POST', path: '/perps/position/execute' }],
      ['evm', { isGasless: true, isBlocked: true, isAnsweredByFixture: true, path: '/diesel/evm/send' }],
    ]);
  });

  it('answers the build of an exchange order with a matching fixture, never forwarding it', async () => {
    await setFixtures('POST', [
      { chain: 'backend', method: 'POST', path: '^/swap/buildTransaction$', body: { route: 'cex', id: 'swap-1' } },
    ]);

    const built = await postJson(ports.backend, '/swap/buildTransaction', { from: 'ton:native', to: 'tron:usdt' });

    assert.deepEqual(built, { route: 'cex', id: 'swap-1' });
    assert.equal(upstreamRequests.length, 0);
    assert.deepEqual((await getBroadcasts()).map(({ details }) => details.isAnsweredByFixture), [true]);
  });

  it('refuses a backend submit no fixture matches', async () => {
    await setFixtures('POST', [{ chain: 'backend', path: '^/perps/position/execute$', body: { orderId: 'order-1' } }]);

    const response = await fetch(`http://127.0.0.1:${ports.backend}/perps/position/execute`, { method: 'POST', body: '{}' });

    assert.equal(response.status, 503);
    assert.equal(upstreamRequests.length, 0);
    assert.deepEqual((await getBroadcasts()).map(({ details }) => details.isAnsweredByFixture), [undefined]);
  });

  it('does not let a fixture answer a send to a chain host', async () => {
    await setFixtures('POST', [
      { chain: 'tron', method: 'POST', path: 'broadcasttransaction', body: { result: 'fixture' } },
      { chain: 'ton', path: 'sendBoc', body: { result: 'fixture' } },
    ]);
    const transaction = {
      txID: 'ab'.repeat(32),
      raw_data: { contract: [{ type: 'TransferContract', parameter: { value: { to_address: '41aa', amount: 5 } } }] },
    };

    const tron = await postJson(ports.tron, '/wallet/broadcasttransaction', transaction);
    const tonGetSend = await fetch(`http://127.0.0.1:${ports.ton}/api/v2/sendBoc?boc=te6`);

    assert.deepEqual(tron, { result: true, txid: transaction.txID });
    assert.equal(tonGetSend.status, 503);
    assert.equal(upstreamRequests.length, 0);
  });

  it('holds a fixture answer for its delayMs and survives a client that gives up', async () => {
    await setFixtures('POST', [{ chain: 'ton', path: '^/api/v3/walletStates', delayMs, body: { balance: '1' } }]);

    const abandoned = fetch(`http://127.0.0.1:${ports.ton}/api/v3/walletStates?address=x`, {
      signal: AbortSignal.timeout(delayMs / 3),
    }).then(() => 'answered', () => 'gave up');
    const startedAt = Date.now();
    const response = await fetch(`http://127.0.0.1:${ports.ton}/api/v3/walletStates?address=x`);

    assert.equal(await abandoned, 'gave up');
    assert.ok(Date.now() - startedAt >= delayMs - 10);
    assert.deepEqual(await response.json(), { balance: '1' });
    assert.equal(upstreamRequests.length, 0);
  });

  it('accepts a fixture with a zero delayMs and answers it', async () => {
    const fixture = { chain: 'ton', path: '^/api/v3/walletStates', delayMs: 0, body: {} };
    const { status } = await setFixtures('POST', fixture);
    const response = await fetch(`http://127.0.0.1:${ports.ton}/api/v3/walletStates?address=x`);

    assert.equal(status, 200);
    assert.deepEqual(await response.json(), {});
    assert.equal(upstreamRequests.length, 0);
  });

  it('drops the connection unanswered for a fixture that drops, after its delayMs', async () => {
    await setFixtures('POST', [
      { chain: 'ton', path: '^/api/v3/walletStates', shouldDrop: true },
      { chain: 'backend', method: 'POST', path: '^/perps/position/execute$', shouldDrop: true, delayMs },
    ]);

    const startedAt = Date.now();
    await assert.rejects(fetch(`http://127.0.0.1:${ports.ton}/api/v3/walletStates?address=x`));
    await assert.rejects(fetch(`http://127.0.0.1:${ports.backend}/perps/position/execute`, { method: 'POST', body: '{}' }));

    assert.ok(Date.now() - startedAt >= delayMs - 10);
    assert.equal(upstreamRequests.length, 0);
    assert.equal((await getBroadcasts()).length, 1);
  });

  it('answers a backend read by what its body holds, the latest match winning', async () => {
    await setFixtures('POST', ESTIMATE_FIXTURES);

    const refused = await postEstimate(OTHER_PAIR);
    const taken = await postEstimate(INTO_TON);

    assert.deepEqual([refused.status, await refused.json()], [400, { error: 'Pair is not supported' }]);
    assert.deepEqual([taken.status, await taken.json()], [200, { toAmount: '9.95' }]);
    assert.equal(upstreamRequests.length, 0);
  });

  it('forwards a request whose body matches no fixture', async () => {
    await setFixtures('POST', ESTIMATE_FIXTURES);

    const response = await postEstimate({ from: 'ton:native', to: 'tron:usdt', toAmount: '5' });

    assert.deepEqual(await response.json(), { echo: { from: 'ton:native', to: 'tron:usdt', toAmount: '5' } });
    assert.equal(upstreamRequests.length, 1);
  });

  it('never matches an empty body or a body that lacks one of the patterns', async () => {
    await setFixtures('POST', [
      { ...ESTIMATE, requestBody: '^$', body: { toAmount: 'empty' } },
      ESTIMATE_FIXTURES[1],
    ]);

    await fetch(`http://127.0.0.1:${ports.backend}/swap/estimate`, { method: 'POST' });
    await postEstimate(OTHER_PAIR);

    assert.equal(upstreamRequests.length, 2);
  });

  it('matches the body of a backend submit the guard refuses', async () => {
    await setFixtures('POST', [{
      chain: 'backend', method: 'POST', path: '^/perps/position/execute$', requestBody: '"side":"long"',
      body: { orderId: 'order-1' },
    }]);

    const filled = await postJson(ports.backend, '/perps/position/execute', { side: 'long' });
    const refused = await fetch(`http://127.0.0.1:${ports.backend}/perps/position/execute`, {
      method: 'POST', body: JSON.stringify({ side: 'short' }),
    });

    assert.deepEqual(filled, { orderId: 'order-1' });
    assert.equal(refused.status, 503);
    assert.deepEqual((await getBroadcasts()).map(({ details }) => details.isAnsweredByFixture), [true, undefined]);
    assert.equal(upstreamRequests.length, 0);
  });

  it('fails one call in a JSON-RPC batch by a pattern that spans the call', async () => {
    await setFixtures('POST', [{
      chain: 'evm', method: 'POST', path: '^/ethereum$', status: 500, body: {},
      requestBody: '"method":"eth_getBalance","params":\\["0xabc',
    }]);
    const postBatch = (calls) => fetch(`http://127.0.0.1:${ports.evm}/ethereum`, {
      method: 'POST',
      body: JSON.stringify(calls.map(([method, address], index) => ({
        id: index + 1, jsonrpc: '2.0', method, params: [address + '0'.repeat(37), '0x10'],
      }))),
    });

    const failed = await postBatch([['eth_getTransactionCount', '0xdef'], ['eth_getBalance', '0xabc']]);
    const forwarded = await postBatch([['eth_getTransactionCount', '0xabc'], ['eth_getBalance', '0xdef']]);

    assert.deepEqual([failed.status, forwarded.status], [500, 200]);
    assert.equal(upstreamRequests.length, 1);
  });

  it('counts the requests each fixture answers, drops included, from the time it is set', async () => {
    await setFixtures('POST', [
      ...ESTIMATE_FIXTURES,
      { chain: 'backend', method: 'POST', path: '^/swap/cex/validate-address$', body: { result: true } },
      { chain: 'ton', path: '^/api/v3/walletStates', shouldDrop: true },
    ]);

    await postEstimate(OTHER_PAIR);
    await postEstimate(INTO_TON);
    await assert.rejects(fetch(`http://127.0.0.1:${ports.ton}/api/v3/walletStates?address=x`));
    await assert.rejects(fetch(`http://127.0.0.1:${ports.ton}/api/v3/walletStates?address=y`));
    const counted = await getFixtures();
    await setFixtures('PUT', counted);

    assert.deepEqual(counted.map(({ matched }) => matched), [1, 1, 0, 2]);
    assert.deepEqual((await getFixtures()).map(({ matched }) => matched), [0, 0, 0, 0]);
  });

  it('does not let a fixture on a JSON-RPC path answer a send', async () => {
    await setFixtures('POST', [{ chain: 'ton', method: 'POST', path: '^/api/v2/jsonRPC', body: { result: 'fixture' } }]);

    const response = await fetch(`http://127.0.0.1:${guard.ports[0]}/api/v2/jsonRPC`, {
      method: 'POST', body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'sendBoc', params: { boc: buildTonExternalBoc() } }),
    });

    assert.equal((await response.json()).result['@type'], 'raw.extMessageInfo');
    assert.equal(upstreamRequests.length, 0);
  });

  it('keeps nothing of a request body it tests', async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-body-'));
    const logPath = path.join(dir, 'guard.log');
    const bodyRecordDir = path.join(dir, 'recorded');
    const printed = [];
    for (const name of ['log', 'error']) t.mock.method(console, name, (...args) => printed.push(args.join(' ')));
    const target = `http://127.0.0.1:${upstream.address().port}`;
    const bodyGuard = await startBroadcastGuard({
      upstreams: ['ton', 'backend'].map((chain) => ({ env: [chain], port: 0, target, chain })),
      controlPort: 0,
      logPath,
      recordDir: bodyRecordDir,
      recordPaths: '.',
    });
    const [tonPort, backendPort] = bodyGuard.ports;
    const readControl = async (route) => (await fetch(`http://127.0.0.1:${bodyGuard.controlPort}${route}`)).json();

    try {
      await fetch(`http://127.0.0.1:${bodyGuard.controlPort}/fixtures`, {
        method: 'POST',
        body: JSON.stringify([
          { ...ESTIMATE, requestBody: BODY_MARKER_PATTERN, body: { toAmount: '9.95' } },
          {
            chain: 'backend', method: 'POST', path: '^/perps/position/execute$',
            requestBody: [BODY_MARKER_PATTERN, '"side":"long"'], body: { orderId: 'order-1' },
          },
          {
            chain: 'ton', method: 'POST', path: '^/rpc-error$',
            requestBody: [BODY_MARKER_PATTERN, '"runGetMethod"'], body: {},
          },
        ]),
      });

      await postJson(backendPort, '/swap/estimate', { fromAmount: '10', memo: BODY_MARKER });
      await postJson(backendPort, '/perps/position/execute', { side: 'long', memo: BODY_MARKER });
      await postJson(backendPort, '/perps/position/execute', { side: 'short', memo: BODY_MARKER });
      // Forwarded and recorded, to an upstream whose answer does not echo the request
      await postJson(tonPort, '/rpc-error', {
        id: 1, jsonrpc: '2.0', method: 'getAddressBalance', params: [BODY_MARKER],
      });
      const fixtures = await readControl('/fixtures');
      const recorded = fs.readdirSync(bodyRecordDir)
        .map((name) => fs.readFileSync(path.join(bodyRecordDir, name), 'utf8'));
      const kept = [
        JSON.stringify(fixtures), JSON.stringify(await readControl('/broadcasts')), fs.readFileSync(logPath, 'utf8'),
        ...recorded, ...printed,
      ];

      assert.deepEqual(fixtures.map(({ matched }) => matched), [1, 1, 0]);
      assert.equal(recorded.length, 1);
      assert.equal(kept.filter((text) => text.includes(BODY_MARKER)).length, 0);
    } finally {
      await bodyGuard.close();
      fs.rmSync(dir, { recursive: true });
    }
  });

  it('rejects a fixture with a missing path or body, or a field it cannot act on', async () => {
    const statuses = await Promise.all([
      { chain: 'ton', body: {} },
      { chain: 'ton', path: '(', body: {} },
      { chain: 'ton', path: '^/' },
      { chain: 'ton', path: '^/', status: 'error', body: {} },
      { chain: 'ton', path: '^/', delayMs: -1, body: {} },
      { chain: 'ton', path: '^/', delayMs: 1.5, body: {} },
      { chain: 'ton', path: '^/', delayMs: 2 ** 31, body: {} },
      { chain: 'ton', path: '^/', shouldDrop: 'yes' },
      { chain: 'Backend', path: '^/', body: {} },
      { chain: 'ton', method: 'post', path: '^/', body: {} },
      { chain: 'ton', path: '^/', requestBody: '(', body: {} },
      { chain: 'ton', path: '^/', requestBody: [], body: {} },
      { chain: 'ton', path: '^/', requestBody: ['ok', '('], body: {} },
      { chain: 'ton', path: '^/', requestBody: 5, body: {} },
      { chain: 'ton', path: '^/', requestBody: {}, body: {} },
      { chain: 'ton', path: '^/', requestBody: 'x', body: {} },
      { chain: 'ton', method: 'HEAD', path: '^/', requestBody: 'x', body: {} },
    ].map(async (fixture) => (await setFixtures('POST', fixture)).status));

    assert.deepEqual(statuses, new Array(17).fill(400));
    assert.deepEqual(await (await fetch(`http://127.0.0.1:${guard.controlPort}/fixtures`)).json(), []);
  });

  it('rejects a null fixture and an empty YAML file, keeping the fixtures it has', async () => {
    const kept = { chain: 'ton', path: '^/api/v3/actions', body: { actions: ['kept'] } };
    await setFixtures('POST', kept);
    fs.writeFileSync(path.join(fixturesDir, 'empty.yaml'), '# Nothing yet\n');

    const nullStatus = (await setFixtures('PUT', null)).status;
    const emptyStatus = (await fetch(`http://127.0.0.1:${guard.controlPort}/fixtures?load=empty`, { method: 'PUT' })).status;
    const response = await fetch(`http://127.0.0.1:${ports.ton}/api/v3/actions?account=x`);

    assert.deepEqual([nullStatus, emptyStatus], [400, 400]);
    assert.deepEqual(await getFixtures(), [{ ...kept, matched: 1 }]);
    assert.deepEqual(await response.json(), { actions: ['kept'] });
  });

  function setFixtures(method, fixtures) {
    return fetch(`http://127.0.0.1:${guard.controlPort}/fixtures`, { method, body: JSON.stringify(fixtures) });
  }

  async function getFixtures() {
    return (await fetch(`http://127.0.0.1:${guard.controlPort}/fixtures`)).json();
  }

  function postEstimate(estimate) {
    return fetch(`http://127.0.0.1:${ports.backend}/swap/estimate`, {
      method: 'POST', body: JSON.stringify(estimate),
    });
  }

  async function getBroadcasts() {
    return (await fetch(`http://127.0.0.1:${guard.controlPort}/broadcasts`)).json();
  }
});

function buildTonExternalBoc(message = internal({ to: TON_RECIPIENT, value: toNano('1.5'), bounce: false })) {
  const transfer = beginCell().store(storeMessageRelaxed(message)).endCell();
  const body = beginCell().storeBuffer(randomBytes(64)).storeUint(0, 32).storeRef(transfer).endCell();

  return beginCell()
    .store(storeMessage(external({ to: TON_WALLET, body })))
    .endCell()
    .toBoc()
    .toString('base64');
}

async function postJson(port, path, data) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
  });

  return response.json();
}

function startFakeUpstream(onRequest, shouldRefuse = () => false) {
  const rateLimitedCounts = new Map();
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        if (req.url.startsWith('/redirect')) {
          onRequest({ path: req.url });
          res.writeHead(307, { location: new URL(req.url, 'http://x').searchParams.get('to') });
          res.end();
          return;
        }
        const body = JSON.parse(Buffer.concat(chunks).toString() || 'null');
        onRequest({ path: req.url, body });
        const rateLimitedCount = (rateLimitedCounts.get(req.url) ?? 0) + 1;
        rateLimitedCounts.set(req.url, rateLimitedCount);
        const limitedTimes = Number(new URL(req.url, 'http://x').searchParams.get('times'));
        if ((req.url.startsWith('/rate-limited') || req.url.includes('limited=1')) && rateLimitedCount <= limitedTimes) {
          const retryAfter = req.url.startsWith('/rate-limited-until') ? new Date(Date.now() + 3000).toUTCString() : '0';
          res.writeHead(429, { 'retry-after': retryAfter });
          res.end();
          return;
        }
        const echo = Array.isArray(body) ? body.map((call) => ({ echo: call })) : { echo: body };
        const answer = req.url.startsWith('/rpc-error') ? { id: body?.id, jsonrpc: '2.0', error: { code: 429 } } : echo;
        const status = req.url.startsWith('/refuse') || shouldRefuse() ? 503 : 200;
        const snapshotHeaders = req.url.includes('/snapshot') ? { 'x-snapshot-at': String(Date.now()) } : {};
        setTimeout(() => {
          res.writeHead(status, {
            'content-type': 'application/json',
            'access-control-allow-origin': UPSTREAM_CORS_ORIGIN,
            'access-control-expose-headers': UPSTREAM_EXPOSED_HEADERS,
            ...snapshotHeaders,
          });
          res.end(req.url.startsWith('/html') ? '<html>Bad gateway</html>' : JSON.stringify(answer));
        }, req.url.startsWith('/slow') ? 100 : 0);
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

describe('broadcastGuard base fixtures', () => {
  let upstream;
  let upstreamRequests;
  let guard;
  let fixturesDir;

  before(async () => {
    upstream = await startFakeUpstream((request) => upstreamRequests.push(request));
    fixturesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-base-fixtures-'));
    fs.writeFileSync(path.join(fixturesDir, 'balance.json'), JSON.stringify([
      { chain: 'ton', path: '^/api/v3/walletStates', body: { wallets: ['base'] } },
    ]));
    guard = await startBroadcastGuard({
      upstreams: [{ env: ['ton'], port: 0, target: `http://127.0.0.1:${upstream.address().port}`, chain: 'ton' }],
      controlPort: 0,
      fixturesDir,
      baseFixtures: ['balance'],
    });
  });

  after(async () => {
    await guard.close();
    await new Promise((resolve) => upstream.close(resolve));
    fs.rmSync(fixturesDir, { recursive: true });
  });

  beforeEach(() => {
    upstreamRequests = [];
  });

  async function readWalletStates() {
    const response = await fetch(`http://127.0.0.1:${guard.ports[0]}/api/v3/walletStates?address=x`);
    return response.json();
  }

  it('keeps answering from a base fixture after a case clears or replaces the fixtures', async () => {
    const control = `http://127.0.0.1:${guard.controlPort}/fixtures`;
    await fetch(control, { method: 'DELETE' });
    assert.deepEqual(await readWalletStates(), { wallets: ['base'] });

    await fetch(control, {
      method: 'PUT',
      body: JSON.stringify([{ chain: 'ton', path: '^/api/v3/actions', body: { actions: [] } }]),
    });
    assert.deepEqual(await readWalletStates(), { wallets: ['base'] });
    assert.equal(upstreamRequests.length, 0);
    const listed = await (await fetch(control)).json();
    assert.deepEqual(listed.map((fixture) => fixture.path), ['^/api/v3/actions']);
  });

  it('lets a case fixture override a base one until the case clears it', async () => {
    const control = `http://127.0.0.1:${guard.controlPort}/fixtures`;
    await fetch(control, {
      method: 'PUT',
      body: JSON.stringify([{ chain: 'ton', path: '^/api/v3/walletStates', body: { wallets: ['case'] } }]),
    });
    assert.deepEqual(await readWalletStates(), { wallets: ['case'] });

    await fetch(control, { method: 'DELETE' });
    assert.deepEqual(await readWalletStates(), { wallets: ['base'] });
  });

  it('refuses to start with a base fixture it cannot load', async () => {
    await assert.rejects(startBroadcastGuard({
      upstreams: [{ env: ['ton'], port: 0, target: 'http://127.0.0.1:9', chain: 'ton' }],
      controlPort: 0,
      fixturesDir,
      baseFixtures: ['missing'],
    }), /Base fixture missing/);
  });
});

describe('broadcastGuard swaps allowed', () => {
  let upstream;
  let guard;

  before(async () => {
    upstream = await new Promise((resolve) => {
      const server = http.createServer((req, res) => {
        if (req.url.includes('unavailable')) {
          res.writeHead(503, { 'content-type': 'text/plain', 'retry-after': '7', 'x-request-id': 'r1' });
          res.end('Unavailable');
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json', 'x-request-id': 'r1', etag: '"u1"', 'cache-control': 'max-age=60' });
        res.end(JSON.stringify(req.url.startsWith('/utils/get-config')
          ? {
            isLimited: true,
            isSwapAndOnRampLimited: true,
            ...(req.url.includes('listed') && { restrictedFeatures: ['dexSwap', 'cexSwap'] }),
            swapVersion: 3,
          }
          : { isLimited: true }));
      });
      server.listen(0, '127.0.0.1', () => resolve(server));
    });
    guard = await startBroadcastGuard({
      upstreams: [{ env: ['backend'], port: 0, target: `http://127.0.0.1:${upstream.address().port}`, chain: 'backend' }],
      controlPort: 0,
    });
  });

  after(async () => {
    await guard.close();
    await new Promise((resolve) => upstream.close(resolve));
  });

  it('opens swaps in the backend config and keeps its other fields', async () => {
    const response = await fetch(`http://127.0.0.1:${guard.ports[0]}/utils/get-config?platform=android`);

    assert.deepEqual(await response.json(), { isLimited: false, isSwapAndOnRampLimited: false, swapVersion: 3 });
    assert.equal(response.headers.get('x-request-id'), 'r1');
    assert.equal(response.headers.get('etag'), null);
    assert.equal(response.headers.get('cache-control'), 'no-store');
  });

  it('empties the list of restricted features, which iOS reads instead of the two flags', async () => {
    const response = await fetch(`http://127.0.0.1:${guard.ports[0]}/utils/get-config?listed=1`);

    assert.deepEqual(await response.json(), {
      isLimited: false, isSwapAndOnRampLimited: false, restrictedFeatures: [], swapVersion: 3,
    });
  });

  it('passes a failed config answer through with its headers', async () => {
    const response = await fetch(`http://127.0.0.1:${guard.ports[0]}/utils/get-config?unavailable=1`, {
      headers: { origin: 'http://localhost:4321' },
    });

    assert.equal(response.status, 503);
    assert.equal(response.headers.get('retry-after'), '7');
    assert.equal(response.headers.get('content-type'), 'text/plain');
    assert.equal(response.headers.get('access-control-allow-origin'), 'http://localhost:4321');
    assert.equal(await response.text(), 'Unavailable');
  });

  it('keeps the swap limits when asked to', async () => {
    const limitedGuard = await startBroadcastGuard({
      upstreams: [{ env: ['backend'], port: 0, target: `http://127.0.0.1:${upstream.address().port}`, chain: 'backend' }],
      controlPort: 0,
      shouldKeepSwapLimits: true,
    });

    const response = await fetch(`http://127.0.0.1:${limitedGuard.ports[0]}/utils/get-config`);
    await limitedGuard.close();

    assert.deepEqual(await response.json(), { isLimited: true, isSwapAndOnRampLimited: true, swapVersion: 3 });
  });

  it('leaves other backend answers as the upstream sent them', async () => {
    const response = await fetch(`http://127.0.0.1:${guard.ports[0]}/utils/other`);

    assert.deepEqual(await response.json(), { isLimited: true });
  });

  describe('with the client config of another backend', () => {
    let configBackend;
    let configGuard;
    const configRequests = [];

    before(async () => {
      configBackend = await new Promise((resolve) => {
        const server = http.createServer((req, res) => {
          configRequests.push(req.url);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ enabledFeatures: [], isLimited: true, isSwapAndOnRampLimited: true }));
        });
        server.listen(0, '127.0.0.1', () => resolve(server));
      });
      configGuard = await startBroadcastGuard({
        upstreams: [{ env: ['backend'], port: 0, target: `http://127.0.0.1:${upstream.address().port}`, chain: 'backend' }],
        controlPort: 0,
        clientConfigUrl: `http://127.0.0.1:${configBackend.address().port}/ignored/path`,
      });
    });

    after(async () => {
      await configGuard.close();
      await new Promise((resolve) => configBackend.close(resolve));
    });

    it('answers the config from that backend, with the request as the app sent it and swaps open', async () => {
      const response = await fetch(`http://127.0.0.1:${configGuard.ports[0]}/utils/get-config?platform=android`);

      assert.deepEqual(await response.json(), { enabledFeatures: [], isLimited: false, isSwapAndOnRampLimited: false });
      assert.deepEqual(configRequests, ['/utils/get-config?platform=android']);
    });

    it('sends every other backend call to the backend upstream', async () => {
      const response = await fetch(`http://127.0.0.1:${configGuard.ports[0]}/utils/other`);

      assert.deepEqual(await response.json(), { isLimited: true });
      assert.equal(configRequests.includes('/utils/other'), false);
    });

    it('keeps the swap limits of that backend when asked to', async () => {
      const limitedGuard = await startBroadcastGuard({
        upstreams: [{ env: ['backend'], port: 0, target: `http://127.0.0.1:${upstream.address().port}`, chain: 'backend' }],
        controlPort: 0,
        shouldKeepSwapLimits: true,
        clientConfigUrl: `http://127.0.0.1:${configBackend.address().port}`,
      });

      const response = await fetch(`http://127.0.0.1:${limitedGuard.ports[0]}/utils/get-config`);
      await limitedGuard.close();

      assert.deepEqual(await response.json(), { enabledFeatures: [], isLimited: true, isSwapAndOnRampLimited: true });
    });
  });
});

describe('broadcastGuard swap router', () => {
  let upstream;
  let guard;
  const requests = [];

  before(async () => {
    upstream = await startFakeUpstream((request) => requests.push(request));
    guard = await startBroadcastGuard({
      upstreams: [{ env: ['backend'], port: 0, target: `http://127.0.0.1:${upstream.address().port}`, chain: 'backend' }],
      controlPort: 0,
    });
  });

  after(async () => {
    await guard.close();
    await new Promise((resolve) => upstream.close(resolve));
  });

  it('leaves the estimate as the app sent it while no router is set', async () => {
    const estimate = { from: 'ton:native', to: 'ton:usdt', fromAmount: '0.1', swapVersion: 3 };

    assert.deepEqual(await postJson(guard.controlPort, '/swap-router', { router: null }), { router: null, lastBuild: null });
    assert.deepEqual(await postJson(guard.ports[0], '/swap/estimate', estimate), { echo: estimate });
  });

  it('pins every estimate to the set router until it is cleared, and names the router of the latest build', async () => {
    const estimate = { from: 'ton:usdt', to: 'ton:native', fromAmount: '1', swapVersion: 3 };

    assert.deepEqual(await postJson(guard.controlPort, '/swap-router', { router: 'omniston' }), {
      router: 'omniston', lastBuild: null,
    });
    assert.deepEqual(await postJson(guard.ports[0], '/swap/estimate', estimate), {
      echo: { ...estimate, pinnedProviderLabel: 'omniston' },
    });
    const build = { ...estimate, toMinAmount: '1', dexRouterLabel: 'omniston' };
    assert.deepEqual(await postJson(guard.ports[0], '/swap/buildTransaction', build), { echo: build });
    assert.deepEqual(await (await fetch(`http://127.0.0.1:${guard.controlPort}/swap-router`)).json(), {
      router: 'omniston', lastBuild: 'omniston',
    });

    await postJson(guard.controlPort, '/swap-router', { router: null });
    assert.deepEqual(await postJson(guard.ports[0], '/swap/estimate', estimate), { echo: estimate });
  });

  it('refuses a router the backend cannot pin', async () => {
    const response = await fetch(`http://127.0.0.1:${guard.controlPort}/swap-router`, {
      method: 'POST', body: JSON.stringify({ router: 'jupiter' }),
    });

    assert.equal(response.status, 400);
    assert.deepEqual(await postJson(guard.controlPort, '/swap-router', { router: 'dedust-router-v2' }), {
      router: 'dedust-router-v2', lastBuild: null,
    });
  });
});

describe('broadcastGuard test build marker', () => {
  it('tells the backend a test build apart from a production one, and leaves the other hosts\' headers alone', async () => {
    const upstreamRequests = [];
    const upstream = http.createServer((req, res) => {
      upstreamRequests.push({ path: req.url, appEnv: req.headers['x-app-env'] });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    });
    await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const target = `http://127.0.0.1:${upstream.address().port}`;
    const guard = await startBroadcastGuard({
      upstreams: ['backend', 'ton'].map((chain) => ({ env: [chain], port: 0, target, chain })),
      controlPort: 0,
    });
    const [backendPort, tonPort] = guard.ports;
    const headers = { 'x-app-env': 'production' };

    await fetch(`http://127.0.0.1:${backendPort}/utils/checkIsInitWallet`, { headers });
    await fetch(`http://127.0.0.1:${backendPort}/utils/get-config`, { headers });
    await fetch(`http://127.0.0.1:${backendPort}/swap/estimate`, { method: 'POST', body: '{}', headers });
    await fetch(`http://127.0.0.1:${backendPort}/currency-rates`);
    await fetch(`http://127.0.0.1:${tonPort}/api/v3/walletStates`, { headers });
    await guard.close();
    await new Promise((resolve) => upstream.close(resolve));

    assert.deepEqual(upstreamRequests.map(({ path, appEnv }) => [path, appEnv]), [
      ['/utils/checkIsInitWallet', 'e2e'],
      ['/utils/get-config', 'e2e'],
      ['/swap/estimate', 'e2e'],
      ['/currency-rates', 'e2e'],
      ['/api/v3/walletStates', 'production'],
    ]);
  });
});

describe('broadcastGuard backend writes refused', () => {
  it('refuses the backend POSTs kept as users\' data and still forwards the other reads', async () => {
    const upstreamRequests = [];
    const upstream = await startFakeUpstream((request) => upstreamRequests.push(request));
    const guard = await startBroadcastGuard({
      upstreams: [{ env: ['backend'], port: 0, target: `http://127.0.0.1:${upstream.address().port}`, chain: 'backend' }],
      controlPort: 0,
      shouldRefuseBackendWrites: true,
    });
    const port = guard.ports[0];

    const statuses = [];
    for (const target of ['/attribution/claim', '/notifications/subscribe', '/notifications/news-digest/subscribe',
      '/nfts/report']) {
      statuses.push((await fetch(`http://127.0.0.1:${port}${target}`, { method: 'POST', body: '{}' })).status);
    }
    const read = await postJson(port, '/swap/estimate', { from: 'TON' });
    const broadcasts = await fetch(`http://127.0.0.1:${guard.controlPort}/broadcasts`).then((r) => r.json());
    await guard.close();
    await new Promise((resolve) => upstream.close(resolve));

    assert.deepEqual(statuses, [503, 503, 503, 503]);
    assert.deepEqual(read, { echo: { from: 'TON' } });
    assert.deepEqual(upstreamRequests.map((request) => request.path), ['/swap/estimate']);
    // A case that checks nothing was sent before signing reads every broadcast
    assert.deepEqual(broadcasts, []);
  });
});

describe('broadcastGuard read cache', () => {
  const READ_CACHE_MS = 300;
  let upstream;
  let upstreamRequests;
  let guard;
  let ports;
  let refusalsLeft;

  before(async () => {
    upstream = await startFakeUpstream((request) => upstreamRequests.push(request), () => {
      refusalsLeft--;
      return refusalsLeft >= 0;
    });
    const target = `http://127.0.0.1:${upstream.address().port}`;
    guard = await startBroadcastGuard({
      upstreams: ['ton', 'evm', 'backend', 'evm'].map((chain) => ({ env: [chain], port: 0, target, chain })),
      controlPort: 0,
      readCacheMs: READ_CACHE_MS,
    });
    ports = { ton: guard.ports[0], evm: guard.ports[1], backend: guard.ports[2], otherEvm: guard.ports[3] };
  });

  after(async () => {
    await guard.close();
    await new Promise((resolve) => upstream.close(resolve));
  });

  beforeEach(async () => {
    upstreamRequests = [];
    refusalsLeft = 0;
    await new Promise((resolve) => { setTimeout(resolve, READ_CACHE_MS); });
  });

  it('lets a request that waited for a failed read ask the upstream itself', async () => {
    refusalsLeft = 1;
    const get = () => fetch(`http://127.0.0.1:${ports.ton}/slow/api/v3/account?address=a`);

    const statuses = (await Promise.all([get(), get()])).map((response) => response.status);

    assert.deepEqual(statuses.sort(), [200, 503]);
    assert.equal(upstreamRequests.length, 2);
  });

  it('caches the success a request gets after waiting for a failed read', async () => {
    refusalsLeft = 1;
    const get = () => fetch(`http://127.0.0.1:${ports.ton}/slow/api/v3/account?address=a`);

    await Promise.all([get(), get()]);
    const later = await get();

    assert.equal(later.status, 200);
    assert.equal(upstreamRequests.length, 2);
  });

  it('sends the retries of requests that waited for a failed read upstream once', async () => {
    refusalsLeft = 1;
    const get = () => fetch(`http://127.0.0.1:${ports.ton}/slow/api/v3/account?address=a`);

    const statuses = (await Promise.all([get(), get(), get()])).map((response) => response.status);

    assert.deepEqual(statuses.sort(), [200, 200, 503]);
    assert.equal(upstreamRequests.length, 2);
  });

  it('retries a failed read once for all requests that waited for it and keeps no failed answer', async () => {
    refusalsLeft = 3;
    const get = () => fetch(`http://127.0.0.1:${ports.ton}/slow/api/v3/account?address=a`);

    const statuses = (await Promise.all([get(), get(), get()])).map((response) => response.status);
    const later = await get();

    assert.deepEqual(statuses, [503, 503, 503]);
    assert.equal(later.status, 503);
    assert.equal(upstreamRequests.length, 3);
  });

  it('answers an identical read from the cache until it expires', async () => {
    const get = () => fetch(`http://127.0.0.1:${ports.ton}/api/v3/account?address=a`).then((response) => response.json());

    await get();
    await get();
    assert.equal(upstreamRequests.length, 1);

    await new Promise((resolve) => { setTimeout(resolve, READ_CACHE_MS + 50); });
    await get();
    assert.equal(upstreamRequests.length, 2);
  });

  it('does not cache a successful answer that is not JSON', async () => {
    const get = () => fetch(`http://127.0.0.1:${ports.ton}/html/api/v3/account?address=a`).then((response) => response.text());

    await get();
    await get();
    assert.equal(upstreamRequests.length, 2);
  });

  it('ignores the toncenter cache buster in the key and forwards it unchanged', async () => {
    await fetch(`http://127.0.0.1:${ports.ton}/api/v3/account?address=a&_=1`);
    await fetch(`http://127.0.0.1:${ports.ton}/api/v3/account?address=a&_=2`);

    assert.deepEqual(upstreamRequests.map(({ path }) => path), ['/api/v3/account?address=a&_=1']);
  });

  it('keeps answers of upstreams with the same target apart', async () => {
    const call = { id: 1, jsonrpc: '2.0', method: 'eth_getBalance', params: [] };
    await postJson(ports.evm, '/v2', call);
    await postJson(ports.otherEvm, '/v2', call);

    assert.equal(upstreamRequests.length, 2);
  });

  it('sends concurrent identical JSON-RPC reads upstream once and keeps other bodies and paths apart', async () => {
    const call = { id: 1, jsonrpc: '2.0', method: 'getAddressBalance', params: { address: 'a' } };
    const responses = await Promise.all([
      postJson(ports.ton, '/slow/api/v2/jsonRPC', call),
      postJson(ports.ton, '/slow/api/v2/jsonRPC', call),
      postJson(ports.ton, '/slow/api/v2/jsonRPC', { ...call, params: { address: 'b' } }),
      postJson(ports.ton, '/slow/api/v3/jsonRPC', call),
    ]);

    assert.deepEqual(responses[0], { echo: call });
    assert.deepEqual(responses[1], { echo: call });
    assert.equal(upstreamRequests.length, 3);
  });

  it('does not cache errors, rate limits inside JSON-RPC answers, simulations or backend requests', async () => {
    const read = { id: 1, jsonrpc: '2.0', method: 'eth_getBalance', params: [] };
    const simulation = { id: 1, jsonrpc: '2.0', method: 'simulateTransaction', params: [] };
    for (let i = 0; i < 2; i++) {
      await fetch(`http://127.0.0.1:${ports.ton}/refuse/api/v3/account`);
      await postJson(ports.evm, '/rpc-error', read);
      await postJson(ports.evm, '/v2', simulation);
      await postJson(ports.backend, '/swap/estimate', { from: 'ton' });
      await fetch(`http://127.0.0.1:${ports.backend}/utils/get-config`);
    }

    assert.equal(upstreamRequests.length, 10);
  });

  it('does not cache fee estimates', async () => {
    for (let i = 0; i < 2; i++) {
      await postJson(ports.evm, '/v2', { id: 1, jsonrpc: '2.0', method: 'eth_estimateGas', params: [] });
      await postJson(ports.ton, '/api/v2/jsonRPC', { id: 1, jsonrpc: '2.0', method: 'estimateFee', params: {} });
      await fetch(`http://127.0.0.1:${ports.ton}/api/v2/estimatefee/1`);
    }

    assert.equal(upstreamRequests.length, 6);
  });

  it('shares an answer stamped with its snapshot time only with requests in flight', async () => {
    const get = () => fetch(`http://127.0.0.1:${ports.evm}/slow/snapshot/positions`);

    const statuses = (await Promise.all([get(), get()])).map((response) => response.status);
    assert.deepEqual(statuses, [200, 200]);
    assert.equal(upstreamRequests.length, 1);

    await get();
    assert.equal(upstreamRequests.length, 2);
  });

  it('does not cache a batch with a send, which is intercepted every time', async () => {
    const signer = Wallet.createRandom();
    const raw = await signer.signTransaction({
      to: signer.address, value: 1n, chainId: 1, nonce: 0, gasLimit: 21000, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n,
    });
    const batch = [
      { id: 1, jsonrpc: '2.0', method: 'eth_chainId' },
      { id: 2, jsonrpc: '2.0', method: 'eth_sendRawTransaction', params: [raw] },
    ];

    await postJson(ports.evm, '/v2', batch);
    await postJson(ports.evm, '/v2', batch);

    assert.equal(upstreamRequests.length, 2);
    assert.equal(guard.broadcasts.filter((broadcast) => broadcast.chain === 'evm').length, 2);
  });

  it('retries a rate-limited read once for all requests waiting for it', async () => {
    const get = () => fetch(`http://127.0.0.1:${ports.ton}/rate-limited?times=2&shared=1`);

    const statuses = (await Promise.all([get(), get(), get()])).map((response) => response.status);

    assert.deepEqual(statuses, [200, 200, 200]);
    assert.equal(upstreamRequests.length, 3);
  });

  it('gives a cached answer the CORS headers of the local app that asked', async () => {
    const origin = 'http://localhost:4180';
    const get = () => fetch(`http://127.0.0.1:${ports.ton}/api/v3/walletStates?cors=1`, { headers: { origin } });

    const fetched = await get();
    const cached = await get();

    assert.equal(upstreamRequests.length, 1);
    assert.equal(fetched.headers.get('access-control-allow-origin'), origin);
    assert.equal(cached.headers.get('access-control-allow-origin'), origin);
    assert.equal(cached.headers.get('access-control-expose-headers'), UPSTREAM_EXPOSED_HEADERS);
  });
});

describe('broadcastGuard mainnet pass', () => {
  const keyPair = keyPairFromSeed(randomBytes(32));
  const w5 = WalletContractV5R1.create({ workchain: 0, publicKey: keyPair.publicKey });
  const v4 = WalletContractV4.create({ workchain: 0, publicKey: keyPair.publicKey });
  let upstream;
  let upstreamRequests;
  let guard;
  let w5Guard;

  before(async () => {
    upstream = await startFakeUpstream((request) => upstreamRequests.push(request));
    const start = (wallet, maxCount) => startBroadcastGuard({
      upstreams: [{ env: ['ton'], port: 0, target: `http://127.0.0.1:${upstream.address().port}`, chain: 'ton' }],
      controlPort: 0,
      passTon: getPassTonPolicy({
        BROADCAST_GUARD_PASS_TON_FROM: wallet.address.toString(),
        BROADCAST_GUARD_PASS_TON_MAX_NANOTON: toNano('2').toString(),
        BROADCAST_GUARD_PASS_TON_MAX_JETTON_UNITS: '5000000',
        BROADCAST_GUARD_PASS_TON_MAX_BURN_UNITS: '3000000000',
        BROADCAST_GUARD_PASS_TON_MAX_COUNT: String(maxCount),
      }),
    });
    w5Guard = await start(w5, 10);
    guard = await start(v4, 1);
  });

  after(async () => {
    await w5Guard.close();
    await guard.close();
    await new Promise((resolve) => upstream.close(resolve));
  });

  beforeEach(() => {
    upstreamRequests = [];
  });

  function buildWalletBoc(wallet, messages, sendMode = SendMode.PAY_GAS_SEPARATELY) {
    const body = wallet.createTransfer({ seqno: 1, secretKey: keyPair.secretKey, messages, sendMode });
    return beginCell().store(storeMessage(external({ to: wallet.address, body }))).endCell().toBoc().toString('base64');
  }

  function buildJettonBurnMessage(amount) {
    const burn = beginCell().storeUint(0x595f07bc, 32).storeUint(0, 64).storeCoins(amount).endCell();
    return internal({ to: TON_JETTON_WALLET, value: toNano('0.05'), body: burn });
  }

  function buildJettonMessage(amount, to = TON_JETTON_WALLET, value = toNano('0.05')) {
    const jettonTransfer = beginCell()
      .storeUint(0x0f8a7ea5, 32).storeUint(0, 64).storeCoins(amount)
      .storeAddress(TON_RECIPIENT).storeAddress(TON_WALLET).storeBit(false).storeCoins(1n).storeBit(false)
      .endCell();
    return internal({ to, value, body: jettonTransfer });
  }

  function sendBoc(port, boc) {
    return postJson(port, '/api/v2/jsonRPC', { id: 1, jsonrpc: '2.0', method: 'sendBocReturnHashNoError', params: { boc } });
  }

  it('refuses sends of the wallet beyond a limit, whole-balance modes and repeated messages', async () => {
    const port = w5Guard.ports[0];
    const transfer = internal({ to: TON_RECIPIENT, value: toNano('1.5'), bounce: false });

    const refusals = await Promise.all([
      sendBoc(port, buildWalletBoc(w5, [internal({ to: TON_RECIPIENT, value: toNano('2.5'), bounce: false })])),
      sendBoc(port, buildWalletBoc(w5, [internal({ to: TON_RECIPIENT, value: 0n, bounce: false })], SendMode.CARRY_ALL_REMAINING_BALANCE)),
      sendBoc(port, buildWalletBoc(w5, [transfer, transfer])),
      sendBoc(port, buildWalletBoc(w5, [buildJettonMessage(5_000_001n)])),
      sendBoc(port, buildWalletBoc(w5, [buildJettonBurnMessage(3_000_000_001n)])),
      sendBoc(port, buildWalletBoc(w5, [internal({
        to: TON_JETTON_WALLET, value: toNano('0.05'), body: beginCell().storeUint(0x0f8a7ea5, 32).storeUint(0, 16).endCell(),
      })])),
    ]);

    assert.ok(refusals.every((answer) => answer.error?.message === 'Blocked by the broadcast guard'));
    assert.equal(upstreamRequests.length, 0);
  });

  it('passes a send within the limits once per message and intercepts other wallets as usual', async () => {
    const port = w5Guard.ports[0];
    const boc = buildWalletBoc(w5, [internal({ to: TON_RECIPIENT, value: toNano('1.5'), bounce: false }), buildJettonMessage(5_000_000n)]);

    await sendBoc(port, boc);
    await sendBoc(port, boc);
    const otherWallet = await sendBoc(port, buildTonExternalBoc());

    assert.equal(otherWallet.result['@type'], 'raw.extMessageInfo');
    assert.deepEqual(upstreamRequests.map(({ body }) => body), [1, 2].map(() => ({
      jsonrpc: '2.0', id: 1, method: 'sendBocReturnHashNoError', params: { boc },
    })));
    const broadcasts = await (await fetch(`http://127.0.0.1:${w5Guard.controlPort}/broadcasts`)).json();
    assert.equal(broadcasts.filter(({ details }) => details.isPassed).length, 2);
  });

  it('counts a transfer to the STON.fi v1 pTON wallet as TON, within the TON the message carries', async () => {
    const port = w5Guard.ports[0];
    const swapsFromTon = [
      buildWalletBoc(w5, [buildJettonMessage(toNano('0.5'), STON_V1_PTON_WALLET, toNano('0.8'))]),
      buildWalletBoc(w5, [buildJettonMessage(toNano('0.6'), STON_V1_PTON_WALLET, toNano('0.6'))]),
      buildWalletBoc(w5, [
        buildJettonMessage(toNano('0.7'), STON_V1_PTON_WALLET, toNano('0.75')), buildJettonMessage(5_000_000n),
      ]),
    ];

    const refusals = await Promise.all([
      sendBoc(port, buildWalletBoc(w5, [buildJettonMessage(toNano('0.5') + 1n, STON_V1_PTON_WALLET, toNano('0.5'))])),
      sendBoc(port, buildWalletBoc(w5, [buildJettonMessage(toNano('0.5'), TON_JETTON_WALLET, toNano('0.8'))])),
      sendBoc(port, buildWalletBoc(w5, [
        buildJettonMessage(toNano('0.7'), STON_V1_PTON_WALLET, toNano('0.75')), buildJettonMessage(5_000_001n),
      ])),
    ]);
    for (const boc of swapsFromTon) await sendBoc(port, boc);

    assert.ok(refusals.every((answer) => answer.error?.message === 'Blocked by the broadcast guard'));
    assert.deepEqual(upstreamRequests.map(({ body }) => body.params.boc), swapsFromTon);
  });

  it('forwards only the checked message of a v4 REST send and refuses sends over the count', async () => {
    const port = guard.ports[0];
    const boc = buildWalletBoc(v4, [internal({ to: TON_RECIPIENT, value: toNano('1'), bounce: false })]);
    const other = buildWalletBoc(v4, [internal({ to: TON_RECIPIENT, value: toNano('8'), bounce: false })]);

    await postJson(port, '/v2/blockchain/message?extra=1', { boc, batch: [other] });
    const overCount = await postJson(port, '/v2/blockchain/message', {
      boc: buildWalletBoc(v4, [internal({ to: TON_RECIPIENT, value: toNano('0.5'), bounce: false })]),
    });

    assert.deepEqual(upstreamRequests, [{ path: '/v2/blockchain/message', body: { boc } }]);
    assert.equal(overCount.error, 'Blocked by the broadcast guard');
  });

  it('passes the wallet a case sets once, and nothing before it is set', async () => {
    const pending = await startBroadcastGuard({
      upstreams: [{ env: ['ton'], port: 0, target: `http://127.0.0.1:${upstream.address().port}`, chain: 'ton' }],
      controlPort: 0,
      passTon: getPassTonPolicy({
        BROADCAST_GUARD_PASS_TON: '1',
        BROADCAST_GUARD_PASS_TON_MAX_NANOTON: toNano('2').toString(),
        BROADCAST_GUARD_PASS_TON_MAX_COUNT: '2',
      }),
    });
    const setWallet = (address) => fetch(`http://127.0.0.1:${pending.controlPort}/pass`, {
      method: 'POST', body: JSON.stringify({ from: address.toString() }),
    });
    try {
      const transfer = () => buildWalletBoc(w5, [internal({ to: TON_RECIPIENT, value: toNano('1'), bounce: false })]);

      const beforeSet = await sendBoc(pending.ports[0], transfer());
      assert.equal(beforeSet.result['@type'], 'raw.extMessageInfo');
      assert.equal(upstreamRequests.length, 0);

      assert.equal((await setWallet(w5.address)).status, 200);
      assert.equal((await setWallet(v4.address)).status, 409);
      await sendBoc(pending.ports[0], transfer());
      assert.equal(upstreamRequests.length, 1);
    } finally {
      await pending.close();
    }
  });

  it('decides as in pass mode but sends nothing when dry', async () => {
    const dry = await startBroadcastGuard({
      upstreams: [{ env: ['ton'], port: 0, target: `http://127.0.0.1:${upstream.address().port}`, chain: 'ton' }],
      controlPort: 0,
      passTon: getPassTonPolicy({
        BROADCAST_GUARD_PASS_TON_FROM: w5.address.toString(),
        BROADCAST_GUARD_PASS_TON_DRY: '1',
        BROADCAST_GUARD_PASS_TON_MAX_NANOTON: toNano('2').toString(),
        BROADCAST_GUARD_PASS_TON_MAX_COUNT: '1',
      }),
    });
    try {
      const transfer = (value) => buildWalletBoc(w5, [internal({ to: TON_RECIPIENT, value, bounce: false })]);

      const boc = transfer(toNano('1'));

      const within = await sendBoc(dry.ports[0], boc);
      const resent = await postJson(dry.ports[0], '/api/v2/sendBoc', { boc });
      const resentToTonapi = await postJson(dry.ports[0], '/v2/blockchain/message', { boc });
      const overCount = await sendBoc(dry.ports[0], transfer(toNano('0.5')));

      assert.equal(within.result['@type'], 'raw.extMessageInfo');
      assert.ok(resent.message_hash && resentToTonapi.message_hash);
      assert.equal(overCount.error?.message, 'Blocked by the broadcast guard');
      assert.equal(upstreamRequests.length, 0);
      const broadcasts = await (await fetch(`http://127.0.0.1:${dry.controlPort}/broadcasts`)).json();
      assert.deepEqual(broadcasts.map(({ details }) => [Boolean(details.isPassed), Boolean(details.isDry)]), [
        [true, true], [true, true], [true, true], [false, false],
      ]);
      assert.equal((await (await fetch(`http://127.0.0.1:${dry.controlPort}/pass`)).json()).isDry, true);
    } finally {
      await dry.close();
    }
  });

  it('passes nothing without a wallet and refuses incomplete limits', () => {
    assert.equal(getPassTonPolicy({}), undefined);
    assert.equal(getPassTonPolicy({ BROADCAST_GUARD_PASS_TON: '0' }), undefined);
    assert.throws(() => getPassTonPolicy({ BROADCAST_GUARD_PASS_TON_FROM: TON_WALLET.toString() }), /MAX_COUNT/);
    assert.throws(() => getPassTonPolicy({
      BROADCAST_GUARD_PASS_TON_FROM: TON_WALLET.toString(), BROADCAST_GUARD_PASS_TON_MAX_COUNT: '1',
    }), /MAX_NANOTON/);
  });
});

describe('broadcastGuard failures', () => {
  const keyPair = keyPairFromSeed(randomBytes(32));
  const w5 = WalletContractV5R1.create({ workchain: 0, publicKey: keyPair.publicKey });
  const slowDelayMs = 300;
  const caseComment = 'e2e-failing';
  let upstream;
  let upstreamRequests;
  let guard;

  before(async () => {
    upstream = await startFakeUpstream((request) => upstreamRequests.push(request));
    guard = await startBroadcastGuard({
      upstreams: [{ env: ['ton'], port: 0, target: `http://127.0.0.1:${upstream.address().port}`, chain: 'ton' }],
      controlPort: 0,
      passTon: getPassTonPolicy({
        BROADCAST_GUARD_PASS_TON_FROM: w5.address.toString(),
        BROADCAST_GUARD_PASS_TON_MAX_NANOTON: toNano('2').toString(),
        BROADCAST_GUARD_PASS_TON_MAX_COUNT: '10',
      }),
    });
  });

  after(async () => {
    await guard.close();
    await new Promise((resolve) => upstream.close(resolve));
  });

  beforeEach(async () => {
    upstreamRequests = [];
    await fetch(`http://127.0.0.1:${guard.controlPort}/broadcasts`, { method: 'DELETE' });
    await fetch(`http://127.0.0.1:${guard.controlPort}/failure`, { method: 'DELETE' });
  });

  it('drops the connection of an offline broadcast and records it', async () => {
    await setFailure({ comment: caseComment, mode: 'offline' });

    await assert.rejects(sendBoc(buildCommentBoc(caseComment)));

    const [broadcast] = await getBroadcasts();
    assert.equal(broadcast.details.failure, 'offline');
    assert.equal(upstreamRequests.length, 0);
  });

  it('fails only the broadcasts that carry the comment of a failure', async () => {
    await setFailure({ comment: caseComment, mode: 'offline' });

    const other = await sendBoc(buildCommentBoc('another case'));
    const plain = await sendBoc(buildTonExternalBoc());

    assert.equal(other.result['@type'], 'raw.extMessageInfo');
    assert.equal(plain.result['@type'], 'raw.extMessageInfo');
    assert.deepEqual((await getBroadcasts()).map(({ details }) => details.failure), [undefined, undefined]);
  });

  it('answers HTTP 503 to a failing broadcast of every send form', async () => {
    await setFailure({ comment: caseComment, mode: 'error' });

    const rpc = await fetch(`http://127.0.0.1:${guard.ports[0]}/api/v2/jsonRPC`, {
      method: 'POST',
      body: JSON.stringify([
        { id: 1, jsonrpc: '2.0', method: 'sendBoc', params: { boc: buildCommentBoc(caseComment) } },
        { id: 2, jsonrpc: '2.0', method: 'sendBoc', params: { boc: buildCommentBoc(caseComment) } },
      ]),
    });
    const rest = await fetch(`http://127.0.0.1:${guard.ports[0]}/api/v2/sendBoc`, {
      method: 'POST', body: JSON.stringify({ boc: buildCommentBoc(caseComment) }),
    });

    assert.deepEqual([rpc.status, rest.status], [503, 503]);
    assert.deepEqual(await rest.json(), { error: 'Failed by the broadcast guard' });
    assert.deepEqual((await getBroadcasts()).map(({ details }) => details.failure), ['error', 'error', 'error']);
    assert.equal(upstreamRequests.length, 0);
  });

  it('answers an expired broadcast as toncenter refuses a message past its valid_until', async () => {
    await setFailure({ comment: caseComment, mode: 'expired' });

    const rpc = await fetch(`http://127.0.0.1:${guard.ports[0]}/api/v2/jsonRPC`, {
      method: 'POST',
      body: JSON.stringify({
        id: 1, jsonrpc: '2.0', method: 'sendBocReturnHashNoError', params: { boc: buildCommentBoc(caseComment) },
      }),
    });

    assert.equal(rpc.status, 500);
    assert.match((await rpc.json()).error, /exitcode=136\D/);
    assert.deepEqual((await getBroadcasts()).map(({ details }) => details.failure), ['expired']);
    assert.equal(upstreamRequests.length, 0);
  });

  it('answers a seqno broadcast as toncenter refuses a message whose seqno is taken', async () => {
    await setFailure({ comment: caseComment, mode: 'seqno' });

    const rpc = await fetch(`http://127.0.0.1:${guard.ports[0]}/api/v2/jsonRPC`, {
      method: 'POST',
      body: JSON.stringify({
        id: 1, jsonrpc: '2.0', method: 'sendBocReturnHashNoError', params: { boc: buildCommentBoc(caseComment) },
      }),
    });

    assert.equal(rpc.status, 500);
    assert.match((await rpc.json()).error, /exitcode=33\D/);
    assert.deepEqual((await getBroadcasts()).map(({ details }) => details.failure), ['seqno']);
    assert.equal(upstreamRequests.length, 0);
  });

  it('answers a refused broadcast with HTTP 400 and the message of its failure', async () => {
    await setFailure({ comment: caseComment, mode: 'refused', message: 'Message is too large' });

    const rpc = await fetch(`http://127.0.0.1:${guard.ports[0]}/api/v2/jsonRPC`, {
      method: 'POST',
      body: JSON.stringify({
        id: 1, jsonrpc: '2.0', method: 'sendBocReturnHashNoError', params: { boc: buildCommentBoc(caseComment) },
      }),
    });

    assert.equal(rpc.status, 400);
    assert.equal((await rpc.json()).error, 'Message is too large');
    assert.deepEqual((await getBroadcasts()).map(({ details }) => details.failure), ['refused']);
    assert.equal(upstreamRequests.length, 0);
  });

  it('holds the usual answer of a slow broadcast and survives a client that gives up', async () => {
    await setFailure({ comment: caseComment, mode: 'slow', delayMs: slowDelayMs });

    const abandoned = fetch(`http://127.0.0.1:${guard.ports[0]}/api/v2/jsonRPC`, {
      method: 'POST',
      body: JSON.stringify({
        id: 1, jsonrpc: '2.0', method: 'sendBocReturnHashNoError', params: { boc: buildCommentBoc(caseComment) },
      }),
      signal: AbortSignal.timeout(slowDelayMs / 3),
    }).then(() => 'answered', () => 'gave up');
    const startedAt = Date.now();
    const answer = await sendBoc(buildCommentBoc(caseComment));

    assert.equal(await abandoned, 'gave up');
    assert.ok(Date.now() - startedAt >= slowDelayMs - 10);
    assert.equal(answer.result['@type'], 'raw.extMessageInfo');
    assert.deepEqual((await getBroadcasts()).map(({ details }) => details.failure), ['slow', 'slow']);
  });

  it('keeps the failure of a broadcast in flight when the failure is cleared', async () => {
    await setFailure({ comment: caseComment, mode: 'slow', delayMs: slowDelayMs });

    const startedAt = Date.now();
    const answer = sendBoc(buildCommentBoc(caseComment));
    await waitForBroadcasts(1);
    await fetch(`http://127.0.0.1:${guard.controlPort}/failure?comment=${caseComment}`, { method: 'DELETE' });

    assert.equal((await answer).result['@type'], 'raw.extMessageInfo');
    assert.ok(Date.now() - startedAt >= slowDelayMs - 10);
    assert.equal((await getBroadcasts())[0].details.failure, 'slow');
  });

  it('never passes a failing broadcast to mainnet', async () => {
    await setFailure({ comment: caseComment, mode: 'error' });
    const body = w5.createTransfer({
      seqno: 1,
      secretKey: keyPair.secretKey,
      messages: [internal({ to: TON_RECIPIENT, value: toNano('1'), bounce: false, body: caseComment })],
      sendMode: SendMode.PAY_GAS_SEPARATELY,
    });

    await sendBoc(beginCell().store(storeMessage(external({ to: w5.address, body }))).endCell().toBoc().toString('base64'));

    const [broadcast] = await getBroadcasts();
    assert.equal(broadcast.details.failure, 'error');
    assert.equal(broadcast.details.isPassed, undefined);
    assert.equal(upstreamRequests.length, 0);
  });

  it('keeps a passing send off mainnet when a failing one shares its batch', async () => {
    await setFailure({ comment: caseComment, mode: 'error' });
    const buildPassingBoc = (seqno, comment) => {
      const body = w5.createTransfer({
        seqno,
        secretKey: keyPair.secretKey,
        messages: [internal({ to: TON_RECIPIENT, value: toNano('1'), bounce: false, body: comment })],
        sendMode: SendMode.PAY_GAS_SEPARATELY,
      });
      return beginCell().store(storeMessage(external({ to: w5.address, body }))).endCell().toBoc().toString('base64');
    };

    const response = await fetch(`http://127.0.0.1:${guard.ports[0]}/api/v2/jsonRPC`, {
      method: 'POST',
      body: JSON.stringify([
        { id: 1, jsonrpc: '2.0', method: 'sendBoc', params: { boc: buildPassingBoc(1, 'another case') } },
        { id: 2, jsonrpc: '2.0', method: 'sendBoc', params: { boc: buildPassingBoc(2, caseComment) } },
      ]),
    });

    // A forward of the rest would arrive after the answer, so the check waits for it
    await new Promise((resolve) => { setTimeout(resolve, 200); });

    assert.equal(response.status, 503);
    assert.equal(upstreamRequests.length, 0);
    // The send beside the failed one is recorded as held back, so `/broadcasts` never shows it on mainnet
    const recorded = await getBroadcasts();
    assert.deepEqual(recorded.map(({ details }) => [details.isPassed, details.failure]), [[undefined, 'error'], [undefined, undefined]]);
  });

  it('forwards reads during a failure and lets a failure lapse after its ttlMs', async () => {
    await setFailure({ comment: caseComment, mode: 'offline', ttlMs: 50 });

    const read = await postJson(guard.ports[0], '/api/v2/jsonRPC', { id: 1, jsonrpc: '2.0', method: 'getAddressBalance' });
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    const send = await sendBoc(buildCommentBoc(caseComment));

    assert.deepEqual(read, { echo: { id: 1, jsonrpc: '2.0', method: 'getAddressBalance' } });
    assert.equal(send.result['@type'], 'raw.extMessageInfo');
    assert.deepEqual(await (await fetch(`http://127.0.0.1:${guard.controlPort}/failure`)).json(), []);
  });

  it('replaces the failure of a comment and clears only the one named', async () => {
    await setFailure({ comment: caseComment, mode: 'offline' });
    await setFailure({ comment: caseComment, mode: 'error' });
    await setFailure({ comment: 'another case', mode: 'offline' });
    await fetch(`http://127.0.0.1:${guard.controlPort}/failure?comment=another%20case`, { method: 'DELETE' });

    const listed = await (await fetch(`http://127.0.0.1:${guard.controlPort}/failure`)).json();
    assert.deepEqual(listed.map(({ comment, mode }) => [comment, mode]), [[caseComment, 'error']]);
  });

  it('rejects a failure without a comment, an unknown mode, a refusal without a message and a delay setTimeout cannot keep', async () => {
    const statuses = await Promise.all([
      { mode: 'offline' },
      { comment: caseComment, mode: 'down' },
      { comment: caseComment, mode: 'slow' },
      { comment: caseComment, mode: 'slow', delayMs: 2 ** 31 },
      { comment: caseComment, mode: 'offline', ttlMs: 2 ** 31 },
      { comment: caseComment, mode: 'refused' },
    ].map(async (failure) => (await setFailure(failure)).status));

    assert.deepEqual(statuses, [400, 400, 400, 400, 400, 400]);
  });

  function buildCommentBoc(text) {
    return buildTonExternalBoc(internal({ to: TON_RECIPIENT, value: toNano('1.5'), bounce: false, body: text }));
  }

  function setFailure(failure) {
    return fetch(`http://127.0.0.1:${guard.controlPort}/failure`, { method: 'PUT', body: JSON.stringify(failure) });
  }

  function sendBoc(boc) {
    return postJson(guard.ports[0], '/api/v2/jsonRPC', { id: 1, jsonrpc: '2.0', method: 'sendBocReturnHashNoError', params: { boc } });
  }

  async function getBroadcasts() {
    return (await fetch(`http://127.0.0.1:${guard.controlPort}/broadcasts?chain=ton`)).json();
  }

  async function waitForBroadcasts(count) {
    while ((await getBroadcasts()).length < count) {
      await new Promise((resolve) => { setTimeout(resolve, 10); });
    }
  }
});

describe('broadcastGuard upstreams', () => {
  const getBackendTarget = (env) => getDefaultUpstreams(env).find(({ chain }) => chain === 'backend').target;

  it('forwards the backend to beta unless another one is set', () => {
    assert.equal(getBackendTarget({}), 'https://api-beta.mytonwallet.org');
    assert.equal(getBackendTarget({ BROADCAST_GUARD_BACKEND_URL: 'https://backend.test' }), 'https://backend.test');
  });

  it('points a build at the guard for the Hyperliquid and addon reads, so fixtures can show their states', () => {
    const lines = execFileSync(process.execPath, [GUARD_SCRIPT, '--env'], { encoding: 'utf8' }).trim().split('\n');
    const upstreams = getDefaultUpstreams({});
    const getPort = (chain) => upstreams.find((upstream) => upstream.chain === chain).port;

    assert.ok(lines.includes(`HYPERLIQUID_INFO_URL=http://127.0.0.1:${getPort('hyperliquid')}/info`), lines.join('\n'));
    for (const { env, port, envPath } of getAddonBuildConfigs().flatMap(({ broadcastGuard }) => broadcastGuard?.upstreams ?? [])) {
      assert.ok(lines.includes(`${env[0]}=http://127.0.0.1:${port}${envPath ?? ''}`), lines.join('\n'));
    }
    assert.equal(new Set(upstreams.map(({ port }) => port)).size, upstreams.length);
  });

  it('sets only addresses the app takes from its environment', () => {
    const config = CONFIG_FILES.map((file) => fs.readFileSync(file, 'utf8')).join('\n');

    for (const name of getDefaultUpstreams({}).flatMap((upstream) => upstream.env)) {
      assert.match(config, new RegExp(`process\\.env\\.${name}\\b`), name);
    }
  });

  it('leaves no address src/config.ts hard-codes outside the guard, but the ones it names with a reason', () => {
    const hardCoded = CONFIG_FILES.flatMap((file) => [...fs.readFileSync(file, 'utf8').matchAll(HARD_CODED_ADDRESS)])
      .map(([, name]) => name);

    assert.deepEqual(hardCoded.filter((name) => !Object.hasOwn(UNGUARDED_ADDRESSES, name)), []);
    // A name that no longer hard-codes an address leaves the list
    assert.deepEqual(Object.keys(UNGUARDED_ADDRESSES).filter((name) => !hardCoded.includes(name)), []);
  });
});

describe('broadcastGuard emulation', () => {
  let emulator;
  let emulatorRequests;
  let emulatedTransactions;
  let emulatorRedirect;
  let emulatorRateLimits;
  let guard;

  before(async () => {
    emulator = await startFakeEmulator((request) => {
      emulatorRequests.push(request);
      if (emulatorRateLimits > 0) {
        emulatorRateLimits--;
        return { status: 429 };
      }
      return emulatorRedirect ? { redirect: emulatorRedirect } : { transactions: emulatedTransactions };
    });
    guard = await startBroadcastGuard({
      upstreams: [{ env: ['ton'], port: 0, target: 'http://127.0.0.1:1', chain: 'ton' }],
      controlPort: 0,
      tonEmulatorUrl: `http://127.0.0.1:${emulator.address().port}`,
    });
  });

  after(async () => {
    await guard.close();
    await new Promise((resolve) => emulator.close(resolve));
  });

  beforeEach(async () => {
    emulatorRequests = [];
    emulatorRedirect = undefined;
    emulatorRateLimits = 0;
    await fetch(`http://127.0.0.1:${guard.controlPort}/broadcasts`, { method: 'DELETE' });
  });

  it('emulates an intercepted TON send with its signature checked', async () => {
    emulatedTransactions = {
      a: buildEmulatedTransaction(TON_WALLET, 2, { aborted: false, exitCode: 0 }),
      b: buildEmulatedTransaction(TON_RECIPIENT, 3, { aborted: false, exitCode: 0 }),
    };
    const boc = await sendTon();

    const [broadcast] = await getEmulatedBroadcasts();

    assert.deepEqual(emulatorRequests.map((request) => [request.path, request.body.boc, request.body.ignore_chksig]), [
      ['/api/emulate/v1/emulateTrace', boc, false],
    ]);
    assert.equal(broadcast.emulation.isAccepted, true);
    assert.equal(broadcast.emulation.totalFees, '200');
    assert.match(await (await fetch(`http://127.0.0.1:${guard.controlPort}/`)).text(), /accepted/);
  });

  it('reports a transaction the chain would abort', async () => {
    emulatedTransactions = { a: buildEmulatedTransaction(TON_WALLET, 2, { aborted: true, exitCode: 35 }) };
    await sendTon();

    const [broadcast] = await getEmulatedBroadcasts();

    assert.equal(broadcast.emulation.isAccepted, false);
    assert.equal(broadcast.emulation.error, `${TON_WALLET.toRawString()} aborted, exit code 35`);
  });

  it('emulates again after a rate limit', async () => {
    emulatedTransactions = { a: buildEmulatedTransaction(TON_WALLET, 2, { aborted: false, exitCode: 0 }) };
    emulatorRateLimits = 1;
    await sendTon();

    const [broadcast] = await getEmulatedBroadcasts();

    assert.equal(broadcast.emulation.isAccepted, true);
    assert.equal(broadcast.emulation.error, undefined);
    assert.equal(emulatorRequests.length, 2);
  });

  it('outlasts a longer rate limit burst than a read does', async () => {
    emulatedTransactions = { a: buildEmulatedTransaction(TON_WALLET, 2, { aborted: false, exitCode: 0 }) };
    emulatorRateLimits = 4;
    await sendTon();

    const [broadcast] = await getEmulatedBroadcasts();

    assert.equal(broadcast.emulation.isAccepted, true);
    assert.equal(emulatorRequests.length, 5);
  });

  it('does not follow a redirect with the signed message', async () => {
    emulatorRedirect = `http://127.0.0.1:${emulator.address().port}/elsewhere`;
    await sendTon();

    const [broadcast] = await getEmulatedBroadcasts();

    assert.equal(broadcast.emulation.isAccepted, false);
    assert.match(broadcast.emulation.error, /redirect/);
    assert.equal(emulatorRequests.length, 1);
  });

  it('escapes the emulator answer on the control page', async () => {
    emulatedTransactions = { a: { ...buildEmulatedTransaction(TON_WALLET, 2, { aborted: false, exitCode: 0 }), account: '<img src=x>' } };
    await sendTon();
    await getEmulatedBroadcasts();

    const page = await (await fetch(`http://127.0.0.1:${guard.controlPort}/`)).text();

    assert.doesNotMatch(page, /<img/);
  });

  async function sendTon() {
    const boc = buildTonExternalBoc();
    await postJson(guard.ports[0], '/api/v2/jsonRPC', { id: 1, jsonrpc: '2.0', method: 'sendBoc', params: { boc } });
    return boc;
  }

  async function getEmulatedBroadcasts() {
    return (await fetch(`http://127.0.0.1:${guard.controlPort}/broadcasts?chain=ton&emulated=1`)).json();
  }
});

function buildEmulatedTransaction(account, lt, { aborted, exitCode }) {
  return {
    account: account.toRawString(),
    lt: String(lt),
    total_fees: '100',
    description: { aborted, compute_ph: { skipped: false, success: !aborted, exit_code: exitCode } },
  };
}

function startFakeEmulator(answer) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        const response = answer({ path: req.url, body: JSON.parse(Buffer.concat(chunks).toString()) });
        if (response.redirect) {
          res.writeHead(307, { location: response.redirect });
          res.end();
          return;
        }
        if (response.status === 429) {
          res.writeHead(429, { 'content-type': 'application/json', 'retry-after': '0' });
          res.end(JSON.stringify({ error: 'Ratelimit exceed' }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(response));
      });
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}
