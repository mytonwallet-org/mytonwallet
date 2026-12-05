const getAuthToken = require('./firefoxAuth');
const fs = require('fs');

const {
  WEB_EXT_API_KEY,
  WEB_EXT_API_SECRET,
  FIREFOX_EXTENSION_ID,
} = process.env;

if (!WEB_EXT_API_KEY || !WEB_EXT_API_SECRET || !FIREFOX_EXTENSION_ID) {
  throw new Error('Missing env vars!');
}

const extId = FIREFOX_EXTENSION_ID;
const baseUrl = 'https://addons.mozilla.org';
const sourceFile = 'MyWallet-firefox-sources.tgz';
const notesFile = 'MyWallet-firefox-notes.txt';

function getHeaders() {
  return { Authorization: `JWT ${getAuthToken(WEB_EXT_API_KEY, WEB_EXT_API_SECRET)}` };
}

async function main() {
  const { version } = JSON.parse(await fs.promises.readFile('MyWallet-firefox-build.json', 'utf8'));
  const versionId = await getVersionId(version);
  const approvalNotes = await fs.promises.readFile(notesFile, 'utf8');

  console.log('Version ID:', versionId);

  await uploadSource(versionId);
  await uploadApprovalNotes(versionId, approvalNotes);
}

async function getVersionId(version) {
  if (!/^\d+(?:\.\d+){1,3}$/.test(version)) throw new Error('Invalid Firefox build version');
  const res = await fetch(`${baseUrl}/api/v5/addons/addon/${encodeURIComponent(extId)}/versions/${version}/`, {
    headers: getHeaders(),
  });
  handleFetchErrors(res);
  const target = await res.json();
  if (target.version !== version || target.channel !== 'listed' || !Number.isInteger(target.id)) {
    throw new Error('Firefox did not return the submitted listed version');
  }
  return target.id;
}

async function uploadSource(versionId) {
  const blob = new Blob(
    [await fs.promises.readFile(sourceFile)],
    { type: 'application/octet-stream' },
  );

  const form = new FormData();
  form.append('source', blob, sourceFile);

  const res = await fetch(`${baseUrl}/api/v5/addons/addon/${extId}/versions/${versionId}/`, {
    method: 'PATCH',
    body: form,
    headers: getHeaders(),
  });
  handleFetchErrors(res);
}

async function uploadApprovalNotes(versionId, approvalNotes) {
  const res = await fetch(`${baseUrl}/api/v5/addons/addon/${extId}/versions/${versionId}/`, {
    method: 'PATCH',
    body: JSON.stringify({
      approval_notes: approvalNotes,
    }),
    headers: {
      ...getHeaders(),
      'Content-Type': 'application/json',
    },
  });
  handleFetchErrors(res);
}

function handleFetchErrors(response) {
  if (!response.ok) {
    throw new Error(`Firefox version request failed (HTTP ${response.status})`);
  }
  return response;
}

void main();
