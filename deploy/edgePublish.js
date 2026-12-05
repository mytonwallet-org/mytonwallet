const { openAsBlob, promises: fs } = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');

async function publishEdge({ productId, clientId, apiKey, file, notes, fetchImpl = fetch, wait = delay }) {
  if (!productId || !clientId || !apiKey) throw new Error('Missing Edge publisher credentials');
  const endpoint = `https://api.addons.microsoftedge.microsoft.com/v1/products/${encodeURIComponent(productId)}/submissions`;
  const upload = endpoint + '/draft/package';
  const headers = { Authorization: 'ApiKey ' + apiKey, 'X-ClientID': clientId };
  const uploadId = await submit(upload, 'application/zip', file);
  await waitForOperation(upload, uploadId, 'package upload');
  const submissionId = await submit(endpoint, 'application/json', JSON.stringify({ notes: notes ?? '' }));
  await waitForOperation(endpoint, submissionId, 'submission');
  return submissionId;

  async function submit(url, type, body) {
    const response = await fetchImpl(url, {
      method: 'POST', headers: { ...headers, 'Content-Type': type }, body, duplex: 'half',
      redirect: 'error', signal: AbortSignal.timeout(120000),
    });
    const id = response.headers.get('location')?.split('/').pop();
    if (response.status !== 202 || !id || !/^[\w-]+$/.test(id)) {
      throw new Error(`Edge did not accept the operation (HTTP ${response.status})`);
    }
    return id;
  }

  async function waitForOperation(url, id, operation) {
    const deadline = AbortSignal.timeout(90000);
    for (let attempt = 0; attempt < 30; attempt++) {
      const response = await fetchImpl(url + '/operations/' + id, {
        headers, redirect: 'error', signal: AbortSignal.any([deadline, AbortSignal.timeout(15000)]),
      });
      if (!response.ok) throw new Error(`Edge ${operation} lookup failed (HTTP ${response.status})`);
      const { status } = await response.json();
      if (status === 'Succeeded') return;
      if (status !== 'InProgress') throw new Error(`Edge ${operation} did not succeed`);
      await wait(3000, undefined, { signal: deadline });
    }
    throw new Error(`Timed out waiting for Edge ${operation}`);
  }
}

module.exports = { publishEdge };

if (require.main === module) {
  async function main() {
    const { EDGE_PRODUCT_ID, EDGE_CLIENT_ID, EDGE_API_KEY, EDGE_FILE_PATH, EDGE_NOTES_PATH } = process.env;
    const notes = EDGE_NOTES_PATH ? await fs.readFile(EDGE_NOTES_PATH, 'utf8') : undefined;
    const id = await publishEdge({ productId: EDGE_PRODUCT_ID, clientId: EDGE_CLIENT_ID, apiKey: EDGE_API_KEY,
      file: await openAsBlob(EDGE_FILE_PATH || './MyWallet-chrome.zip'), notes });
    console.log('Publish operation ID:', id);
  }
  main().catch((err) => { console.error(err.message); process.exitCode = 1; });
}
