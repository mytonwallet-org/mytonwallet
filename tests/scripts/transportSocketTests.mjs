import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';

import { startBroadcastGuard } from './broadcastGuard.mjs';
import { acceptWebSocket } from './transportSocket.mjs';

const ENGINE_OPEN = '0{"sid":"engine-session","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}';
const WALLET = 'UQDYzZmfsrGzhObKJUw4gzdeIxEai3jAFbiGKGwxvxHinf4K';
const UNANSWERED_ACCOUNT = '0-unanswered';
const NO_SNAPSHOT_ACCOUNT = '0-no-snapshot';

describe('broadcastGuard transport socket', () => {
  let backend;
  let backendHandshakes;
  let guard;

  before(async () => {
    backend = await startFakeBackend((handshake) => backendHandshakes.push(handshake));
    guard = await startBroadcastGuard({
      upstreams: [{ env: ['backend'], port: 0, target: `http://127.0.0.1:${backend.address().port}`, chain: 'backend' }],
      controlPort: 0,
    });
  });

  after(async () => {
    await guard.close();
    await new Promise((resolve) => backend.close(resolve));
  });

  beforeEach(() => {
    backendHandshakes = [];
  });

  it('relays the transport socket of the app to the backend as a test build, with the headers the backend reads', async () => {
    const app = await openAppSocket(guard.ports[0], '/transport/?EIO=4&transport=websocket&name=MyWallet&env=production');

    assert.equal(await app.next(), ENGINE_OPEN);
    app.send('40{"version":1}');
    assert.equal(await app.next(), '40{"sid":"socket-session"}');
    app.send(`421["rpc",{"method":"getWalletBalance","params":{"network":"mainnet","chain":"ton","address":"${WALLET}"}}]`);
    assert.equal(await app.next(), '431[{"ok":true,"result":{"$bigint":"5"}}]');
    app.close();

    assert.deepEqual(backendHandshakes, [{
      url: '/transport/?EIO=4&transport=websocket&name=MyWallet&env=e2e',
      origin: 'http://localhost:4321',
    }]);
  });

  it('relays the testnet transport socket too', async () => {
    const app = await openAppSocket(guard.ports[0], '/testnet/transport/?EIO=4&transport=websocket');

    assert.equal(await app.next(), ENGINE_OPEN);
    app.close();

    assert.deepEqual(backendHandshakes.map(({ url }) => url), ['/testnet/transport/?EIO=4&transport=websocket&env=e2e']);
  });

  it('upgrades no other path of the backend', async () => {
    await assert.rejects(openAppSocket(guard.ports[0], '/socket/?EIO=4&transport=websocket'));

    assert.deepEqual(backendHandshakes, []);
  });
});

describe('broadcastGuard Hyperliquid socket', () => {
  let hyperliquid;
  let guard;

  before(async () => {
    hyperliquid = await startFakeHyperliquid();
    guard = await startBroadcastGuard({
      upstreams: [{
        env: ['hyperliquid'], port: 0, target: `http://127.0.0.1:${hyperliquid.server.address().port}`, chain: 'hyperliquid',
      }],
      controlPort: 0,
    });
  });

  after(async () => {
    await guard.close();
    await new Promise((resolve) => hyperliquid.server.close(resolve));
  });

  beforeEach(() => {
    hyperliquid.received.length = 0;
    guard.broadcasts.length = 0;
  });

  it('relays the subscriptions and pings of the app, and what Hyperliquid pushes', async () => {
    const app = await openAppSocket(guard.ports[0], '/ws');
    const subscribe = '{"method":"subscribe","subscription":{"type":"l2Book","coin":"BTC","fast":true}}';

    app.send(subscribe);
    assert.equal(await app.next(), '{"channel":"subscriptionResponse"}');
    app.send('{"method":"ping"}');
    assert.equal(await app.next(), '{"channel":"pong"}');
    app.send('{"method":"unsubscribe","subscription":{"type":"l2Book","coin":"BTC","fast":true}}');
    assert.equal(await app.next(), '{"channel":"subscriptionResponse"}');
    app.close();

    assert.equal(hyperliquid.received[0], subscribe);
    assert.equal(hyperliquid.received.length, 3);
    assert.deepEqual(guard.broadcasts, []);
  });

  it('relays only the method and subscription it checked', async () => {
    const app = await openAppSocket(guard.ports[0], '/ws');

    app.send('{"method":"post","request":{"type":"action"},"method":"ping"}');
    assert.equal(await app.next(), '{"channel":"pong"}');
    app.close();

    assert.deepEqual(hyperliquid.received, ['{"method":"ping"}']);
    assert.deepEqual(guard.broadcasts, []);
  });

  it('drops a signed action, any other text and a binary frame of the app, and records each text', async () => {
    const app = await openAppSocket(guard.ports[0], '/ws');

    app.send('{"method":"post","id":1,"request":{"type":"action","payload":{"action":{"type":"order"}}}}');
    app.send('[{"method":"ping"}]');
    app.send('{"method":"subscribe"}');
    app.send('not json');
    app.sendBinary(new TextEncoder().encode('{"method":"post"}'));
    app.send('{"method":"ping"}');
    assert.equal(await app.next(), '{"channel":"pong"}');
    app.close();

    assert.deepEqual(hyperliquid.received, ['{"method":"ping"}']);
    assert.deepEqual(
      guard.broadcasts.map(({ chain, details }) => [chain, details]),
      Array(4).fill(['hyperliquid', { isBlocked: true, method: 'WS', path: '/ws' }]),
    );
  });

  it('upgrades no other path of Hyperliquid', async () => {
    await assert.rejects(openAppSocket(guard.ports[0], '/exchange'));

    assert.deepEqual(hyperliquid.received, []);
  });
});

