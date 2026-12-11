import crypto from 'node:crypto';

// The backend transport is a socket.io socket over WebSocket at `/transport`, and `/testnet/transport` for the testnet
const TRANSPORT_PATH = /^\/(?:testnet\/)?transport\/?(?:\?|$)/;
const WEBSOCKET_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
// What the backend reads of the app's handshake: the origin and agent for the client it serves, `X-App-*` for the app
const FORWARDED_HEADER = /^(?:origin|user-agent|x-app-[\w-]+)$/i;
const OPCODE = { continuation: 0, text: 1, binary: 2, close: 8, ping: 9, pong: 10 };

export function getIsTransportUpgrade(req) {
  return TRANSPORT_PATH.test(req.url) && req.headers.upgrade?.toLowerCase() === 'websocket';
}

/**
 * Takes over an upgrade request as the server side of a WebSocket: text frames come to `onText` as strings, binary
 * ones to `onBinary`, pings are answered, and a close from either side closes both. No extension is accepted, so the
 * frames come uncompressed.
 */
export function acceptWebSocket(req, socket, head, { onText, onBinary = () => undefined, onClose = () => undefined }) {
  const key = req.headers['sec-websocket-key'];
  if (!key || req.headers['sec-websocket-version'] !== '13') {
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    return undefined;
  }

  const accept = crypto.createHash('sha1').update(key + WEBSOCKET_GUID).digest('base64');
  socket.write([
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '',
    '',
  ].join('\r\n'));

  let isClosed = false;
  const close = () => {
    if (isClosed) return;
    isClosed = true;
    if (!socket.destroyed) socket.end(encodeFrame(OPCODE.close, Buffer.from([0x03, 0xe8])));
    onClose();
  };
  const read = createFrameReader((opcode, payload) => {
    if (opcode === OPCODE.text) onText(payload.toString('utf8'));
    else if (opcode === OPCODE.binary) onBinary(payload);
    else if (opcode === OPCODE.ping) socket.write(encodeFrame(OPCODE.pong, payload));
    else if (opcode === OPCODE.close) close();
  });
  socket.on('data', read);
  socket.on('close', close);
  socket.on('error', close);
  if (head?.length) read(head);

  return {
    sendText: (text) => {
      if (!isClosed) socket.write(encodeFrame(OPCODE.text, Buffer.from(text, 'utf8')));
    },
    sendBinary: (data) => {
      if (!isClosed) socket.write(encodeFrame(OPCODE.binary, Buffer.from(data)));
    },
    close,
  };
}

/**
 * Relays a transport socket of the app to the backend. Each text the app or the backend sends passes through
 * `rewriteAppText` or `rewriteBackendText`, which give the texts to send on in its place: none drops it. With
 * `shouldDropAppBinary`, the binary frames of the app are dropped. Returns a function that closes both sides.
 */
export function relayTransportSocket(req, socket, head, {
  target, rewriteAppText = (text) => [text], rewriteBackendText = (text) => [text], onError = () => undefined,
  shouldDropAppBinary = false,
}) {
  const url = new URL(req.url, target);
  url.protocol = url.protocol === 'http:' ? 'ws:' : 'wss:';
  const headers = Object.fromEntries(Object.entries(req.headers).filter(([name]) => FORWARDED_HEADER.test(name)));
  // Undici's WebSocket takes headers beside the standard constructor arguments
  const backend = new WebSocket(url, { headers });
  backend.binaryType = 'arraybuffer';
  // What the app sends before the backend socket opens waits for it, in order
  const queued = [];

  const app = acceptWebSocket(req, socket, head, {
    onText: (text) => {
      for (const sent of rewriteAppText(text)) {
        if (backend.readyState === WebSocket.OPEN) backend.send(sent);
        else queued.push(sent);
      }
    },
    onBinary: (data) => {
      if (shouldDropAppBinary) return;
      if (backend.readyState === WebSocket.OPEN) backend.send(data);
      else queued.push(data);
    },
    onClose: () => {
      if (backend.readyState === WebSocket.CONNECTING || backend.readyState === WebSocket.OPEN) backend.close();
    },
  });
  if (!app) {
    backend.close();
    return () => undefined;
  }

  backend.onopen = () => {
    for (const sent of queued.splice(0)) backend.send(sent);
  };
  backend.onmessage = ({ data }) => {
    if (typeof data !== 'string') {
      app.sendBinary(Buffer.from(data));
      return;
    }
    for (const text of rewriteBackendText(data)) app.sendText(text);
  };
  backend.onerror = (event) => onError(event.error ?? new Error(event.message ?? 'Backend socket error'));
  backend.onclose = () => app.close();

  return () => {
    app.close();
    backend.close();
  };
}

