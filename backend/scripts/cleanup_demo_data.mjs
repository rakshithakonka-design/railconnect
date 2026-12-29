/**
 * RailConnect — Safe Academic Demonstration Data Cleanup Script
 * -------------------------------------------------------------
 * Removes ONLY fictional `@demo.railconnect.local` passenger accounts and
 * records owned by those demo accounts from MongoDB. Never touches real user
 * accounts, administrator accounts, trains, or stations.
 *
 * Uses MongoDB OP_MSG directly against the configured MONGODB_URI / MONGODB_DB
 * so targeted deletions execute cleanly without touching unrelated collections.
 * Restart `npm run dev` afterwards so the C++17 in-memory data structures
 * reload cleanly from MongoDB.
 *
 * Usage:
 *   npm run demo:cleanup
 */

import fs from 'fs';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEMO_DOMAIN = '@demo.railconnect.local';

function loadEnv(filePath) {
  const out = {};
  if (!fs.existsSync(filePath)) return out;
  for (const raw of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq > 0) out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return out;
}

const env = {
  ...loadEnv(path.resolve(__dirname, '..', '..', '.env')),
  ...loadEnv(path.resolve(__dirname, '..', '.env')),
  ...process.env,
};

const mongoUri = env.MONGODB_URI || 'mongodb://127.0.0.1:27017';
const dbName = env.MONGODB_DB || 'RailConnectDB';
const parsed = new URL(mongoUri);
const host = parsed.hostname || '127.0.0.1';
const port = Number(parsed.port || 27017);

function encodeCString(s) {
  return Buffer.concat([Buffer.from(s, 'utf8'), Buffer.from([0])]);
}
function encodeBsonVal(k, v) {
  if (typeof v === 'number') {
    const b = Buffer.alloc(4);
    b.writeInt32LE(v, 0);
    return Buffer.concat([Buffer.from([0x10]), encodeCString(k), b]);
  }
  if (typeof v === 'string') {
    const sb = Buffer.from(v, 'utf8');
    const l = Buffer.alloc(4);
    l.writeInt32LE(sb.length + 1, 0);
    return Buffer.concat([Buffer.from([0x02]), encodeCString(k), l, sb, Buffer.from([0])]);
  }
  if (Array.isArray(v)) {
    const d = encodeBsonDoc(v.map((x, i) => [String(i), x]));
    return Buffer.concat([Buffer.from([0x04]), encodeCString(k), d]);
  }
  if (v && typeof v === 'object') {
    return Buffer.concat([Buffer.from([0x03]), encodeCString(k), encodeBsonDoc(Object.entries(v))]);
  }
  throw new Error(`Unsupported BSON value type for key '${k}'`);
}
function encodeBsonDoc(entries) {
  const body = Buffer.concat(entries.map(([k, v]) => encodeBsonVal(k, v)));
  const out = Buffer.alloc(4 + body.length + 1);
  out.writeInt32LE(out.length, 0);
  body.copy(out, 4);
  out[out.length - 1] = 0;
  return out;
}
function decodeBsonDoc(buf, offset = 0) {
  const totalLen = buf.readInt32LE(offset);
  let pos = offset + 4;
  const end = offset + totalLen - 1;
  const obj = {};
  while (pos < end) {
    const t = buf[pos++];
    if (t === 0) break;
    const nul = buf.indexOf(0, pos);
    const k = buf.toString('utf8', pos, nul);
    pos = nul + 1;
    if (t === 0x01) { obj[k] = buf.readDoubleLE(pos); pos += 8; }
    else if (t === 0x02) { const l = buf.readInt32LE(pos); pos += 4; obj[k] = buf.toString('utf8', pos, pos + l - 1); pos += l; }
    else if (t === 0x03) { const d = decodeBsonDoc(buf, pos); obj[k] = d.obj; pos += d.len; }
    else if (t === 0x04) { const d = decodeBsonDoc(buf, pos); obj[k] = Object.values(d.obj); pos += d.len; }
    else if (t === 0x08) { obj[k] = buf[pos++] !== 0; }
    else if (t === 0x0a) { obj[k] = null; }
    else if (t === 0x10) { obj[k] = buf.readInt32LE(pos); pos += 4; }
    else if (t === 0x12) { obj[k] = Number(buf.readBigInt64LE(pos)); pos += 8; }
    else { pos += 0; throw new Error(`Unsupported BSON type 0x${t.toString(16)} for key '${k}'`); }
  }
  return { obj, len: totalLen };
}

