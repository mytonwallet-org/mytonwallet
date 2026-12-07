import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

import getFirefoxToken from './firefoxAuth.js';

const ORIGIN = 'https://addons.mozilla.org';
const GUID = '{98fcdaee-2b58-4f71-8a3c-f0c66f24dede}';
const TEXT = ['name', 'summary', 'description', 'developer_comments', 'homepage', 'support_url', 'support_email'];
const POLICY = ['eula', 'privacy_policy'];
const SETTINGS = ['categories', 'tags', 'slug', 'default_locale', 'contributions_url', 'is_experimental', 'requires_payment'];
const LOCALE = /^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/;
const VERSION = /^[0-9]+(?:\.[0-9A-Za-z-]+){0,3}$/;

export async function syncListing(root, { request, readMedia, version, mode, dryRun = false, extensionId = GUID }) {
  assert.ok(['all', 'text'].includes(mode), 'Invalid Firefox listing mode');
  assert.ok(!version || VERSION.test(version), 'Invalid Firefox version');
  const translations = readTranslations(path.join(root, 'metadata'), [...TEXT, ...POLICY]);
  const settings = readJsonIfPresent(path.join(root, 'listing.json'), SETTINGS);
  const api = `/api/v5/addons/addon/${encodeURIComponent(GUID)}/`;
  const live = await request(api + '?show_source=true');
  assert.ok(live.guid === GUID && [GUID, live.slug, String(live.id)].includes(extensionId), 'Unexpected production Firefox extension ID');
  const origins = readJsonIfPresent(path.join(root, 'description-origins.json'));
  const desired = { ...settings, ...Object.fromEntries(TEXT.filter((key) => translations[key]).map((key) => [key, translations[key]])) };
  let writes = 0;
  async function write(endpoint, method, body) {
    writes++;
    if (!dryRun) return request(endpoint, method, body);
    return undefined;
  }
  const changes = changedFields(desired, live);
  if (changes.description && Object.keys(origins).length) {
    // AMO's anonymous read renders Markdown and rewrites links. Preserve the author source on the first import.
    const rendered = await request(api, 'GET', undefined, false);
    for (const [locale, text] of Object.entries(changes.description)) {
      if (text === null) continue;
      const original = origins[locale];
      if (original?.file === digest(text) && original.rendered === digest(rendered.description?.[locale] ?? '')) {
        delete changes.description[locale];
      }
    }
    if (!Object.keys(changes.description).length) delete changes.description;
  }
  const policy = Object.fromEntries(POLICY.filter((key) => translations[key]).map((key) => [key, translations[key]]));
  const policyChanges = Object.keys(policy).length
    ? changedFields(policy, await request(api + 'eula_policy/?show_source=true')) : {};
  const versionDir = version && path.join(root, 'versions', version);
  let versionChanges = {};
  let versionPath;
  if (versionDir && existsSync(versionDir)) {
    const notes = readTranslations(path.join(versionDir, 'metadata'), ['release_notes']);
    const license = readJsonIfPresent(path.join(versionDir, 'license.json'), ['license', 'custom_license']);
    assert.ok(!(license.license && license.custom_license), 'Select one Firefox license');
    const identifier = version.includes('.') ? version : 'v' + version;
    const current = await request(api + 'versions/' + identifier + '/?show_source=true');
    assert.ok(current.version === version && current.channel === 'listed', 'Target is not the selected listed Firefox version');
    versionPath = api + 'versions/' + current.id + '/';
    versionChanges = changedFields(notes, current);
    if (license.license && license.license !== current.license?.slug) versionChanges.license = license.license;
    if (license.custom_license && (
      !current.license || current.license.is_custom === false
      || Object.keys(changedFields(license.custom_license, current.license)).length
    )) {
      versionChanges.custom_license = license.custom_license;
    }
  }
  const media = mode === 'all' ? await planMedia(root, live, readMedia) : undefined;
  for (const [endpoint, body] of [[api, changes], [api + 'eula_policy/', policyChanges], [versionPath, versionChanges]]) {
    if (Object.keys(body).length) await write(endpoint, 'PATCH', body);
  }
  if (media) await applyMedia(api, media, write, dryRun, request, readMedia);
  return writes;
}