/**
 * Whether a fixture of the transport (`chain: 'transport'`) can act: it sets exactly one of a snapshot (`subscribe:
 * true` with the `body` fields that replace those of the snapshot), the result of an RPC (`rpc` with the `body` of the
 * result, or the `error` it fails with) or an event (`event` with the `body` it carries instead, or `shouldDrop`; with
 * `patch: true`, the `body` merges into what the event carries, `mergePatch`; with `shouldSendOnSubscribe: true`, the
 * event is also sent right after each snapshot).
 * `address` is a regex that a wallet of the account must match, and `params` one that the JSON of the RPC's params must.
 */
export function isValidTransportFixture(fixture) {
  const {
    subscribe, rpc, event, address, params, body, error, shouldDrop = false,
  } = fixture;
  const kinds = [subscribe !== undefined, rpc !== undefined, event !== undefined].filter(Boolean).length;
  if (kinds !== 1 || typeof shouldDrop !== 'boolean') return false;
  if ((address !== undefined && !isRegex(address)) || (params !== undefined && (rpc === undefined || !isRegex(params)))) {
    return false;
  }
  if (fixture.patch !== undefined && (event === undefined || fixture.patch !== true || shouldDrop)) return false;
  const { shouldSendOnSubscribe } = fixture;
  if (shouldSendOnSubscribe !== undefined
    && (event === undefined || shouldSendOnSubscribe !== true || shouldDrop || fixture.patch)) {
    return false;
  }
  if (subscribe !== undefined) return subscribe === true && isObject(body);
  if (rpc !== undefined) return typeof rpc === 'string' && ('body' in fixture || typeof error === 'string');
  return typeof event === 'string' && (shouldDrop || isObject(body));
}

/**
 * Applies the fixtures of the transport to one socket of the app, as `relayTransportSocket` rewrites. The app names its
 * wallets when it subscribes, so a fixture with `address` acts on the accounts whose wallets match. A snapshot fixture
 * also holds back the pushes of what it replaced, which would undo it: the balances of its chains, the activities and
 * the NFTs of its chains. An event fixture with `shouldSendOnSubscribe` also sends its event right after each snapshot
 * of the account, for a push the backend sends only on a change, such as the pending activities. Each fixture counts in
 * `matched` the answers and events it set. `onSubscribe` hears each subscribe of the app that the backend answered with
 * a snapshot.
 */
