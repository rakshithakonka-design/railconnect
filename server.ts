import express from 'express';
import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {spawn, spawnSync} from 'child_process';
import {fileURLToPath} from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const IS_WIN = process.platform === 'win32';

function loadDotEnvIfPresent(filePath: string) {
  if (!fs.existsSync(filePath)) return;
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!process.env[key]) {
        process.env[key] = val;
      }
    }
  } catch {
    // ignore unreadable .env file
  }
}

const CPP_DIR = path.join(__dirname, 'backend');
loadDotEnvIfPresent(path.join(__dirname, '.env'));
loadDotEnvIfPresent(path.join(CPP_DIR, '.env'));

function requireEnv(name: string): string {
  const val = (process.env[name] || '').trim();
  if (!val) {
    throw new Error(`FATAL: Missing required environment variable '${name}'. Check .env or backend/.env.`);
  }
  return val;
}

function validateStartupConfig() {
  const frontendPort = Number(process.env.PORT || process.env.FRONTEND_PORT || '3000');
  const cppPort = Number(process.env.CPP_PORT || '5000');
  if (!Number.isInteger(frontendPort) || frontendPort < 1 || frontendPort > 65535) {
    throw new Error(`FATAL: PORT/FRONTEND_PORT must be an integer between 1 and 65535 (got '${process.env.PORT || process.env.FRONTEND_PORT}').`);
  }
  if (!Number.isInteger(cppPort) || cppPort < 1 || cppPort > 65535) {
    throw new Error(`FATAL: CPP_PORT must be an integer between 1 and 65535 (got '${process.env.CPP_PORT}').`);
  }
  requireEnv('MONGODB_URI');
  requireEnv('MONGODB_DB');
  const secret = requireEnv('SECRET_KEY');
  if (secret.length < 32) {
    throw new Error('FATAL: SECRET_KEY must be at least 32 characters long.');
  }
  const adminEmail = requireEnv('ADMIN_EMAIL');
  if (!adminEmail.includes('@')) {
    throw new Error('FATAL: ADMIN_EMAIL must be a valid email address.');
  }
  const adminPassword = requireEnv('ADMIN_PASSWORD');
  if (adminPassword.length < 8) {
    throw new Error('FATAL: ADMIN_PASSWORD must be at least 8 characters long.');
  }
  return {frontendPort, cppPort};
}

const {frontendPort: PORT, cppPort: CPP_PORT} = validateStartupConfig();

const CPP_BIN_NAME = IS_WIN ? 'railconnect_server.exe' : 'railconnect_server';
const CMAKE_BUILD_DIR = path.join(CPP_DIR, 'build');
const CMAKE_BIN = path.join(CMAKE_BUILD_DIR, IS_WIN ? 'Release' : '', CPP_BIN_NAME);
const CMAKE_BIN_FLAT = path.join(CMAKE_BUILD_DIR, CPP_BIN_NAME);
const CPP_HASH_FILE = path.join(CPP_DIR, '.build_hash');

function resolveExistingBinary(): string | null {
  if (fs.existsSync(CMAKE_BIN)) return CMAKE_BIN;
  if (fs.existsSync(CMAKE_BIN_FLAT)) return CMAKE_BIN_FLAT;
  return null;
}

function computeCppSourceHash(): string {
  const sources = [
    path.join(CPP_DIR, 'CMakeLists.txt'),
    path.join(CPP_DIR, 'main.cpp'),
    path.join(CPP_DIR, 'json.hpp'),
    path.join(CPP_DIR, 'crypto.hpp'),
    path.join(CPP_DIR, 'validation.hpp'),
    path.join(CPP_DIR, 'models.hpp'),
    path.join(CPP_DIR, 'mongo_store.hpp'),
    path.join(CPP_DIR, 'store.hpp'),
    path.join(CPP_DIR, 'structures', 'linked_list.hpp'),
    path.join(CPP_DIR, 'structures', 'queue.hpp'),
    path.join(CPP_DIR, 'structures', 'priority_queue.hpp'),
    path.join(CPP_DIR, 'structures', 'hash_map.hpp'),
    path.join(CPP_DIR, 'structures', 'rail_rescue_graph.hpp'),
  ];
  const hash = crypto.createHash('sha256');
  for (const src of sources) {
    hash.update(src);
    if (fs.existsSync(src)) {
      hash.update(fs.readFileSync(src));
    }
  }
  return hash.digest('hex');
}

