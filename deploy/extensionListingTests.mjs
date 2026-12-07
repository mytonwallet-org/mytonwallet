import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import edge from './edgePublish.js';
import { syncListing } from './firefoxListing.mjs';

const GUID = '{98fcdaee-2b58-4f71-8a3c-f0c66f24dede}';
const image = (id) => `https://addons.mozilla.org/user-media/previews/full/0/${id}.png`;

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'firefox-listing-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { root, save(file, value) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), typeof value === 'string' ? value : JSON.stringify(value));
  } };
}

test('updates only changed translations, policy and the exact listed version', async (t) => {
  const { root, save } = fixture(t);
  save('metadata/en-US/summary.txt', 'new\n');
  save('metadata/fr/summary.txt', 'same\n');
  save('metadata/fr/privacy_policy.txt', 'policy\n');
  save('versions/1.2/metadata/en-US/release_notes.txt', 'notes\n');
  const writes = [];
  const request = async (endpoint, method, body) => {
    if (method === 'PATCH') { writes.push([endpoint, body]); return; }
    if (endpoint.includes('eula_policy')) return {};
    if (endpoint.includes('/versions/')) return { version: '1.2', id: 987, channel: 'listed' };
    return { guid: GUID, summary: { 'en-US': 'older', fr: 'same', de: 'unmanaged' } };
  };
  assert.equal(await syncListing(root, { request, version: '1.2', mode: 'text', dryRun: true }), 3);
  assert.equal(writes.length, 0);
  assert.equal(await syncListing(root, { request, version: '1.2', mode: 'text' }), 3);
  assert.deepEqual(writes.map(([, body]) => body), [
    { summary: { 'en-US': 'new' } }, { privacy_policy: { fr: 'policy' } }, { release_notes: { 'en-US': 'notes' } },
  ]);
  assert.match(writes[2][0], /versions\/987\/$/);
});

test('clearing an imported Firefox description sends a null translation', async (t) => {
  const { root, save } = fixture(t);
  save('metadata/fr/description.txt', '');
  save('description-origins.json', { fr: { file: 'old-file-hash', rendered: 'old-rendered-hash' } });
  const patches = [];
  const request = async (_endpoint, method, body) => {
    if (method === 'PATCH') patches.push(body);
    return { guid: GUID, description: { fr: 'Previously published' } };
  };
  assert.equal(await syncListing(root, { request, mode: 'text' }), 1);
  assert.deepEqual(patches, [{ description: { fr: null } }]);
});

test('Firefox custom-license updates preserve unmanaged translations and converge', async (t) => {
  const { root, save } = fixture(t);
  const desired = { name: { 'en-US': 'License' }, text: { 'en-US': 'Terms' } };
  save('versions/1.2/license.json', { custom_license: desired });
  const live = { is_custom: true, name: { ...desired.name, fr: 'Licence' }, text: { ...desired.text, fr: 'Conditions' } };
  const writes = [];
  const request = async (endpoint, method, body) => {
    if (!endpoint.includes('/versions/')) return { guid: GUID };
    if (method === 'PATCH') {
      writes.push(body);
      for (const [field, values] of Object.entries(body.custom_license)) Object.assign(live[field], values);
      live.is_custom = true;
    }
    return { version: '1.2', id: 987, channel: 'listed', license: live };
  };
  const options = { request, version: '1.2', mode: 'text' };
  assert.equal(await syncListing(root, { ...options, dryRun: true }), 0);
  desired.text['en-US'] = 'New terms';
  save('versions/1.2/license.json', { custom_license: desired });
  assert.equal(await syncListing(root, options), 1);
  assert.deepEqual(writes, [{ custom_license: desired }]);
  assert.equal(live.text.fr, 'Conditions');
  assert.equal(await syncListing(root, options), 0);
  live.is_custom = false;
  assert.equal(await syncListing(root, options), 1);
  assert.equal(await syncListing(root, options), 0);
});

test('AMO contribution referral parameters leave an unchanged listing alone', async (t) => {
  const { root, save } = fixture(t);
  const url = 'https://github.com/sponsors/test';
  save('listing.json', { contributions_url: url });
  const request = async (_endpoint, method) => {
    assert.equal(method, undefined);
    return { guid: GUID, contributions_url: { url: url + '?utm_content=product-page-contribute&utm_medium=referral&utm_source=addons.mozilla.org' } };
  };
  assert.equal(await syncListing(root, { request, mode: 'text' }), 0);
});

test('wrong extension or unlisted version fails before writing', async (t) => {
  const { root, save } = fixture(t);
  save('metadata/en-US/name.txt', 'new');
  save('versions/1.2/metadata/en-US/release_notes.txt', 'new');
  const request = async (endpoint, method) => {
    assert.equal(method, undefined);
    return endpoint.includes('/versions/') ? { version: '1.2', channel: 'unlisted' } : { guid: GUID };
  };
  await assert.rejects(syncListing(root, { request, mode: 'text', version: '1.2' }), /listed Firefox version/);
  await assert.rejects(syncListing(root, { request, mode: 'all', extensionId: 'other' }), /extension ID/);
});