export function createTransportFixtureRewriter(getFixtures, onSubscribe = () => undefined) {
  const requestsById = new Map();
  const walletsByAccount = new Map();
  const heldPushesByAccount = new Map();

  const findFixtures = (predicate) => getFixtures().filter((fixture) => fixture.chain === 'transport' && predicate(fixture));
  const isForWallets = (fixture, wallets = []) => fixture.address === undefined
    || wallets.some(({ address }) => new RegExp(fixture.address).test(address));

  function rewriteSnapshot(request, answer) {
    const { accountId } = request.payload;
    const fixtures = findFixtures((fixture) => fixture.subscribe && isForWallets(fixture, walletsByAccount.get(accountId)));
    if (!answer?.ok || !answer.initData || !fixtures.length) return answer;

    const initData = { ...answer.initData };
    const held = heldPushesByAccount.get(accountId) ?? new Set();
    for (const fixture of fixtures) {
      for (const [key, value] of Object.entries(fixture.body)) {
        // The fields keyed by chain take the fixture's chains over the backend's, and keep the others
        const isByChain = key === 'balancesByChain' || key === 'nftsByChain';
        initData[key] = key === 'balancesByChain' ? mergeBalances(initData[key], value) : isByChain
          ? { ...initData[key], ...value }
          : value;
        if (isByChain) {
          for (const chain of Object.keys(value)) held.add(`${key === 'balancesByChain' ? 'balances' : 'nfts'}:${chain}`);
        }
        if (key === 'activities') held.add('activities');
      }
      fixture.matched++;
    }
    heldPushesByAccount.set(accountId, held);
    // The chains a fixture answers are no longer the ones the backend failed to read, which the app would read again
    const answered = [...held].map((push) => push.split(':')[1]).filter(Boolean);
    if (initData.failedChains) initData.failedChains = initData.failedChains.filter((chain) => !answered.includes(chain));
    if (held.has('activities')) delete initData.failedActivityChains;
    return { ...answer, initData };
  }

  function rewriteRpc(request, answer) {
    const { method, params } = request.payload ?? {};
    const wallets = walletsByAccount.get(params?.accountId) ?? (params?.address ? [{ address: params.address }] : []);
    const fixture = findFixtures((item) => (
      item.rpc === method && isForWallets(item, wallets)
      && (item.params === undefined || new RegExp(item.params).test(JSON.stringify(params ?? null)))
    )).at(-1);
    if (!fixture) return answer;

    fixture.matched++;
    if (fixture.error !== undefined) return { ok: false, error: fixture.error };
    const isHistory = method === 'fetchActivitySlice' && Array.isArray(fixture.body?.activities);
    return { ok: true, result: isHistory ? sliceHistory(fixture.body, params ?? {}) : fixture.body };
  }

  function rewriteEvent(name, payload) {
    const accountId = payload?.accountId;
    const held = heldPushesByAccount.get(accountId);
    if (held?.has(name) || (payload?.chain && held?.has(`${name}:${payload.chain}`))) return undefined;

    return applyEventFixtures(findEventFixtures(name, accountId), payload, accountId);
  }

  function findEventFixtures(name, accountId) {
    return findFixtures((item) => item.event === name && isForWallets(item, walletsByAccount.get(accountId)));
  }

  /** The event the fixtures set, `undefined` to drop it: the latest whole one, and the patches after it on top */
  function applyEventFixtures(fixtures, payload, accountId) {
    const wholeIndex = fixtures.findLastIndex((item) => !item.patch);
    const whole = fixtures[wholeIndex];
    let rewritten = payload;
    if (whole) {
      whole.matched++;
      if (whole.shouldDrop) return undefined;
      rewritten = { ...whole.body, ...(accountId !== undefined && { accountId }) };
    }
    for (const patch of fixtures.slice(wholeIndex + 1)) {
      patch.matched++;
      rewritten = mergePatch(rewritten, patch.body);
    }
    return rewritten;
  }

  /** The events the account's fixtures send after its snapshot: those whose latest whole fixture says so */
  function getEventsAfterSnapshot(accountId) {
    const names = new Set(findFixtures((item) => item.shouldSendOnSubscribe).map(({ event }) => event));
    return [...names].flatMap((name) => {
      const fixtures = findEventFixtures(name, accountId);
      if (!fixtures.findLast((item) => !item.patch)?.shouldSendOnSubscribe) return [];

      const event = applyEventFixtures(fixtures, undefined, accountId);
      return [serializeSocketIoPacket({ type: SOCKET_IO_EVENT, data: [name, event] })];
    });
  }

  return {
    rewriteAppText: (text) => {
      const packet = parseSocketIoPacket(text);
      const [name, payload] = packet?.type === SOCKET_IO_EVENT ? packet.data : [];
      if (packet?.id !== undefined && (name === 'subscribe' || name === 'rpc')) {
        requestsById.set(packet.id, { name, payload });
        if (name === 'subscribe' && payload?.accountId) {
          walletsByAccount.set(payload.accountId, payload.wallets ?? []);
          heldPushesByAccount.delete(payload.accountId);
        }
      }
      return [text];
    },
    rewriteBackendText: (text) => {
      const packet = parseSocketIoPacket(text);
      if (packet?.type === SOCKET_IO_ACK) {
        const request = requestsById.get(packet.id);
        if (!request) return [text];
        requestsById.delete(packet.id);
        const isSubscribe = request.name === 'subscribe';
        const answer = (isSubscribe ? rewriteSnapshot : rewriteRpc)(request, packet.data[0]);
        // An app that turns the transport off before the snapshot comes reads its wallets from the chains instead
        if (isSubscribe && request.payload?.accountId && answer?.ok && answer.initData) onSubscribe();
        return [
          answer === packet.data[0] ? text : serializeSocketIoPacket({ ...packet, data: [answer] }),
          ...(isSubscribe && answer?.ok ? getEventsAfterSnapshot(request.payload.accountId) : []),
        ];
      }
      if (packet?.type === SOCKET_IO_EVENT && packet.id === undefined) {
        const [name, payload] = packet.data;
        const rewritten = rewriteEvent(name, payload);
        if (rewritten === undefined) return [];
        return [rewritten === payload ? text : serializeSocketIoPacket({ ...packet, data: [name, rewritten] })];
      }
      return [text];
    },
  };
}

/**
 * A fixture of `fetchActivitySlice` holds the whole history, newest first: a page gets the activities of its token
 * (the token of a transfer, either side of a swap) within its time span, as many as its limit, and has more when the
 * limit left some out
 */
function sliceHistory(history, { tokenId, toTimestamp, fromTimestamp, limit }) {
  const tokenIdsOf = (activity) => (activity.kind === 'swap' ? [activity.from, activity.to] : [activity.tokenId]);
  const inPage = history.activities.filter((activity) => (
    (tokenId === undefined || tokenIdsOf(activity).includes(tokenId))
    && (toTimestamp === undefined || activity.timestamp < toTimestamp)
    && (fromTimestamp === undefined || activity.timestamp > fromTimestamp)
  ));
  const activities = limit === undefined ? inPage : inPage.slice(0, limit);
  return { ...history, activities, hasMore: activities.length < inPage.length };
}

