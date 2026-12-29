// Local-only administrator credential reset launcher.
// Invokes the compiled C++17 backend with --reset-admin (never exposed as an HTTP route).
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isWin = process.platform === 'win32';
const bin = path.join(__dirname, 'build', isWin ? 'railconnect_server.exe' : 'railconnect_server');
const releaseBin = path.join(__dirname, 'build', 'Release', isWin ? 'railconnect_server.exe' : 'railconnect_server');
const target = fs.existsSync(releaseBin) ? releaseBin : bin;

if (!fs.existsSync(target)) {
  console.error('[reset-admin] Compiled backend binary not found. Build via CMake first.');
  process.exit(1);
}

const env = { ...process.env };
if (isWin && fs.existsSync('C:\\msys64\\mingw64\\bin')) {
  env.PATH = `C:\\msys64\\mingw64\\bin;${env.PATH || ''}`;
}

const result = spawnSync(target, ['--reset-admin', __dirname], {
  stdio: 'inherit',
  env,
});
process.exit(result.status ?? 1);
