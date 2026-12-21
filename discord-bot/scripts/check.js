// Offline sanity check: syntax of every file and that every relative require() points at a real file.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const files = [];
const walk = (dir) => {
  for (const name of fs.readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) walk(full);
    else if (name.endsWith('.js')) files.push(full);
  }
};
walk(root);

let problems = 0;
for (const file of files) {
  const rel = path.relative(root, file);
  const syntax = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (syntax.status !== 0) { problems += 1; console.error(`SYNTAX  ${rel}\n${syntax.stderr}`); }
  const text = fs.readFileSync(file, 'utf8');
  for (const m of text.matchAll(/require\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g)) {
    const target = path.resolve(path.dirname(file), m[1]);
    if (!fs.existsSync(target) && !fs.existsSync(`${target}.js`) && !fs.existsSync(path.join(target, 'index.js'))) {
      problems += 1; console.error(`REQUIRE ${rel}: cannot resolve "${m[1]}"`);
    }
  }
}
console.log(`${files.length} files checked, ${problems} problem(s).`);
process.exit(problems === 0 ? 0 : 1);