function readTranslations(directory, fields) {
  const values = {};
  if (!existsSync(directory)) return values;
  for (const locale of readdirSync(directory)) {
    assert.ok(LOCALE.test(locale), 'Invalid Firefox locale');
    for (const file of readdirSync(path.join(directory, locale))) {
      const field = path.basename(file, '.txt');
      assert.ok(file === field + '.txt' && fields.includes(field), 'Unexpected Firefox metadata field');
      const value = readFileSync(path.join(directory, locale, file), 'utf8').replace(/\r\n/g, '\n').replace(/\n$/, '');
      (values[field] ??= {})[locale] = value || null;
    }
  }
  return values;
}

function readJsonIfPresent(file, fields) {
  if (!existsSync(file)) return {};
  let value;
  try { value = JSON.parse(readFileSync(file, 'utf8')); } catch { throw new Error('Invalid Firefox listing JSON'); }
  assert.ok(value && typeof value === 'object' && !Array.isArray(value), 'Expected a Firefox listing object');
  if (fields) assert.ok(Object.keys(value).every((key) => fields.includes(key)), 'Unexpected Firefox listing property');
  return value;
}

function changedFields(desired, current) {
  const changes = {};
  for (const [key, value] of Object.entries(desired)) {
    let before = current[key];
    if (['homepage', 'support_url', 'contributions_url'].includes(key)) before = before?.url ?? before;
    if (key === 'contributions_url' && value && before) {
      // AMO appends its referral parameters when reading a contribution URL.
      const published = new URL(value);
      published.searchParams.append('utm_content', 'product-page-contribute');
      published.searchParams.append('utm_medium', 'referral');
      published.searchParams.append('utm_source', 'addons.mozilla.org');
      if (published.href === before) continue;
    }
    if (value !== null && [...TEXT, ...POLICY, 'release_notes', 'text'].includes(key)) {
      const translations = typeof value === 'string' ? { 'en-US': value } : value;
      const entries = Object.entries(translations).filter(([locale, text]) => (before?.[locale] ?? null) !== text);
      if (entries.length) changes[key] = Object.fromEntries(entries);
    } else {
      if (key === 'categories' && before && !Array.isArray(before)) before = before.firefox;
      const canonical = (item) => Array.isArray(item) ? [...item].sort() : item;
      if (!isDeepStrictEqual(canonical(value), canonical(before))) changes[key] = value;
    }
  }
  return changes;
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function getOriginalUrl(input, type) {
  const url = new URL(input);
  assert.ok(url.origin === ORIGIN && !url.username && !url.password, 'Unexpected Firefox media origin');
  if (type === 'icon') {
    assert.ok(/^\/user-media\/addon_icons\/\d+\/\d+-\d+\.png$/.test(url.pathname), 'Unexpected Firefox icon path');
    url.pathname = url.pathname.replace(/-\d+\.png$/, '-original.png');
  } else {
    assert.ok(/^\/user-media\/previews\/full\/\d+\/\d+\.\w+$/.test(url.pathname), 'Unexpected Firefox preview path');
    url.pathname = url.pathname.replace('/full/', '/original/').replace(/\.\w+$/, '.png');
  }
  return url.href;
}

async function planMedia(root, live, readMedia) {
  const plan = { updates: [], removals: [] };
  const icon = path.join(root, 'icon.png');
  if (existsSync(icon)) {
    const data = readFileSync(icon);
    if (!live.icon_url?.includes('/user-media/addon_icons/') || digest(data) !== digest(await readMedia(getOriginalUrl(live.icon_url, 'icon')))) plan.icon = data;
  }
  const directory = path.join(root, 'screenshots');
  const orderFile = path.join(directory, 'order.json');
  if (!existsSync(orderFile)) return plan;
  let order;
  try { order = JSON.parse(readFileSync(orderFile, 'utf8')); } catch { throw new Error('Invalid Firefox screenshot order'); }
  assert.ok(Array.isArray(order) && new Set(order).size === order.length, 'Invalid Firefox screenshot sequence');
  const available = [];
  for (const preview of live.previews) {
    assert.ok(Number.isInteger(preview.id) && Number.isInteger(preview.position), 'Unexpected Firefox preview record');
    assert.ok(preview.image_size?.length, 'Firefox is processing screenshots. Rerun the listing update to finish.');
    available.push({ ...preview, hash: digest(await readMedia(getOriginalUrl(preview.image_url, 'preview'))) });
  }
  for (const [position, file] of order.entries()) {
    assert.ok(typeof file === 'string' && /^[\w-]+\.(?:png|jpe?g)$/.test(file), 'Invalid Firefox screenshot filename');
    const data = readFileSync(path.join(directory, file));
    const hash = digest(data);
    const index = available.findIndex((preview) => preview.hash === hash);
    const preview = index < 0 ? undefined : available.splice(index, 1)[0];
    const caption = readJsonIfPresent(path.join(directory, file + '.json'));
    assert.ok(Object.entries(caption).every(([key, text]) => LOCALE.test(key) && (text === null || typeof text === 'string')), 'Invalid Firefox caption');
    const changed = Object.fromEntries(Object.entries(caption).filter(([key, text]) => (preview?.caption?.[key] ?? null) !== text));
    const patch = {};
    if (Object.keys(changed).length) patch.caption = changed;
    if (preview && preview.position !== position) patch.position = position;
    if (!preview || Object.keys(patch).length) plan.updates.push({ preview, data, file, hash, position, patch });
  }
  plan.removals = available;
  return plan;
}

async function applyMedia(api, plan, write, dryRun, request, readMedia) {
  if (plan.icon) {
    const form = new FormData();
    form.set('icon', new Blob([plan.icon], { type: 'image/png' }), 'icon.png');
    await write(api, 'PATCH', form);
  }
  const created = [];
  for (const { preview, data, file, position, patch, hash } of plan.updates) {
    let id = preview?.id;
    if (!id) {
      const form = new FormData();
      form.set('image', new Blob([data], { type: file.endsWith('.png') ? 'image/png' : 'image/jpeg' }), file);
      form.set('position', String(position));
      const result = await write(api + 'previews/', 'POST', form);
      if (!dryRun) {
        assert.ok(Number.isInteger(result?.id), 'Firefox did not return a preview ID');
        id = result.id;
        created.push({ id, hash });
      }
    }
    if (Object.keys(patch).length) await write(api + 'previews/' + id + '/', 'PATCH', patch);
  }
  // AMO processes new images asynchronously. Keep the previous gallery until each replacement is ready.
  if (created.length) {
    for (let attempt = 0; attempt < 12; attempt++) {
      const { previews } = await request(api);
      if (created.every(({ id }) => previews.some((preview) => preview.id === id && preview.image_size?.length))) {
        for (const { id, hash } of created) {
          const preview = previews.find((item) => item.id === id);
          assert.ok(digest(await readMedia(getOriginalUrl(preview.image_url, 'preview'))) === hash,
            'Firefox screenshot readback differs from the uploaded file');
        }
        break;
      }
      if (attempt === 11) throw new Error('Firefox is processing screenshots. Rerun the listing update to finish.');
      await delay(5000);
    }
  }
  for (const { id } of plan.removals) await write(api + 'previews/' + id + '/', 'DELETE');
}

async function main() {
  const { STORE_LISTING_PATH, FIREFOX_EXTENSION_ID, WEB_EXT_API_KEY, WEB_EXT_API_SECRET } = process.env;
  assert.ok(FIREFOX_EXTENSION_ID, 'Unexpected production Firefox extension ID');
  const request = async (endpoint, method = 'GET', body, authenticated = true) => {
    const headers = {};
    if (authenticated) headers.Authorization = 'JWT ' + getFirefoxToken(WEB_EXT_API_KEY, WEB_EXT_API_SECRET);
    if (body && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
    const response = await fetch(ORIGIN + endpoint, { method, headers, redirect: 'error',
      body: body instanceof FormData ? body : JSON.stringify(body), signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error(`Firefox listing ${method} failed (HTTP ${response.status})`);
    return response.status === 204 ? undefined : response.json();
  };
  async function readMedia(url) {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error(`Firefox media read failed (HTTP ${response.status})`);
    return Buffer.from(await response.arrayBuffer());
  }
  const dryRun = process.env.LISTING_DRY_RUN === 'true';
  const count = await syncListing(STORE_LISTING_PATH, { request, readMedia, version: process.env.LISTING_TARGET,
    mode: process.env.LISTING_MODE, dryRun, extensionId: FIREFOX_EXTENSION_ID });
  console.log(`Firefox listing: ${count} ${dryRun ? 'planned' : 'applied'} operations.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    // HTTP responses and filesystem/JSON errors may contain private storefront material.
    console.error(/^(?:Firefox (?:listing|media read)|Firefox is processing|Unexpected production Firefox)/.test(err.message) ? err.message : 'Firefox listing validation or synchronization failed');
    process.exitCode = 1;
  });
}
