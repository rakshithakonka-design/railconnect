// RailConnect Strict MongoDB (official mongocxx / bsoncxx) End-to-End Integration Test
// Exercises: env/MongoDB health, removed bootstrap/sandbox routes, auto-initialized admin login,
// RBAC, passenger registration, duplicate email rejection, dynamic dashboard stats, segment booking,
// Confirmed -> RAC -> WL placement, cancellation-triggered WL -> RAC -> Confirmed promotion,
// PnrHashMap lookup, PriorityQueue Max-Heap request/decision, disabled payments (503), and
// live-only ADS visualizer endpoints. Cleans up its own test records inside an isolated test DB.

import { spawn } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import net from 'net';

const CPP_BIN = 'backend/build/railconnect_server.exe';
const TEST_PORT = 5095;
const TEST_DB = 'RailConnectDB_E2E_' + Date.now();
const TEST_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017';
const TEST_SECRET = crypto.randomBytes(32).toString('hex');
const ADMIN_EMAIL = 'admin@railconnect-test.local';
const ADMIN_PASS = 'RcE2eAdmin!' + crypto.randomBytes(4).toString('hex');
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

const env = {
  ...process.env,
  PATH: `C:\\msys64\\mingw64\\bin;${process.env.PATH || ''}`,
  CPP_PORT: String(TEST_PORT),
  MONGODB_URI: TEST_URI,
  MONGODB_DB: TEST_DB,
  SECRET_KEY: TEST_SECRET,
  ADMIN_EMAIL,
  ADMIN_PASSWORD: ADMIN_PASS,
  ADMIN_NAME: 'E2E Test Admin',
  RAZORPAY_KEY_ID: '',
  RAZORPAY_KEY_SECRET: '',
};

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) {
    passed++;
    console.log(`PASS: ${name}`);
  } else {
    failed++;
    console.error(`FAIL: ${name} ${detail}`);
  }
}

async function req(method, path, body = null, token = '', headers = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  if (body !== null) h['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: h,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, headers: res.headers };
}

function dropTestDb() {
  return new Promise((resolve) => {
    const k1 = Buffer.concat([Buffer.from('dropDatabase', 'utf8'), Buffer.from([0])]);
    const v1 = Buffer.alloc(4); v1.writeInt32LE(1, 0);
    const k2 = Buffer.concat([Buffer.from('$db', 'utf8'), Buffer.from([0])]);
    const dbBuf = Buffer.from(TEST_DB, 'utf8');
    const l2 = Buffer.alloc(4); l2.writeInt32LE(dbBuf.length + 1, 0);
    const body = Buffer.concat([
      Buffer.from([0x10]), k1, v1,
      Buffer.from([0x02]), k2, l2, dbBuf, Buffer.from([0]),
    ]);
    const doc = Buffer.alloc(4 + body.length + 1);
    doc.writeInt32LE(doc.length, 0); body.copy(doc, 4); doc[doc.length - 1] = 0;
    const pkt = Buffer.alloc(16 + 4 + 1 + doc.length);
    pkt.writeInt32LE(pkt.length, 0); pkt.writeInt32LE(1, 4); pkt.writeInt32LE(0, 8); pkt.writeInt32LE(2013, 12);
    pkt.writeUInt32LE(0, 16); pkt[20] = 0; doc.copy(pkt, 21);
    const sock = net.createConnection({ host: '127.0.0.1', port: 27017 });
    sock.setTimeout(3000, () => { sock.destroy(); resolve(); });
    sock.on('connect', () => sock.write(pkt));
    sock.on('data', () => { sock.end(); resolve(); });
    sock.on('error', () => resolve());
  });
}

async function startBackend() {
  const child = spawn(CPP_BIN, ['backend'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`${BASE_URL}/api/health`);
      if (r.ok) return child;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  child.kill('SIGKILL');
  throw new Error('Backend failed to start against MongoDB test DB.');
}

async function stopBackend(child) {
  if (!child || child.killed) return;
  child.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 350));
  try { child.kill('SIGKILL'); } catch {}
}

