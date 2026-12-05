/* eslint-disable @typescript-eslint/no-require-imports, no-console */

require('@babel/register')({
  extensions: ['.js', '.ts'],
});

const { access } = require('node:fs/promises');
const { createLockedJsonFileStore } = require('./lockedJsonFile');

async function waitForFile(filePath) {
  while (true) {
    try {
      await access(filePath);
      return;
    } catch (err) {
      if (err && err.code !== 'ENOENT') {
        throw err;
      }

      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }
}

async function main() {
  const [filePath, startPath, count] = process.argv.slice(2);
  const store = createLockedJsonFileStore({ filePath });

  await waitForFile(startPath);

  for (let i = 0; i < Number(count); i++) {
    await store.mutate(async (data) => {
      const current = data.count ?? 0;
      // A read-modify-write that takes a while, so overlapping holders would lose updates
      await new Promise((resolve) => setTimeout(resolve, 10));
      data.count = current + 1;
    });
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