function hasCommand(cmd: string): boolean {
  const check = spawnSync(IS_WIN ? 'where' : 'which', [cmd], {stdio: 'ignore'});
  return check.status === 0;
}

function getBackendEnv(): NodeJS.ProcessEnv {
  const env = {...process.env};
  if (IS_WIN && fs.existsSync('C:\\msys64\\mingw64\\bin')) {
    env.PATH = `C:\\msys64\\mingw64\\bin;${env.PATH || ''}`;
  }
  return env;
}

function compileCppBackend(): string {
  if (!hasCommand('cmake')) {
    throw new Error(
      'FATAL: CMake is required to compile the C++17 RailConnect backend with the mandatory official MongoDB C++ driver (mongocxx / bsoncxx).'
    );
  }
  console.log('[cpp] Configuring CMake build (mandatory mongocxx / bsoncxx)...');
  const cfgArgs = [
    '-S',
    CPP_DIR,
    '-B',
    CMAKE_BUILD_DIR,
    '-DCMAKE_BUILD_TYPE=Release',
    `-DRAILCONNECT_ENABLE_CROW=${process.env.RAILCONNECT_ENABLE_CROW === 'ON' ? 'ON' : 'OFF'}`,
  ];
  if (IS_WIN && fs.existsSync('C:\\msys64\\mingw64')) {
    cfgArgs.push('-G', 'Ninja');
    cfgArgs.push('-DCMAKE_PREFIX_PATH=C:/msys64/mingw64');
    cfgArgs.push('-DCMAKE_C_COMPILER=C:/msys64/mingw64/bin/gcc.exe');
    cfgArgs.push('-DCMAKE_CXX_COMPILER=C:/msys64/mingw64/bin/g++.exe');
  }
  if (process.env.CMAKE_TOOLCHAIN_FILE) {
    cfgArgs.push(`-DCMAKE_TOOLCHAIN_FILE=${process.env.CMAKE_TOOLCHAIN_FILE}`);
  }
  const env = getBackendEnv();
  const cfg = spawnSync('cmake', cfgArgs, {stdio: 'inherit', env});
  if (cfg.status !== 0) {
    throw new Error(
      'FATAL: CMake configuration failed. Official MongoDB C++ driver (mongocxx / bsoncxx) is strictly required.'
    );
  }
  const bld = spawnSync('cmake', ['--build', CMAKE_BUILD_DIR, '--config', 'Release'], {stdio: 'inherit', env});
  if (bld.status !== 0) {
    throw new Error(`FATAL: CMake build failed with status ${bld.status}`);
  }
  const out = resolveExistingBinary();
  if (!out) throw new Error('FATAL: CMake build succeeded but railconnect_server binary was not found.');
  return out;
}

function ensureCppBinaryCompiled(): string {
  const expectedHash = computeCppSourceHash();
  const recordedHash = fs.existsSync(CPP_HASH_FILE)
    ? fs.readFileSync(CPP_HASH_FILE, 'utf8').trim()
    : '';
  const existing = resolveExistingBinary();

  if (process.env.RAILCONNECT_PRECOMPILED === '1' && existing) {
    if (!IS_WIN) {
      fs.chmodSync(existing, 0o755);
    }
    return existing;
  }

  if (!existing || recordedHash !== expectedHash) {
    const built = compileCppBackend();
    fs.writeFileSync(CPP_HASH_FILE, `${expectedHash}\n`, 'utf8');
    return built;
  }

  if (!IS_WIN) {
    try {
      fs.accessSync(existing, fs.constants.X_OK);
    } catch {
      fs.chmodSync(existing, 0o755);
    }
  }
  return existing;
}

