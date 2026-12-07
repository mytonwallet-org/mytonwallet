// Picks the active DigiCert KeyLocker certificate whose subject passes the publisher match installed
// clients apply, so no build is signed by a certificate they would refuse. Exports JSIGN_CERT_ID.

import fs from 'node:fs';
import https from 'node:https';
import { createRequire } from 'node:module';
import { X509Certificate } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);

export function subjectMap(subject) {
  const map = new Map();
  for (const line of subject.split('\n')) {
    const eq = line.indexOf('=');
    if (eq > 0) map.set(line.slice(0, eq), line.slice(eq + 1).replace(/\\(.)/g, '$1'));
  }
  return map;
}

// Same rule as electron-updater's verifySignature: every key a full DN names must match exactly,
// and a bare name must equal the CN
export function matchesPublisher(subject, publisherNames, parseDn) {
  return publisherNames.some((name) => {
    const dn = parseDn(name);
    if (dn.size) return [...dn.keys()].every((key) => dn.get(key) === subject.get(key));
    return name === subject.get('CN');
  });
}

export function pickCertificate(items, publisherNames, parseDn) {
  const candidates = items.map((item) => {
    const x509 = new X509Certificate(Buffer.from(item.cert, 'base64'));
    return {
      id: item.id,
      alias: item.alias,
      subject: x509.subject.replaceAll('\n', ', '),
      validTo: new Date(x509.validTo),
      matches: matchesPublisher(subjectMap(x509.subject), publisherNames, parseDn),
    };
  });
  const matching = candidates.filter((candidate) => candidate.matches);
  if (!matching.length) {
    const seen = candidates.map((c) => `${c.alias}: ${c.subject}`).join('; ') || 'none';
    throw new Error(`No active certificate matches publisherName ${publisherNames.join(' | ')}. Active: ${seen}`);
  }
  return matching.sort((a, b) => b.validTo - a.validTo)[0];
}

function readPublisherNames(configPath) {
  const { load } = require('js-yaml');
  const config = load(fs.readFileSync(configPath, 'utf8'));
  const names = config.win?.signtoolOptions?.publisherName;
  if (!names?.length) throw new Error(`${configPath} names no win.signtoolOptions.publisherName`);
  return [].concat(names);
}

function listActiveCertificates(env) {
  const url = new URL('signingmanager/api/v1/certificates?limit=100&certificate_status=ACTIVE', `${env.SM_HOST.replace(/\/+$/, '')}/`);
  return new Promise((resolve, reject) => {
    const request = https.get(url, {
      headers: { 'x-api-key': env.SM_API_KEY },
      pfx: fs.readFileSync(env.SM_CLIENT_CERT_FILE),
      passphrase: env.SM_CLIENT_CERT_PASSWORD,
    }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { body += chunk; });
      response.on('end', () => {
        if (response.statusCode !== 200) {
          reject(new Error(`DigiCert ONE answered ${response.statusCode} to ${url.pathname}`));
          return;
        }
        resolve(JSON.parse(body).items ?? []);
      });
    });
    request.on('error', reject);
  });
}

async function main() {
  const env = process.env;
  const missing = ['SM_HOST', 'SM_API_KEY', 'SM_CLIENT_CERT_FILE', 'SM_CLIENT_CERT_PASSWORD', 'GITHUB_ENV']
    .filter((name) => !env[name]);
  if (missing.length) throw new Error(`${missing.join(', ')} is not set`);

  const electronUpdaterRequire = createRequire(require.resolve('electron-updater'));
  const { parseDn } = electronUpdaterRequire('builder-util-runtime');

  const publisherNames = readPublisherNames(process.argv[2] ?? 'src/electron/config.yml');
  const chosen = pickCertificate(await listActiveCertificates(env), publisherNames, parseDn);

  console.log(`Signing certificate ${chosen.id} (${chosen.alias}), valid until ${chosen.validTo.toISOString()}: ${chosen.subject}`);
  fs.appendFileSync(env.GITHUB_ENV, `JSIGN_CERT_ID=${chosen.id}\n`);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