let reqId = 1;
function cmd(entries) {
  return new Promise((resolve, reject) => {
    const doc = encodeBsonDoc(entries);
    const pkt = Buffer.alloc(21 + doc.length);
    pkt.writeInt32LE(pkt.length, 0);
    pkt.writeInt32LE(reqId++, 4);
    pkt.writeInt32LE(0, 8);
    pkt.writeInt32LE(2013, 12);
    pkt.writeUInt32LE(0, 16);
    pkt[20] = 0;
    doc.copy(pkt, 21);
    const sock = net.createConnection({ host, port });
    let recv = Buffer.alloc(0);
    sock.setTimeout(5000, () => { sock.destroy(); reject(new Error('MongoDB command timed out')); });
    sock.on('connect', () => sock.write(pkt));
    sock.on('data', (c) => {
      recv = Buffer.concat([recv, c]);
      if (recv.length >= 4 && recv.length >= recv.readInt32LE(0)) {
        sock.end();
        resolve(decodeBsonDoc(recv, 21).obj);
      }
    });
    sock.on('error', reject);
  });
}

async function main() {
  console.log(`[demo-cleanup] Scanning MongoDB '${dbName}' at ${host}:${port} for '${DEMO_DOMAIN}' records...`);
  const usersRes = await cmd([['find', 'users'], ['projection', { id: 1, email: 1, role: 1 }], ['$db', dbName]]);
  const demoUsers = (usersRes.cursor?.firstBatch || []).filter(
    (u) => u.role === 'passenger' && String(u.email || '').toLowerCase().endsWith(DEMO_DOMAIN)
  );

  if (demoUsers.length === 0) {
    console.log('[demo-cleanup] No demo passenger records found. Nothing to remove.');
    return;
  }

  const demoIds = demoUsers.map((u) => u.id);
  // Collect demo booking PNRs so we can also cleanly remove their seat_inventory entries
  const bkRes = await cmd([['find', 'bookings'], ['filter', { user_id: { $in: demoIds } }], ['projection', { pnr: 1 }], ['$db', dbName]]);
  const demoPnrs = (bkRes.cursor?.firstBatch || []).map((b) => b.pnr).filter(Boolean);

  const summary = {};
  for (const col of ['bookings', 'waiting_lists', 'rac_entries', 'priority_requests', 'notifications', 'cancellations', 'payments', 'activity_log']) {
    const r = await cmd([['delete', col], ['deletes', [{ q: { user_id: { $in: demoIds } }, limit: 0 }]], ['$db', dbName]]);
    summary[col] = r.n || 0;
  }
  if (demoPnrs.length > 0) {
    const sr = await cmd([['delete', 'seat_inventory'], ['deletes', [{ q: { pnr: { $in: demoPnrs } }, limit: 0 }]], ['$db', dbName]]);
    summary.seat_inventory = sr.n || 0;
  }
  const ur = await cmd([['delete', 'users'], ['deletes', [{ q: { id: { $in: demoIds } }, limit: 0 }]], ['$db', dbName]]);
  summary.users = ur.n || 0;

  console.log('[demo-cleanup] Removed demo records only:', JSON.stringify(summary));
  console.log('[demo-cleanup] All real user accounts, administrator accounts, trains, and stations were preserved.');
  console.log('[demo-cleanup] IMPORTANT: Restart `npm run dev` so the in-memory C++17 data structures reload cleanly.');
}

main().catch((err) => {
  console.error('[demo-cleanup] ERROR:', err?.message || err);
  process.exit(1);
});