let activeChild: ReturnType<typeof spawn> | null = null;
let childExitError: string | null = null;

function startCppBackend() {
  if (activeChild && !activeChild.killed) {
    activeChild.kill('SIGTERM');
    activeChild = null;
  }

  childExitError = null;
  const binPath = ensureCppBinaryCompiled();

  const child = spawn(binPath, [CPP_DIR], {
    cwd: CPP_DIR,
    env: {
      ...getBackendEnv(),
      CPP_PORT: String(CPP_PORT),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  activeChild = child;

  child.on('error', (err) => {
    childExitError = `Failed to start C++ backend: ${err.message}`;
    console.error(`[cpp] ${childExitError}`);
  });
  child.stdout.on('data', (chunk) => {
    process.stdout.write(`[cpp] ${chunk}`);
  });
  child.stderr.on('data', (chunk) => {
    process.stderr.write(`[cpp] ${chunk}`);
  });
  child.on('exit', (code) => {
    if (code !== null && code !== 0) {
      childExitError = `C++17 MongoDB backend exited with code ${code}`;
      console.error(`[cpp] ${childExitError}`);
    }
  });

  const cleanup = () => {
    if (activeChild && !activeChild.killed) {
      activeChild.kill('SIGTERM');
      activeChild = null;
    }
  };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
  process.on('exit', cleanup);

  return child;
}

async function waitForCppBackend(retries = 800): Promise<void> {
  for (let i = 0; i < retries; i++) {
    if (childExitError) {
      throw new Error(`FATAL: ${childExitError}`);
    }
    try {
      const status = await new Promise<number>((resolve) => {
        const req = http.get(`http://127.0.0.1:${CPP_PORT}/api/health`, (res) => {
          res.resume();
          resolve(res.statusCode || 0);
        });
        req.on('error', () => resolve(0));
        req.setTimeout(500, () => {
          req.destroy();
          resolve(0);
        });
      });
      if (status === 200) return;
      if (status === 503) {
        throw new Error('FATAL: MongoDB is disconnected or unavailable (/api/health returned 503). Startup aborted.');
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('FATAL:')) throw err;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`FATAL: Timed out waiting for C++17 MongoDB backend on 127.0.0.1:${CPP_PORT}.`);
}

async function startServer() {
  startCppBackend();
  await waitForCppBackend();

  const app = express();
  app.set('trust proxy', 1);

  // Proxy /api/* requests directly to the native C++17 MongoDB backend
  app.use('/api', (req, res) => {
    const targetPath = req.originalUrl;
    const headers: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(req.headers)) {
      if (v !== undefined && k.toLowerCase() !== 'host') {
        headers[k] = v;
      }
    }

    const proxyReq = http.request(
      {
        hostname: '127.0.0.1',
        port: CPP_PORT,
        path: targetPath,
        method: req.method,
        headers,
      },
      (proxyRes) => {
        res.status(proxyRes.statusCode || 500);
        for (const [key, val] of Object.entries(proxyRes.headers)) {
          if (val !== undefined && key.toLowerCase() !== 'transfer-encoding') {
            res.setHeader(key, val);
          }
        }
        proxyRes.pipe(res);
      }
    );

    proxyReq.on('error', (err) => {
      if (!res.headersSent) {
        res.status(502).json({error: `Backend service unavailable: ${err.message}`});
      }
    });

    req.pipe(proxyReq);
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`RailConnect server listening on http://localhost:${PORT} (C++17 MongoDB API on 127.0.0.1:${CPP_PORT})`);
  });
}

startServer().catch((err) => {
  console.error(err?.message || err);
  if (activeChild && !activeChild.killed) {
    activeChild.kill('SIGTERM');
  }
  process.exit(1);
});
