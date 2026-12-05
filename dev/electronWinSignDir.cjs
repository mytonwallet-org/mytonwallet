// Signs the app executable of a prepackaged win-unpacked directory, the step electron-builder skips
// with --prepackaged. Usage: node electronWinSignDir.cjs <win-unpacked dir>

const fs = require('fs');
const path = require('path');
const { sign } = require('./electronWinSign.cjs');

const APP_EXECUTABLE = 'My Wallet.exe';

function signDirectory(dir, options) {
  const executables = fs.readdirSync(dir, { recursive: true }).filter((name) => name.toLowerCase().endsWith('.exe'));
  // The directory comes from a job that runs every app dependency, so any other executable in it is a
  // file someone wants signed with our key
  const unexpected = executables.filter((name) => name !== APP_EXECUTABLE);
  if (unexpected.length) throw new Error(`${dir} carries unexpected executables: ${unexpected.join(', ')}`);
  if (!executables.length) throw new Error(`${dir} carries no ${APP_EXECUTABLE}`);
  sign({ path: path.join(dir, APP_EXECUTABLE) }, options);
}

if (require.main === module) {
  signDirectory(path.resolve(process.argv[2]));
}

module.exports = { signDirectory };
