// Portable test runner (works on every Node version, unlike `node --test <folder>`).
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.log(`The panel tests use Node's built-in SQLite and need Node 22.13+ (you have ${process.versions.node}).`);
  console.log('The bot itself runs fine on older Node: only the tests are skipped.');
  process.exit(0);
}

const dir = path.join(__dirname, '..', 'tests');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.test.js')).map((f) => path.join('tests', f));
const result = spawnSync(process.execPath, ['--no-warnings', '--test', '--test-timeout=60000', ...files], { stdio: 'inherit', cwd: path.join(__dirname, '..') });
process.exit(result.status ?? 1);
