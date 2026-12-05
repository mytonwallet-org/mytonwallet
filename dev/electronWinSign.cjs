// electron-builder `win.signtoolOptions.sign` hook: Authenticode-signs every Windows executable of
// the build (app, elevate.exe, uninstaller, installer) with the DigiCert KeyLocker key through jsign.

const { execFileSync } = require('child_process');

const REQUIRED_ENV = ['JSIGN_JAR', 'SM_HOST', 'SM_API_KEY', 'SM_CLIENT_CERT_FILE', 'SM_CLIENT_CERT_PASSWORD', 'JSIGN_CERT_ID'];
const TIMESTAMP_URL = 'http://timestamp.digicert.com';
// jsign reads `env:NAME` itself, so the credentials never reach the java command line every process can read
const STOREPASS_ENV = 'JSIGN_STOREPASS';

function buildJsignArgs(file, env) {
  return [
    '-jar', env.JSIGN_JAR,
    '--storetype', 'DIGICERTONE',
    '--keystore', env.SM_HOST.replace(/\/+$/, ''),
    '--storepass', `env:${STOREPASS_ENV}`,
    '--alias', env.JSIGN_CERT_ID,
    '--alg', 'SHA-256',
    '--tsaurl', TIMESTAMP_URL,
    '--tsmode', 'RFC3161',
    '--replace',
    file,
  ];
}

function buildJsignEnv(env) {
  return {
    ...env,
    [STOREPASS_ENV]: `${env.SM_API_KEY}|${env.SM_CLIENT_CERT_FILE}|${env.SM_CLIENT_CERT_PASSWORD}`,
  };
}

function signWindowsFile(configuration, { env = process.env, run = execFileSync, log = console.log } = {}) {
  const file = configuration.path;

  if (env.WIN_SIGN !== '1') {
    log(`Windows signing is off (WIN_SIGN is not 1), leaving ${file} unsigned`);
    return;
  }

  const missing = REQUIRED_ENV.filter((name) => !env[name]);
  if (missing.length) {
    throw new Error(`Windows signing is on but ${missing.join(', ')} is not set`);
  }

  log(`Signing ${file} with jsign`);
  try {
    run('java', buildJsignArgs(file, env), { env: buildJsignEnv(env), stdio: ['ignore', 'inherit', 'inherit'] });
  } catch (error) {
    throw new Error(`jsign failed to sign ${file} (exit status ${error.status ?? 'unknown'})`);
  }
}

module.exports = { sign: signWindowsFile, buildJsignArgs, buildJsignEnv, REQUIRED_ENV };