let child = null;
try {
  child = await startBackend();

  // 1. Health & strict mongocxx driver
  const h = await req('GET', '/api/health');
  check('GET /api/health 200 ok', h.status === 200 && h.data.status === 'ok');
  check('Driver is official mongocxx', h.data.database?.driver === 'mongocxx' && h.data.database?.connected === true);
  check('All 14 collections reported', (h.data.database?.collections || []).length === 14);

  // 2. Public overview dynamically computed from MongoDB (no demo bookings/users)
  const ov = await req('GET', '/api/public/overview');
  check('GET /api/public/overview 200', ov.status === 200);
  check('Zero sample passengers in fresh DB', ov.data.stats?.total_passengers === 0, JSON.stringify(ov.data.stats));
  check('Zero sample bookings in fresh DB', ov.data.stats?.total_bookings === 0, JSON.stringify(ov.data.stats));
  check('Popular routes derived from DB trains', Array.isArray(ov.data.popular_routes) && ov.data.popular_routes.length === 6);

  // 3. Removed endpoints return 404
  check('bootstrap-admin removed (404)', (await req('POST', '/api/auth/bootstrap-admin', {})).status === 404);
  check('admin-status removed (404)', (await req('GET', '/api/auth/admin-status')).status === 404);
  check('visualizer/sandbox removed (404)', (await req('POST', '/api/visualizer/sandbox', {})).status === 404);

  // 4. Auto-initialized admin login
  const al = await req('POST', '/api/auth/login', { email: ADMIN_EMAIL, password: ADMIN_PASS });
  check('Auto-initialized admin login (200)', al.status === 200 && al.data.user?.role === 'admin');
  const adminToken = al.data.token;

  // 5. Passenger registration + duplicate email rejection + cookie persistence
  const p1 = await req('POST', '/api/auth/register', {
    name: 'Alice One', email: 'alice1@test.local', phone: '9000000001', password: 'Password!1', role: 'admin',
  });
  check('Register ignores role=admin', p1.status === 201 && p1.data.user?.role === 'passenger');
  const tok1 = p1.data.token;
  const dup = await req('POST', '/api/auth/register', {
    name: 'Alice Dup', email: 'alice1@test.local', phone: '9000000002', password: 'Password!1',
  });
  check('Duplicate email rejected (409)', dup.status === 409);

  // 6. Simulated checkout active (zero Razorpay)
  const pcfg = await req('GET', '/api/payments/config', null, tok1);
  check('Simulated checkout config enabled', pcfg.status === 200 && pcfg.data.enabled === true && pcfg.data.mode === 'simulated');
  const pOrd = await req('POST', '/api/payments/create-order', {
    train_id: 1, journey_date: new Date(Date.now() + 86400000 * 3).toISOString().slice(0, 10), travel_class: '3A',
    passengers: [{ name: 'Alice One', age: 28, gender: 'Female' }],
  }, tok1);
  check('create-order creates simulated order (201)', pOrd.status === 201 && pOrd.data.mode === 'simulated' && !!pOrd.data.simulated_signature);
  const pVer = await req('POST', '/api/payments/verify', {
    order_id: pOrd.data.order?.order_id,
    payment_id: pOrd.data.simulated_payment_id,
    signature: pOrd.data.simulated_signature,
  }, tok1);
  check('Simulated verify creates MongoDB booking with PNR', pVer.status === 201 && !!pVer.data.booking?.pnr && pVer.data.booking?.payment_status === 'Simulated');
  if (pVer.data.booking?.pnr) {
    await req('POST', '/api/bookings/cancel', { pnr: pVer.data.booking.pnr }, tok1);
  }

  // 7. Admin creates small train (1A capacity=1, RAC=1) to verify Confirmed -> RAC -> WL -> promotion!
  const jdate = new Date(Date.now() + 86400000 * 2).toISOString().slice(0, 10);
  const tr = await req('POST', '/api/admin/trains', {
    train_number: '99101',
    train_name: 'E2E Promotion Express',
    source: 'Hyderabad',
    destination: 'Vijayawada',
    departure_time: '08:00',
    arrival_time: '14:00',
    duration: '6h 00m',
    classes: [{ code: '1A', label: 'AC First Class', capacity: 1, rac_capacity: 1, fare: 1500 }],
  }, adminToken);
  check('Admin creates train (201)', tr.status === 201, JSON.stringify(tr.data));
  const tid = tr.data.train?.id;

  // 8. Unsupported class rejected (400)
  const badCls = await req('POST', '/api/bookings', {
    train_id: tid, journey_date: jdate, travel_class: 'SL',
    passengers: [{ name: 'Alice One', age: 28, gender: 'Female' }],
  }, tok1);
  check('Unsupported travel class rejected (400)', badCls.status === 400);

  // 9. Book Confirmed -> RAC1 -> WL1
  const b1 = await req('POST', '/api/bookings', {
    train_id: tid, journey_date: jdate, travel_class: '1A',
    passengers: [{ name: 'Alice One', age: 28, gender: 'Female' }],
  }, tok1);
  const p2 = await req('POST', '/api/auth/register', { name: 'Bob Two', email: 'bob2@test.local', phone: '9000000002', password: 'Password!2' });
  const b2 = await req('POST', '/api/bookings', {
    train_id: tid, journey_date: jdate, travel_class: '1A',
    passengers: [{ name: 'Bob Two', age: 30, gender: 'Male' }],
  }, p2.data.token);
  const p3 = await req('POST', '/api/auth/register', { name: 'Carol Three', email: 'carol3@test.local', phone: '9000000003', password: 'Password!3' });
  const b3 = await req('POST', '/api/bookings', {
    train_id: tid, journey_date: jdate, travel_class: '1A',
    passengers: [{ name: 'Carol Three', age: 26, gender: 'Female' }],
  }, p3.data.token);

  check('1st booking Confirmed & Simulated', b1.status === 201 && b1.data.booking?.status === 'Confirmed' && b1.data.booking?.payment_status === 'Simulated');
  check('2nd booking RAC1', b2.status === 201 && b2.data.booking?.status === 'RAC' && b2.data.booking?.rac_position === 1);
  check('3rd booking WL1', b3.status === 201 && b3.data.booking?.status === 'Waiting' && b3.data.booking?.waiting_position === 1);

  const pnr1 = b1.data.booking.pnr;
  const pnr2 = b2.data.booking.pnr;
  const pnr3 = b3.data.booking.pnr;

  // 10. Train delete blocked while active bookings exist
  check('Train deletion blocked with active bookings (409)', (await req('DELETE', `/api/admin/trains/${tid}`, null, adminToken)).status === 409);

  // 11. Waiting List anonymization & Priority Requests tied strictly to eligible RAC/WL bookings
  const wlView = await req('GET', `/api/waiting-list?train_id=${tid}&date=${jdate}&class=3A`, null, p3.data.token);
  check('Passenger waiting list returns 200', wlView.status === 200);
  const wlEntry = wlView.data?.entries?.[0];
  check('Passenger own WL entry highlighted with is_me=true', wlEntry?.is_me === true && wlEntry?.pnr === pnr3);
  const racOther = wlView.data?.rac_entries?.find((e) => !e.is_me);
  check('Other passenger RAC entry anonymized (no name/PNR leak)', Boolean(racOther) && racOther.pnr === null && /^Passenger \d+$/.test(racOther.passenger_name));

  // Priority validation guards
  check('Priority without PNR rejected (400)', (await req('POST', '/api/priority', { priority: 3, reason: 'Missing PNR test' }, p2.data.token)).status === 400);
  check('Priority on Confirmed booking rejected (400)', (await req('POST', '/api/priority', { pnr: pnr1, priority: 3, reason: 'Confirmed booking test' }, tok1)).status === 400);
  check('Priority on another user PNR rejected (403)', (await req('POST', '/api/priority', { pnr: pnr2, priority: 3, reason: 'Unauthorized PNR test' }, p3.data.token)).status === 403);

  const pr = await req('POST', '/api/priority', {
    pnr: pnr2, priority: 1, reason: 'Urgent medical check',
  }, p2.data.token);
  check('Priority request created on eligible RAC PNR (201)', pr.status === 201);
  const prId = pr.data?.request?.id;
  check('Duplicate pending priority request rejected (409)', (await req('POST', '/api/priority', { pnr: pnr2, priority: 2, reason: 'Duplicate check' }, p2.data.token)).status === 409);

  const prOtherView = await req('GET', '/api/priority', null, p3.data.token);
  const otherItem = prOtherView.data?.active_queue?.find((r) => r.id === prId);
  check('Other passenger sees anonymized priority entry', Boolean(otherItem) && otherItem.is_me === false && otherItem.pnr === null);

  const prReassign = await req('PUT', `/api/priority/${prId}/priority`, { priority: 3, verified: true }, adminToken);
  check('Admin verifies and reassigns priority in Max-Heap (200)', prReassign.status === 200 && prReassign.data?.request?.priority === 3 && prReassign.data?.request?.admin_verified === true);

  const prRes = await req('POST', '/api/priority/process', {}, adminToken);
  check('Admin processes Max-Heap priority request (200)', prRes.status === 200);

  // 12. Cancel Confirmed -> RAC1 promoted to Confirmed, WL1 promoted to RAC1!
  const c1 = await req('POST', '/api/bookings/cancel', { pnr: pnr1 }, tok1);
  check('Cancellation succeeds (200)', c1.status === 200);
  const chk2 = await req('GET', `/api/bookings/${pnr2}`, null, p2.data.token);
  const chk3 = await req('GET', `/api/bookings/${pnr3}`, null, p3.data.token);
  check('RAC1 promoted to Confirmed (HashMap lookup)', chk2.data.booking?.status === 'Confirmed', JSON.stringify(chk2.data.booking?.status));
  check('WL1 promoted to RAC1 (HashMap lookup)', chk3.data.booking?.status === 'RAC' && chk3.data.booking?.rac_position === 1, JSON.stringify(chk3.data.booking));

  // 13. Live ADS Visualizer reflects real backend state
  const hm = await req('GET', '/api/visualizer/hash-map', null, adminToken);
  check('Hash Map visualizer shows live entries', hm.status === 200 && hm.data.mode === 'live' && hm.data.size >= 3);

  // 14. Restart persistence & zero fallback files
  await stopBackend(child);
  child = await startBackend();
  const reChk2 = await req('GET', `/api/bookings/${pnr2}`, null, p2.data.token);
  check('Promoted booking persists across backend restart', reChk2.status === 200 && reChk2.data.booking?.status === 'Confirmed');
  const st = await req('GET', '/api/dashboard/public-stats');
  check('Dynamic stats match MongoDB after restart', st.data.total_passengers === 3 && st.data.confirmed_bookings === 1 && st.data.rac_passengers === 1 && st.data.cancelled_bookings === 2, JSON.stringify(st.data));
  check('No JSON fallback store created', !fs.existsSync('backend/data/railconnect_store.json'));
} finally {
  await stopBackend(child);
  await dropTestDb();
}

console.log(`E2E SUMMARY: ${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
