/**
 * RailConnect — Explicitly Labelled Academic Demonstration Data Initializer
 * --------------------------------------------------------------------------
 * This script is intentionally SEPARATE from normal application startup.
 * It uses ONLY normal HTTP API endpoints (never direct DB inserts), so every
 * booking, RAC allocation, waiting-list entry, cancellation, automatic
 * promotion, and priority request executes real C++17 validation and ADS logic
 * and persists cleanly to MongoDB.
 *
 * All fictional accounts use the `@demo.railconnect.local` domain so they are
 * clearly identifiable and can be safely removed via `npm run demo:cleanup`
 * without affecting real user accounts or bookings.
 *
 * Idempotent: safe to run multiple times without creating duplicate records.
 *
 * Usage:
 *   npm run demo:seed
 *   (Optional env: DEMO_API_BASE=http://127.0.0.1:3000)
 */

const API_BASE = (process.env.DEMO_API_BASE || 'http://127.0.0.1:3000').replace(/\/$/, '');
const DEMO_PASS = 'DemoPass!2026';

const DEMO_USERS = [
  { name: 'Aarav Demo', email: 'aarav.demo@demo.railconnect.local', phone: '9800000101', age: 29, gender: 'Male' },
  { name: 'Priya Demo', email: 'priya.demo@demo.railconnect.local', phone: '9800000102', age: 26, gender: 'Female' },
  { name: 'Rohan Demo', email: 'rohan.demo@demo.railconnect.local', phone: '9800000103', age: 34, gender: 'Male' },
  { name: 'Sneha Demo', email: 'sneha.demo@demo.railconnect.local', phone: '9800000104', age: 31, gender: 'Female' },
  { name: 'Vikram Demo', email: 'vikram.demo@demo.railconnect.local', phone: '9800000105', age: 42, gender: 'Male' },
  { name: 'Meera Demo', email: 'meera.demo@demo.railconnect.local', phone: '9800000106', age: 38, gender: 'Female' },
  { name: 'Ananya Demo', email: 'ananya.demo@demo.railconnect.local', phone: '9800000107', age: 24, gender: 'Female' },
  { name: 'Karthik Demo', email: 'karthik.demo@demo.railconnect.local', phone: '9800000108', age: 33, gender: 'Male' },
];

