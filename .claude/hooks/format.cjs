const { readFileSync, realpathSync, statSync } = require('node:fs');
const { resolve, relative, sep } = require('node:path');
const { spawnSync } = require('node:child_process');

const root = realpathSync(resolve(__dirname, '../..'));
const { tool_input: input } = JSON.parse(readFileSync(0, 'utf8'));
if (typeof input?.file_path !== 'string') process.exit(0);

let file;
try {
  file = realpathSync(input.file_path);
  if (!statSync(file).isFile()) process.exit(0);
} catch {
  process.exit(0);
}

const name = relative(root, file).replaceAll(sep, '/');
if (!/^(?:index\.html|(?:css|js)\/.+\.(?:css|js))$/.test(name)) process.exit(0);

const prettier = resolve(root, 'node_modules/prettier/bin/prettier.cjs');
const result = spawnSync(process.execPath, [prettier, '--write', '--', file], {
  cwd: root,
  stdio: 'inherit',
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
