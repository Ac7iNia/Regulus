import { existsSync, statSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
function newest(path) {
  const info = statSync(path);
  return info.isDirectory() ? Math.max(info.mtimeMs, ...readdirSync(path).map(name => newest(path + '/' + name))) : info.mtimeMs;
}
const output = 'packages/kernel/generated/math_kernel.wasm';
if (!existsSync(output) || statSync(output).mtimeMs < Math.max(newest('crates/math-kernel/src'), newest('crates/math-kernel/Cargo.toml'), newest('Cargo.toml'), newest('Cargo.lock'))) {
  const result = spawnSync(process.execPath, ['scripts/rust.mjs', 'build'], { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
