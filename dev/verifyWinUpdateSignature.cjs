// Runs electron-updater's own verifySignature, the check an installed Windows client applies to an
// update, against the installer and every executable unpacked from it. Usage (on Windows):
//   node verifyWinUpdateSignature.cjs <electron-updater dir> <installer> <installer dir> <app dir>

const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

const REQUIRED_APP_FILES = ['My Wallet.exe', path.join('resources', 'elevate.exe')];

function listExecutables(dir) {
  return fs.readdirSync(dir, { recursive: true })
    .filter((name) => name.toLowerCase().endsWith('.exe'))
    .map((name) => path.join(dir, name));
}

async function main() {
  const [updaterDir, installer, installerDir, appDir] = process.argv.slice(2).map((arg) => path.resolve(arg));
  const updaterRequire = createRequire(path.join(updaterDir, 'package.json'));
  const { verifySignature } = updaterRequire('./out/windowsExecutableCodeSignatureVerifier');
  const { load } = updaterRequire('js-yaml');
  const logger = { info: () => {}, debug: () => {}, warn: (m) => console.log(`  updater: ${m}`), error: (m) => console.log(`  updater: ${m}`) };
  const check = (names, file) => verifySignature(names, file, logger).catch((error) => `verifySignature threw: ${error.message}`);

  const updateConfig = load(fs.readFileSync(path.join(appDir, 'resources', 'app-update.yml'), 'utf8'));
  const publisherNames = [].concat(updateConfig.publisherName ?? []);
  if (!publisherNames.length) {
    throw new Error('app-update.yml names no publisherName, so installed clients would install any update');
  }
  console.log(`publisherName in app-update.yml: ${publisherNames.join(' | ')}`);

  // A check that cannot refuse proves nothing by passing
  const nearMiss = publisherNames.map((name) => name.replace(/O=([^,]+)/, (_, o) => `O=${o.toLowerCase()}`));
  if (!(await check(nearMiss, installer))) throw new Error(`Accepted the installer for a near-miss publisher ${nearMiss.join(' | ')}`);
  if (!(await check(publisherNames, path.join(appDir, 'ffmpeg.dll')))) throw new Error('Accepted the unsigned ffmpeg.dll');

  const missing = REQUIRED_APP_FILES.filter((name) => !fs.existsSync(path.join(appDir, name)));
  if (missing.length) throw new Error(`The installer carries no ${missing.join(', ')}`);
  const fromInstaller = listExecutables(installerDir);
  if (!fromInstaller.length) throw new Error('No executable (the uninstaller) unpacked from the installer');

  const files = [installer, ...fromInstaller, ...listExecutables(appDir)];
  let failed = 0;
  for (const file of files) {
    const problem = await check(publisherNames, file);
    if (problem) failed++;
    console.log(`${problem ? 'FAIL' : 'OK  '} ${path.relative(path.dirname(installerDir), file)}${problem ? `: ${problem}` : ''}`);
  }
  if (failed) throw new Error(`${failed} of ${files.length} executables would fail the publisher check`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