test('a replaced Firefox screenshot is verified before removing its predecessor and retries reuse the upload', async (t) => {
  const { root, save } = fixture(t);
  save('screenshots/order.json', ['01.png']);
  save('screenshots/01.png', 'replacement');
  save('screenshots/01.png.json', { 'en-US': 'new caption' });
  const previews = [{ id: 1, position: 0, image_url: image(1), image_size: [20, 10] }];
  const methods = [];
  let failedOnce = false;
  const request = async (endpoint, method, body) => {
    if (!method) return { guid: GUID, previews };
    methods.push(method);
    if (method === 'POST') {
      assert.equal(await body.get('image').text(), 'replacement');
      previews.push({ id: 2, position: 0, image_url: image(2), image_size: [20, 10] });
      return { id: 2 };
    }
    if (method === 'PATCH') {
      if (!failedOnce) { failedOnce = true; throw new Error('interrupted'); }
      Object.assign(previews[1], body);
    }
    if (method === 'DELETE') {
      assert.match(endpoint, /previews\/1\/$/);
      previews.shift();
    }
  };
  const readMedia = async (url) => {
    assert.match(url, /previews\/original\//);
    return url.includes('/1.png') ? 'old' : 'replacement';
  };
  const options = { request, readMedia, mode: 'all' };
  await assert.rejects(syncListing(root, options), /interrupted/);
  assert.deepEqual(methods, ['POST', 'PATCH']);
  await syncListing(root, options);
  assert.deepEqual(methods, ['POST', 'PATCH', 'PATCH', 'DELETE']);
  assert.equal(await syncListing(root, options), 0);
});

test('omitted gallery is untouched and explicit empty order is the only empty-gallery deletion', async (t) => {
  const { root, save } = fixture(t);
  const methods = [];
  const request = async (_endpoint, method) => {
    if (method) methods.push(method);
    return { guid: GUID, previews: [{ id: 9, position: 0, image_url: image(9), image_size: [10, 10] }] };
  };
  const options = { request, readMedia: async () => 'original', mode: 'all' };
  assert.equal(await syncListing(root, options), 0);
  save('screenshots/order.json', []);
  assert.equal(await syncListing(root, { ...options, dryRun: true }), 1);
  assert.deepEqual(methods, []);
  await syncListing(root, options);
  assert.deepEqual(methods, ['DELETE']);
});

test('Edge checks the upload and submission operations and sends certification notes once', async () => {
  const endpoint = 'https://api.addons.microsoftedge.microsoft.com/v1/products/test/submissions';
  const upload = endpoint + '/draft/package';
  const notes = 'First line\n"Second line"';
  for (const [uploadState, submissionState] of [['Failed', ''], ['Succeeded', 'Failed'], ['Succeeded', 'Succeeded']]) {
    const expected = [
      ['POST', upload, new Response(null, { status: 202, headers: { location: 'upload-id' } })],
      ['GET', upload + '/operations/upload-id', Response.json({ status: 'InProgress' })],
      ['GET', upload + '/operations/upload-id', Response.json({ status: uploadState })],
    ];
    if (submissionState) {
      expected.push(
        ['POST', endpoint, new Response(null, { status: 202, headers: { location: 'submission-id' } })],
        ['GET', endpoint + '/operations/submission-id', Response.json({ status: 'InProgress' })],
        ['GET', endpoint + '/operations/submission-id', Response.json({ status: submissionState })],
      );
    }
    const fetchImpl = async (url, options) => {
      const [method, target, response] = expected.shift();
      assert.equal(options.method ?? 'GET', method);
      assert.equal(url, target);
      if (target === endpoint) {
        assert.deepEqual(JSON.parse(options.body), { notes });
        assert.equal(options.headers['Content-Type'], 'application/json');
      }
      return response;
    };
    const run = edge.publishEdge({ file: new Blob(['zip']), notes, productId: 'test', apiKey: 'key', clientId: 'id',
      fetchImpl, wait: async () => {} });
    if (uploadState === 'Failed') await assert.rejects(run, /upload did not succeed/);
    else if (submissionState === 'Failed') await assert.rejects(run, /submission did not succeed/);
    else assert.equal(await run, 'submission-id');
    assert.equal(expected.length, 0);
  }
});

test('a pending Edge submission times out without submitting again', async () => {
  const posts = [];
  const fetchImpl = async (url, options) => {
    if (options.method === 'POST') {
      posts.push(url);
      return new Response(null, { status: 202, headers: { location: 'op' } });
    }
    return Response.json({ status: url.includes('/draft/package/') ? 'Succeeded' : 'InProgress' });
  };
  const run = edge.publishEdge({ productId: 'test', clientId: 'id', apiKey: 'key', file: new Blob(['zip']),
    fetchImpl, wait: async () => {} });
  await assert.rejects(run, /Timed out waiting for Edge submission/);
  assert.equal(posts.length, 2);
});