/**
 * The balances of a chain a fixture names replace the backend's as the chain fixtures did, the native coin and the
 * tokens apart: the native coin's when the fixture names it, as a fixture of the wallet's state did, and the tokens' when
 * it names any token, as a fixture of its jetton wallets did. What it names neither of stays as the backend gives it.
 */
function mergeBalances(backendByChain = {}, fixtureByChain) {
  const merged = { ...backendByChain };
  for (const [chain, assets] of Object.entries(fixtureByChain)) {
    const nativeId = `${chain}:native`;
    const backend = backendByChain[chain] ?? {};
    const { [nativeId]: backendNative, ...backendTokens } = backend.balances ?? {};
    const namesTokens = Object.keys(assets.balances ?? {}).some((tokenId) => tokenId !== nativeId);
    merged[chain] = {
      ...backend,
      ...assets,
      balances: {
        ...(backendNative !== undefined && { [nativeId]: backendNative }),
        ...(!namesTokens && backendTokens),
        ...assets.balances,
      },
      ...(!namesTokens && { tokens: { ...backend.tokens, ...assets.tokens } }),
    };
  }
  return merged;
}

/**
 * Merges a patch into a value: an object field by field, and a list whose items all have an `id` item by item, a
 * patched item into the one of its `id`; anything else the patch replaces
 */
function mergePatch(value, patch) {
  if (Array.isArray(value) && Array.isArray(patch) && patch.every((item) => isObject(item) && 'id' in item)) {
    const patchesById = new Map(patch.map((item) => [item.id, item]));
    return value.map((item) => (isObject(item) && patchesById.has(item.id) ? mergePatch(item, patchesById.get(item.id)) : item));
  }
  if (isObject(value) && isObject(patch)) {
    return Object.fromEntries([...new Set([...Object.keys(value), ...Object.keys(patch)])].map((key) => [
      key, key in patch ? mergePatch(value[key], patch[key]) : value[key],
    ]));
  }
  return patch;
}

const SOCKET_IO_EVENT = 2;
const SOCKET_IO_ACK = 3;

/**
 * An event or acknowledgement of socket.io's default namespace in an engine.io message (`42<id>[...]`, `43<id>[...]`);
 * the transport sends no binary packets and uses no other namespace
 */
function parseSocketIoPacket(text) {
  const type = Number(text[1]);
  if (text[0] !== '4' || (type !== SOCKET_IO_EVENT && type !== SOCKET_IO_ACK)) return undefined;

  const [, id, json] = /^4\d(\d*)(\[.*)$/s.exec(text) ?? [];
  if (json === undefined) return undefined;
  try {
    const data = JSON.parse(json);
    return Array.isArray(data) ? { type, id: id ? Number(id) : undefined, data } : undefined;
  } catch {
    return undefined;
  }
}

function serializeSocketIoPacket({ type, id, data }) {
  return `4${type}${id ?? ''}${JSON.stringify(data)}`;
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isRegex(pattern) {
  try {
    return typeof pattern === 'string' && Boolean(new RegExp(pattern));
  } catch {
    return false;
  }
}

function createFrameReader(onFrame) {
  let buffer = Buffer.alloc(0);
  let fragments = [];
  let fragmentOpcode;

  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);

    while (buffer.length >= 2) {
      const isFinal = (buffer[0] & 0x80) !== 0;
      const opcode = buffer[0] & 0x0f;
      const isMasked = (buffer[1] & 0x80) !== 0;
      let length = buffer[1] & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (buffer.length < 4) return;
        length = buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (buffer.length < 10) return;
        length = Number(buffer.readBigUInt64BE(2));
        offset = 10;
      }
      const maskOffset = offset;
      if (isMasked) offset += 4;
      if (buffer.length < offset + length) return;

      const payload = Buffer.from(buffer.subarray(offset, offset + length));
      if (isMasked) {
        for (let index = 0; index < payload.length; index++) payload[index] ^= buffer[maskOffset + (index % 4)];
      }
      buffer = buffer.subarray(offset + length);

      // A control frame may come between the fragments of a message
      if (opcode >= OPCODE.close) {
        onFrame(opcode, payload);
      } else if (opcode === OPCODE.continuation) {
        fragments.push(payload);
        if (isFinal) {
          onFrame(fragmentOpcode, Buffer.concat(fragments));
          fragments = [];
        }
      } else if (isFinal) {
        onFrame(opcode, payload);
      } else {
        fragmentOpcode = opcode;
        fragments = [payload];
      }
    }
  };
}

function encodeFrame(opcode, payload) {
  const { length } = payload;
  let header;
  if (length < 126) {
    header = Buffer.from([0x80 | opcode, length]);
  } else if (length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | opcode;
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | opcode;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(length), 2);
  }
  return Buffer.concat([header, payload]);
}
