// Preloaded with `--import` into a step's Node process: appends a line per GitHub API response to `requests.jsonl`
// beside this file. Never throws, so counting cannot fail a step.
import { createHash } from 'node:crypto';
import { subscribe } from 'node:diagnostics_channel';
import { appendFileSync } from 'node:fs';

const LOG_URL = new URL('requests.jsonl', import.meta.url);
const API_HOST = 'api.github.com';

// Child processes, such as an agent's sandboxed session, start without it
delete process.env.NODE_OPTIONS;

// Every copy of undici publishes here, the one bundled into `actions/github-script` and Node's own `fetch` alike
subscribe('undici:request:headers', ({ request, response }) => {
  safely(() => {
    if (new URL(String(request.origin)).hostname !== API_HOST) return;

    record({
      method: request.method,
      path: request.path,
      authorization: readUndiciHeader(request.headers, 'authorization'),
      status: response.statusCode,
      readResponseHeader: (name) => readUndiciHeader(response.headers, name),
    });
  });
});

subscribe('http.client.response.finish', ({ request, response }) => {
  safely(() => {
    if (request.host !== API_HOST) return;

    record({
      method: request.method,
      path: request.path,
      authorization: request.getHeader('authorization'),
      status: response.statusCode,
      readResponseHeader: (name) => response.headers[name],
    });
  });
});

function record({ method, path, authorization, status, readResponseHeader }) {
  const entry = {
    route: `${method} ${normalizePath(path)}`,
    status,
    resource: readResponseHeader('x-ratelimit-resource'),
    remaining: parseCount(readResponseHeader('x-ratelimit-remaining')),
    // Tells the job token from an App token without writing either
    token: authorization ? createHash('sha256').update(String(authorization)).digest('hex').slice(0, 8) : undefined,
  };
  appendFileSync(LOG_URL, `${JSON.stringify(entry)}\n`);
}

function parseCount(value) {
  return value === undefined ? undefined : Number(value);
}

function normalizePath(path) {
  return String(path)
    .split('?')[0]
    .replace(/^\/repos\/[^/]+\/[^/]+/, '/repos/:repo')
    .replace(/\/[0-9a-f]{40}(?=\/|$)/g, '/:sha')
    .replace(/\/\d+(?=\/|$)/g, '/:id');
}

// Undici passes headers as a flat `[name, value, ...]` list of strings or buffers, or as `name: value\r\n` lines
function readUndiciHeader(headers, name) {
  if (typeof headers === 'string') {
    const line = headers.split('\r\n').find((header) => header.toLowerCase().startsWith(`${name}:`));
    return line?.slice(name.length + 1).trim();
  }
  if (!Array.isArray(headers)) return undefined;

  for (let i = 0; i < headers.length - 1; i += 2) {
    if (String(headers[i]).toLowerCase() === name) {
      return String(headers[i + 1]);
    }
  }

  return undefined;
}

function safely(callback) {
  try {
    callback();
  } catch {
    // Counting is best effort
  }
}