function dateOffsetISO(days) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function api(method, path, body = null, token = '') {
  const headers = { 'X-Requested-With': 'XMLHttpRequest' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== null) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

async function ensureDemoUser(spec) {
  const reg = await api('POST', '/api/auth/register', {
    name: spec.name,
    email: spec.email,
    phone: spec.phone,
    password: DEMO_PASS,
  });
  if (reg.ok && reg.data?.token) {
    return { ...spec, token: reg.data.token, id: reg.data.user.id, created: true };
  }
  if (reg.status === 409) {
    const login = await api('POST', '/api/auth/login', {
      email: spec.email,
      password: DEMO_PASS,
    });
    if (!login.ok || !login.data?.token) {
      throw new Error(`Demo user ${spec.email} exists but login failed: ${login.data?.error || login.status}`);
    }
    return { ...spec, token: login.data.token, id: login.data.user.id, created: false };
  }
  throw new Error(`Failed to register ${spec.email}: ${reg.data?.error || reg.status}`);
}

async function ensureBooking(user, trainId, jdate, travelClass, opts = {}) {
  const existing = await api('GET', `/api/bookings?scope=mine&train_id=${trainId}&date=${jdate}`, null, user.token);
  const dup = (existing.data?.bookings || []).find(
    (b) =>
      b.passenger_name === user.name &&
      b.travel_class === travelClass &&
      b.status !== 'Cancelled'
  );
  if (dup) {
    return { booking: dup, created: false };
  }
  const payload = {
    train_id: trainId,
    journey_date: jdate,
    travel_class: travelClass,
    passengers: [
      {
        name: user.name,
        age: user.age,
        gender: user.gender,
        berth_preference: opts.berth_preference || 'No Preference',
      },
    ],
    ...(opts.boarding_station ? { boarding_station: opts.boarding_station } : {}),
    ...(opts.destination_station ? { destination_station: opts.destination_station } : {}),
  };
  const res = await api('POST', '/api/bookings', payload, user.token);
  if (!res.ok) {
    throw new Error(`Booking failed for ${user.name} on train #${trainId} ${travelClass}: ${res.data?.error || res.status}`);
  }
  return { booking: res.data.booking, created: true };
}

async function ensurePriority(user, pnr, priority, reason) {
  const existing = await api('GET', '/api/priority', null, user.token);
  const dup = (existing.data?.active_queue || []).find(
    (p) => p.is_me && p.pnr === pnr && p.status === 'Pending'
  );
  if (dup) return { request: dup, created: false };
  const res = await api(
    'POST',
    '/api/priority',
    { pnr, priority, reason },
    user.token
  );
  if (res.status === 409) return { request: null, created: false };
  if (!res.ok) {
    throw new Error(`Priority request failed for ${user.name} (${pnr}): ${res.data?.error || res.status}`);
  }
  return { request: res.data.request, created: true };
}

async function main() {
  console.log(`[demo-seed] Connecting to RailConnect API at ${API_BASE}...`);
  const health = await api('GET', '/api/health');
  if (!health.ok) {
    throw new Error(`RailConnect server is not healthy at ${API_BASE}/api/health. Start the app with 'npm run dev' first.`);
  }

  // 1. Register / authenticate fictional demo passengers
  const users = [];
  let createdUsers = 0;
  for (const spec of DEMO_USERS) {
    const u = await ensureDemoUser(spec);
    if (u.created) createdUsers++;
    users.push(u);
  }
  console.log(`[demo-seed] Demo accounts ready: ${users.length} (${createdUsers} newly created).`);

  // 2. Discover trains by train_number from the live API
  const trRes = await api('GET', '/api/trains', null, users[0].token);
  if (!trRes.ok) throw new Error('Unable to load trains from /api/trains');
  const byNumber = new Map((trRes.data?.trains || []).map((t) => [String(t.train_number), t]));

  const t12002 = byNumber.get('12002'); // New Delhi -> Bhopal (3A cap=4, 2A cap=2)
  const t12951 = byNumber.get('12951'); // Mumbai Central -> New Delhi (3A cap=6)
  const t12627 = byNumber.get('12627'); // Bengaluru -> New Delhi (2A cap=2)
  const t12759 = byNumber.get('12759'); // Hyderabad -> Bengaluru

  const d1 = dateOffsetISO(1);
  const d2 = dateOffsetISO(2);
  let bookingsCreated = 0;
  let cancellationsCreated = 0;
  let prioritiesCreated = 0;

  // 3. Train 12002 (3A) on d1 — fill Confirmed + RAC + Waiting List naturally!
  if (t12002) {
    for (const u of users) {
      const r = await ensureBooking(u, t12002.id, d1, '3A');
      if (r.created) bookingsCreated++;
    }
    // Check if there is already a demo cancelled record; if not, cancel one 12002 2A booking after creating it
    const existingAll = await api('GET', `/api/bookings?scope=mine&train_id=${t12002.id}&date=${d2}`, null, users[5].token);
    const hasCancelled = (existingAll.data?.bookings || []).some((b) => b.status === 'Cancelled' && b.travel_class === '2A');
    if (!hasCancelled) {
      const r = await ensureBooking(users[5], t12002.id, d2, '2A');
      if (r.created) {
        bookingsCreated++;
        const c = await api('POST', '/api/bookings/cancel', { pnr: r.booking.pnr }, users[5].token);
        if (c.ok) cancellationsCreated++;
      }
    }
  }

  // 4. Train 12627 (2A) on d1 — fill Confirmed + RAC + Waiting List!
  if (t12627) {
    for (const u of users.slice(0, 6)) {
      const r = await ensureBooking(u, t12627.id, d1, '2A');
      if (r.created) bookingsCreated++;
    }
  }

  // 5. Train 12951 (3A) on d1 — confirmed seats for Route Linked List & Hash Map PNR lookup
  if (t12951) {
    for (const u of users.slice(0, 4)) {
      const r = await ensureBooking(u, t12951.id, d1, '3A');
      if (r.created) bookingsCreated++;
    }
  }

  // 6. Train 12759 (3A) on d2 — confirmed bookings
  if (t12759) {
    for (const u of users.slice(0, 2)) {
      const r = await ensureBooking(u, t12759.id, d2, '3A');
      if (r.created) bookingsCreated++;
    }
  }

  // 7. Pending Priority Requests linked strictly to real eligible RAC/Waiting List bookings
  const priReasons = [
    [3, 'Demo — Medical Priority (High)'],
    [3, 'Demo — Emergency Travel (High, FIFO Tie)'],
    [2, 'Demo — Senior Assistance (Medium)'],
    [2, 'Demo — Exam Schedule (Medium, FIFO Tie)'],
    [1, 'Demo — Standard Review Request (Normal)'],
  ];
  let priIdx = 0;
  for (const u of users) {
    if (priIdx >= priReasons.length) break;
    const pq = await api('GET', '/api/priority', null, u.token);
    const eligible = (pq.data?.eligible_bookings || []).filter((b) => !b.has_pending_priority);
    if (eligible.length === 0) continue;
    const [level, reason] = priReasons[priIdx++];
    const r = await ensurePriority(u, eligible[0].pnr, level, reason);
    if (r.created) prioritiesCreated++;
  }

  // 8. Print honest summary from live public stats API
  const statsRes = await api('GET', '/api/dashboard/public-stats');
  console.log(
    `[demo-seed] Done. Created ${bookingsCreated} bookings, ${cancellationsCreated} cancellations, ${prioritiesCreated} priority requests.`
  );
  console.log('[demo-seed] Live stats snapshot:', JSON.stringify(statsRes.data));
  console.log(`[demo-seed] Demo passenger password: ${DEMO_PASS} (emails end with @demo.railconnect.local)`);
  console.log('[demo-seed] Remove all demo records safely anytime with: npm run demo:cleanup');
}

main().catch((err) => {
  console.error('[demo-seed] ERROR:', err?.message || err);
  process.exit(1);
});