describe('broadcastGuard transport fixtures', () => {
  const OTHER_WALLET = 'UQOtherWalletOtherWalletOtherWalletOtherWalletOtherW';
  const TRANSPORT_FIXTURES = [
    {
      chain: 'transport',
      subscribe: true,
      address: `^${WALLET}$`,
      body: {
        balancesByChain: {
          ton: {
            balances: { 'ton:native': { $bigint: '7000000000' } },
            tokens: {},
          },
        },
      },
    },
    {
      chain: 'transport',
      rpc: 'fetchActivitySlice',
      params: '"accountId":"0-mainnet"',
      body: { activities: [{ id: 'fixture-row' }], hasMore: false },
    },
    {
      chain: 'transport',
      event: 'ton:staking',
      address: `^${WALLET}$`,
      body: { states: [{ type: 'liquid' }], totalProfit: { $bigint: '9' }, shouldUseNominators: false },
    },
  ];
  let backend;
  let guard;

  before(async () => {
    backend = await startFakeBackend(() => undefined);
    guard = await startBroadcastGuard({
      upstreams: [{ env: ['backend'], port: 0, target: `http://127.0.0.1:${backend.address().port}`, chain: 'backend' }],
      controlPort: 0,
    });
  });

  after(async () => {
    await guard.close();
    await new Promise((resolve) => backend.close(resolve));
  });

  beforeEach(async () => {
    await setFixtures(TRANSPORT_FIXTURES);
  });

  it('shows the app the snapshot, the pages and the events the fixtures of its wallet set, and no push over them', async () => {
    const app = await openSubscribedApp(WALLET);

    const [snapshot, staking] = [JSON.parse(app.snapshot.slice(3))[0], await app.next()];
    assert.deepEqual(snapshot.initData.balancesByChain, TRANSPORT_FIXTURES[0].body.balancesByChain);
    // The balance the backend pushes after the snapshot would replace the fixture's, so it is held back
    assert.equal(staking, `42${JSON.stringify(['ton:staking', { ...TRANSPORT_FIXTURES[2].body, accountId: '0-mainnet' }])}`);
    app.send('422["rpc",{"method":"fetchActivitySlice","params":{"accountId":"0-mainnet","limit":50}}]');
    assert.equal(await app.next(), '432[{"ok":true,"result":{"activities":[{"id":"fixture-row"}],"hasMore":false}}]');
    app.close();

    assert.deepEqual((await listFixtures()).map(({ matched }) => matched), [1, 1, 1]);
  });

  it('keeps the native coin the backend gives when a snapshot fixture names only the tokens of a chain', async () => {
    await setFixtures([{
      chain: 'transport',
      subscribe: true,
      body: { balancesByChain: { ton: { balances: { 'ton:EQToken': { $bigint: '3' } }, tokens: {} } } },
    }]);
    const app = await openSubscribedApp(WALLET);

    assert.deepEqual(JSON.parse(app.snapshot.slice(3))[0].initData.balancesByChain.ton.balances, {
      'ton:native': { $bigint: '1' },
      'ton:EQToken': { $bigint: '3' },
    });
    app.close();
  });

  it('keeps the tokens the backend gives when a snapshot fixture names only the native coin of a chain', async () => {
    await setFixtures([{
      chain: 'transport',
      subscribe: true,
      body: { balancesByChain: { ton: { balances: { 'ton:native': { $bigint: '9' } } } } },
    }]);
    const app = await openSubscribedApp(WALLET, { 'ton:EQReal': { $bigint: '4' } });

    assert.deepEqual(JSON.parse(app.snapshot.slice(3))[0].initData.balancesByChain.ton.balances, {
      'ton:EQReal': { $bigint: '4' },
      'ton:native': { $bigint: '9' },
    });
    app.close();
  });

  it('shows the app of another wallet what the backend sends', async () => {
    const app = await openSubscribedApp(OTHER_WALLET);

    assert.deepEqual(JSON.parse(app.snapshot.slice(3))[0].initData.balancesByChain, {
      ton: { balances: { 'ton:native': { $bigint: '1' } } },
    });
    assert.match(await app.next(), /^42\["balances"/);
    app.close();
  });

  it('answers each page of the history from the activities a fixture of the history holds', async () => {
    const swap = { id: 'swap', kind: 'swap', timestamp: 3000, from: 'ton:native', to: 'ton:EQToken' };
    const transfer = { id: 'transfer', kind: 'transaction', timestamp: 2000, tokenId: 'ton:native' };
    const older = { id: 'older', kind: 'transaction', timestamp: 1000, tokenId: 'ton:EQToken' };
    await setFixtures([{
      chain: 'transport', rpc: 'fetchActivitySlice', body: { activities: [swap, transfer, older], hasMore: false },
    }]);
    const app = await openSubscribedApp(WALLET);
    const readPage = async (id, params) => {
      app.send(`42${id}["rpc",${JSON.stringify({ method: 'fetchActivitySlice', params: { accountId: '0-mainnet', ...params } })}]`);
      let text;
      do text = await app.next(); while (!text.startsWith(`43${id}`));
      const { activities, hasMore } = JSON.parse(text.slice(2 + String(id).length))[0].result;
      return [activities.map((activity) => activity.id), hasMore];
    };

    assert.deepEqual(await readPage(5, { limit: 2 }), [['swap', 'transfer'], true]);
    assert.deepEqual(await readPage(6, { limit: 2, toTimestamp: 2000 }), [['older'], false]);
    assert.deepEqual(await readPage(7, { limit: 50, tokenId: 'ton:EQToken' }), [['swap', 'older'], false]);
    assert.deepEqual(await readPage(8, { limit: 50, fromTimestamp: 1000 }), [['swap', 'transfer'], false]);
    app.close();
  });

  it('merges a patch of an event into what it carries, a state of a list by its id', async () => {
    const liquid = { id: 'liquid', type: 'liquid', start: 1, end: 2 };
    await setFixtures([
      {
        chain: 'transport',
        event: 'ton:staking',
        body: { states: [liquid, { id: 'ethena', type: 'ethena' }], totalProfit: { $bigint: '9' } },
      },
      { chain: 'transport', event: 'ton:staking', patch: true, body: { states: [{ id: 'liquid', end: 3 }] } },
    ]);
    const app = await openSubscribedApp(OTHER_WALLET);

    await app.next();
    const [, staking] = JSON.parse((await app.next()).slice(2));
    assert.deepEqual(staking, {
      states: [{ ...liquid, end: 3 }, { id: 'ethena', type: 'ethena' }],
      totalProfit: { $bigint: '9' },
      accountId: '0-mainnet',
    });
    assert.deepEqual((await listFixtures()).map(({ matched }) => matched), [1, 1]);
    app.close();
  });

  it('sends the app right after the snapshot the event a fixture sends on a subscribe', async () => {
    const pending = { type: 'newActivities', chain: 'ton', activities: [], pendingActivities: [{ id: 'pending-row' }] };
    await setFixtures([
      // An earlier fixture of the same event, which the latest one replaces
      { chain: 'transport', event: 'activities', shouldSendOnSubscribe: true, body: { activities: [] } },
      { chain: 'transport', event: 'activities', shouldSendOnSubscribe: true, body: pending },
      { chain: 'transport', event: 'activities', patch: true, body: { chain: 'tron' } },
    ]);
    const app = await openSubscribedApp(OTHER_WALLET);

    assert.equal(
      await app.next(),
      `42${JSON.stringify(['activities', { ...pending, accountId: '0-mainnet', chain: 'tron' }])}`,
    );
    assert.match(await app.next(), /^42\["balances"/);
    assert.deepEqual((await listFixtures()).map(({ matched }) => matched), [0, 1, 1]);
    app.close();
  });

  it('drops an event that a fixture drops', async () => {
    await setFixtures([{ chain: 'transport', event: 'balances', shouldDrop: true }]);
    const app = await openSubscribedApp(OTHER_WALLET);

    assert.match(await app.next(), /^42\["ton:staking"/);
    app.close();
  });

  it('lists the fixtures of the transport once the app subscribed, and those of the chains it no longer reads then',
    async () => {
      const legacy = { chain: 'backend', path: '^/staking/state', body: {}, mode: 'legacy' };
      await setFixtures([legacy, TRANSPORT_FIXTURES[1]]);
      assert.deepEqual((await listFixtures()).map(({ chain }) => chain), ['backend']);

      const app = await openSubscribedApp(WALLET);
      app.close();

      assert.deepEqual((await listFixtures()).map(({ chain }) => chain), ['transport']);
    });

  for (const accountId of [UNANSWERED_ACCOUNT, NO_SNAPSHOT_ACCOUNT]) {
    it(`lists the fixtures of the chains while the backend has given no snapshot to ${accountId}`, async () => {
      const legacy = { chain: 'backend', path: '^/staking/state', body: {}, mode: 'legacy' };
      await setFixtures([legacy, TRANSPORT_FIXTURES[1]]);
      const app = await openConnectedApp();
      const scope = { accountId, wallets: [{ chain: 'ton', address: WALLET }] };
      app.send(`421["subscribe",${JSON.stringify(scope)}]`);
      // The backend answers in order, so the answer to a later request follows the subscribe
      app.send('422["rpc",{"method":"fetchActivitySlice","params":{}}]');
      let text;
      do text = await app.next(); while (!text.startsWith('432'));
      app.close();

      assert.deepEqual((await listFixtures()).map(({ chain }) => chain), ['backend']);
    });
  }

  it('shows the fixtures of a scope only to the sockets that carry its cookie', async () => {
    await setFixtures([]);
    await addScopedFixtures('snapshot', [TRANSPORT_FIXTURES[0]]);
    const unscoped = await openSubscribedApp(WALLET);
    const otherScope = await openSubscribedApp(WALLET, undefined, 'other');
    const app = await openSubscribedApp(WALLET, undefined, 'snapshot');

    assert.deepEqual(readSnapshotBalances(unscoped), { 'ton:native': { $bigint: '1' } });
    assert.deepEqual(readSnapshotBalances(otherScope), { 'ton:native': { $bigint: '1' } });
    assert.deepEqual(readSnapshotBalances(app), { 'ton:native': { $bigint: '7000000000' } });
    for (const socket of [unscoped, otherScope, app]) socket.close();
  });

  it('shows a scoped socket the unscoped fixtures too, the latest of several matching winning', async () => {
    await addScopedFixtures('override', [{
      chain: 'transport',
      subscribe: true,
      body: { balancesByChain: { ton: { balances: { 'ton:native': { $bigint: '8' } }, tokens: {} } } },
    }]);
    const app = await openSubscribedApp(WALLET, undefined, 'override');

    assert.deepEqual(readSnapshotBalances(app), { 'ton:native': { $bigint: '8' } });
    app.send('422["rpc",{"method":"fetchActivitySlice","params":{"accountId":"0-mainnet","limit":50}}]');
    let text;
    do text = await app.next(); while (!text.startsWith('432'));
    assert.equal(text, '432[{"ok":true,"result":{"activities":[{"id":"fixture-row"}],"hasMore":false}}]');
    app.close();

    await fetch(`http://127.0.0.1:${guard.controlPort}/fixtures`, {
      method: 'POST', body: JSON.stringify([TRANSPORT_FIXTURES[0]]),
    });
    const later = await openSubscribedApp(WALLET, undefined, 'override');
    assert.deepEqual(readSnapshotBalances(later), { 'ton:native': { $bigint: '7000000000' } });
    later.close();
  });

  it('lists, replaces and removes the fixtures of a scope alone', async () => {
    await addScopedFixtures('kept', [TRANSPORT_FIXTURES[1]]);
    await addScopedFixtures('removed', [TRANSPORT_FIXTURES[1]]);
    await setFixtures([TRANSPORT_FIXTURES[2]]);
    const app = await openSubscribedApp(WALLET, undefined, 'kept');
    app.close();

    assert.equal((await listFixtures('kept')).length, 1);
    // Neither has a socket of its own scope subscribed since its fixtures came
    assert.deepEqual(await listFixtures('removed'), []);
    assert.deepEqual(await listFixtures(), []);
    const unscoped = await openSubscribedApp(WALLET);
    unscoped.close();
    assert.deepEqual((await listFixtures()).map(({ event }) => event), ['ton:staking']);
    await fetch(`http://127.0.0.1:${guard.controlPort}/fixtures?scope=removed`, { method: 'DELETE' });
    await fetch(`http://127.0.0.1:${guard.controlPort}/fixtures`, { method: 'DELETE' });
    const removed = await openSubscribedApp(WALLET, undefined, 'removed');
    removed.close();
    assert.deepEqual(await listFixtures('removed'), []);
    assert.equal((await listFixtures('kept')).length, 1);

    const replaced = { ...TRANSPORT_FIXTURES[2], body: { states: [] } };
    const response = await fetch(`http://127.0.0.1:${guard.controlPort}/fixtures?scope=kept`, {
      method: 'PUT', body: JSON.stringify([replaced]),
    });
    assert.equal(response.status, 200);
    const keptApp = await openSubscribedApp(WALLET, undefined, 'kept');
    keptApp.close();
    assert.deepEqual((await listFixtures('kept')).map(({ event }) => event), ['ton:staking']);
  });

  it('refuses a scope for a fixture other than of the transport, and a malformed scope', async () => {
    for (const [scope, fixture] of [
      ['chain', { chain: 'backend', path: '^/staking/state', body: {} }],
      ['', TRANSPORT_FIXTURES[1]],
      ['a b', TRANSPORT_FIXTURES[1]],
    ]) {
      const response = await fetch(
        `http://127.0.0.1:${guard.controlPort}/fixtures?scope=${encodeURIComponent(scope)}`,
        { method: 'POST', body: JSON.stringify([fixture]) },
      );
      assert.equal(response.status, 400, scope);
    }
  });

  it('refuses a fixture of the transport that sets no snapshot, RPC or event, or more than one', async () => {
    for (const fixture of [
      { chain: 'transport', body: {} },
      { chain: 'transport', subscribe: true, rpc: 'fetchActivitySlice', body: {} },
      { chain: 'transport', rpc: 'fetchActivitySlice', params: '(' },
      { chain: 'transport', event: 'activities', shouldSendOnSubscribe: true, shouldDrop: true },
    ]) {
      const response = await fetch(`http://127.0.0.1:${guard.controlPort}/fixtures`, {
        method: 'POST', body: JSON.stringify([fixture]),
      });
      assert.equal(response.status, 400, JSON.stringify(fixture));
    }
  });

  async function setFixtures(fixtures) {
    const response = await fetch(`http://127.0.0.1:${guard.controlPort}/fixtures`, {
      method: 'PUT', body: JSON.stringify(fixtures),
    });
    assert.equal(response.status, 200, await response.text());
  }

  async function addScopedFixtures(scope, fixtures) {
    const response = await fetch(`http://127.0.0.1:${guard.controlPort}/fixtures?scope=${scope}`, {
      method: 'POST', body: JSON.stringify(fixtures),
    });
    assert.equal(response.status, 200, await response.text());
  }

  async function listFixtures(scope) {
    return (await fetch(`http://127.0.0.1:${guard.controlPort}/fixtures${scope ? `?scope=${scope}` : ''}`)).json();
  }

  function readSnapshotBalances(app) {
    return JSON.parse(app.snapshot.slice(3))[0].initData.balancesByChain.ton.balances;
  }

  async function openConnectedApp(fixtureScope) {
    const app = await openAppSocket(
      guard.ports[0], '/transport/?EIO=4&transport=websocket', fixtureScope && `broadcast_guard_scope=${fixtureScope}`,
    );
    await app.next();
    app.send('40{"version":1}');
    await app.next();
    return app;
  }

  async function openSubscribedApp(address, backendTokens, fixtureScope) {
    const app = await openConnectedApp(fixtureScope);
    const scope = {
      accountId: '0-mainnet', wallets: [{ chain: 'ton', address }], ...(backendTokens && { backendTokens }),
    };
    app.send(`421["subscribe",${JSON.stringify(scope)}]`);
    return { ...app, snapshot: await app.next() };
  }
});

/**
 * A backend that speaks enough socket.io for the relay: it opens the session and connects the app, answers a subscribe
 * with a snapshot of one TON balance and then pushes a balance and a staking state, and answers an RPC with a balance.
 * It leaves a subscribe of `UNANSWERED_ACCOUNT` unanswered and answers one of `NO_SNAPSHOT_ACCOUNT` without a
 * snapshot.
 */
function startFakeBackend(onHandshake) {
  const server = http.createServer((req, res) => {
    res.writeHead(404);
    res.end();
  });
  server.on('upgrade', (req, socket, head) => {
    onHandshake({ url: req.url, origin: req.headers.origin });
    const backendSocket = acceptWebSocket(req, socket, head, {
      onText: (text) => {
        if (text.startsWith('40')) {
          backendSocket.sendText('40{"sid":"socket-session"}');
          return;
        }
        const event = /^42(\d+)(\[.*\])$/s.exec(text);
        if (!event) return;
        const [name, payload] = JSON.parse(event[2]);
        if (name !== 'subscribe') {
          backendSocket.sendText(`43${event[1]}[{"ok":true,"result":{"$bigint":"5"}}]`);
          return;
        }
        const { accountId } = payload;
        if (accountId === UNANSWERED_ACCOUNT) return;
        if (accountId === NO_SNAPSHOT_ACCOUNT) {
          backendSocket.sendText(`43${event[1]}[{"ok":true}]`);
          return;
        }
        backendSocket.sendText(`43${event[1]}${JSON.stringify([{
          ok: true,
          initData: {
            accountId,
            balancesByChain: { ton: { balances: { 'ton:native': { $bigint: '1' }, ...payload.backendTokens } } },
            nftsByChain: {},
            activities: { activities: [], hasMore: false },
          },
        }])}`);
        backendSocket.sendText(`42${JSON.stringify(['balances', {
          type: 'updateBalances', accountId, chain: 'ton', balances: { 'ton:native': { $bigint: '2' } },
        }])}`);
        backendSocket.sendText(`42${JSON.stringify(['ton:staking', {
          accountId, states: [], totalProfit: { $bigint: '0' }, shouldUseNominators: false,
        }])}`);
      },
    });
    backendSocket?.sendText(ENGINE_OPEN);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

/** A Hyperliquid socket that answers a subscription or unsubscription and a ping, and keeps every message it gets */
function startFakeHyperliquid() {
  const received = [];
  const server = http.createServer((req, res) => {
    res.writeHead(404);
    res.end();
  });
  server.on('upgrade', (req, socket, head) => {
    const hyperliquidSocket = acceptWebSocket(req, socket, head, {
      onText: (text) => {
        received.push(text);
        const { method } = JSON.parse(text);
        hyperliquidSocket.sendText(method === 'ping' ? '{"channel":"pong"}' : '{"channel":"subscriptionResponse"}');
      },
      onBinary: (data) => received.push(data),
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({ server, received }));
  });
}

/** The socket of the app, as a browser opens it from a local page; `next` gives the texts it receives in order */
function openAppSocket(port, path, cookie) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`, {
      headers: { origin: 'http://localhost:4321', ...(cookie && { cookie }) },
    });
    const received = [];
    const waiters = [];
    socket.onmessage = ({ data }) => {
      const waiter = waiters.shift();
      if (waiter) waiter(String(data));
      else received.push(String(data));
    };
    socket.onerror = () => reject(new Error('The guard refused the socket'));
    socket.onopen = () => resolve({
      next: () => (received.length ? Promise.resolve(received.shift()) : new Promise((next) => waiters.push(next))),
      send: (text) => socket.send(text),
      sendBinary: (data) => socket.send(data),
      close: () => socket.close(),
    });
  });
}
