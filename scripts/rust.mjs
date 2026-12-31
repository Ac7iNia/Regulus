import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, delimiter } from 'node:path';

const operation = process.argv[2];
const cargoDirectory = join(homedir(), '.cargo', 'bin');
const cargo = join(cargoDirectory, process.platform === 'win32' ? 'cargo.exe' : 'cargo');
const toolchain = process.env.PROJECTIVE3D_RUST_TOOLCHAIN
  ?? (process.platform === 'win32' ? 'stable-x86_64-pc-windows-gnu' : 'stable');
const gccDirectory = process.env.PROJECTIVE3D_GCC_DIR ?? 'C:\\msys64\\ucrt64\\bin';
const env = { ...process.env, PATH: [cargoDirectory, ...(process.platform === 'win32' ? [gccDirectory] : []), process.env.PATH ?? ''].join(delimiter) };
const commands = {
  test: ['test', '--workspace', '--locked'],
  build: ['build', '--workspace', '--release', '--target', 'wasm32-unknown-unknown', '--locked'],
  check: ['check', '--workspace', '--locked'],
  fmt: ['fmt', '--all', '--', '--check'],
};
if (!commands[operation]) throw new Error('Expected test, build, check or fmt');
if (!existsSync(cargo)) throw new Error('Rust is missing. Install rustup and the wasm32-unknown-unknown target.');
const result = spawnSync(cargo, [`+${toolchain}`, ...commands[operation]], { env, stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
if (operation === 'build') {
  mkdirSync('packages/kernel/generated', { recursive: true });
  copyFileSync('target/wasm32-unknown-unknown/release/projective3d_math_kernel.wasm', 'packages/kernel/generated/math_kernel.wasm');
  console.log('WASM: packages/kernel/generated/math_kernel.wasm');
}
