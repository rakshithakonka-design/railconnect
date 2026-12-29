# RailConnect — Railway Reservation & Waiting List Management System

**Academic Submission — Advanced Data Structures (ADS) · C++17 · MongoDB · React**

RailConnect is a full-stack railway reservation, RAC (Reservation Against Cancellation), waiting list, priority quota, and route management system powered by a **custom C++17 backend engine** (`backend/main.cpp` + `backend/store.hpp`) with zero STL replacements for its core data structures.

> **Academic Simulation Notice:** Priority quota rules, RAC queue capacities, and direct academic demo bookings are **clearly labelled academic simulations** designed to demonstrate Advanced Data Structures cleanly and transparently — they are distinct from official Indian Railways reservation rules.

---

## Architecture Overview

```mermaid
flowchart LR
    UI["React 19 + Vite Frontend<br/>(Interactive Seat Map, 7-Tab Live ADS Visualizer, Admin Console)"]
    GW["Express API Gateway<br/>(server.ts :3000 — strict env validation, proxy + Razorpay orders)"]
    CPP["C++17 Backend Engine<br/>(CMake + mandatory mongocxx/bsoncxx :5000)"]
    ADS["Custom In-Memory ADS<br/>RouteLinkedList · LinkedList<br/>CustomQueue (WL & RAC) · PriorityQueue · PnrHashMap · StationGraph"]
    DB[("MongoDB RailConnectDB<br/>(14 collections via official mongocxx/bsoncxx)")]

    UI -->|"/api/*"| GW
    GW -->|"HTTP Loopback"| CPP
    CPP <--> ADS
    CPP <-->|"Mandatory Primary DB"| DB
```

---

## Custom C++17 Data Structures & Complexity Analysis

All data structures are implemented **manually in C++17** using raw pointers / arrays without STL container replacements (`std::list`, `std::queue`, `std::priority_queue`, `std::unordered_map`).

| Structure | File | Railway Responsibility | Key Operations & Time Complexity | Space |
| :--- | :--- | :--- | :--- | :--- |
| **Singly Linked List (`RouteLinkedList`)** | `backend/structures/linked_list.hpp` | Ordered train route management, segment validation & distance calculation | Insert head/tail: **O(1)** · Insert at pos: **O(n)** · Search/Update/Delete/Validate: **O(n)** | O(n) |
| **Singly Linked List (`LinkedList`)** | `backend/structures/linked_list.hpp` | Confirmed passenger manifest per train with `HEAD`/`TAIL` pointers | Insert head/tail: **O(1)** · Search/Delete by PNR: **O(n)** · Traverse: **O(n)** | O(n) |
| **FIFO Queue (`CustomQueue`)** | `backend/structures/queue.hpp` | Independent **Waiting List (`WL1, WL2...`)** & **RAC (`RAC1, RAC2...`)** queues partitioned by `(train_id, journey_date, travel_class)` | Enqueue: **O(1)** · **Dequeue: TRUE O(1)** (lazy sequence offset, no `renumber()`) · Peek: **O(1)** · Cancel middle by PNR: **O(n)** | O(n) |
| **Binary Max-Heap (`PriorityQueue`)** | `backend/structures/priority_queue.hpp` | Academic priority quota desk: High (**3**) > Medium (**2**) > Normal (**1**) with FIFO tie-breaking | Insert (`heapify_up`): **O(log n)** · Extract Max (`heapify_down`): **O(log n)** · Peek Max: **O(1)** · Remove by ID: **O(n) + O(log n)** | O(n) |
| **Separate-Chaining Hash Map (`PnrHashMap`)** | `backend/structures/hash_map.hpp` | Efficient PNR tracking & status lookup using FNV-1a 64-bit hashing + prime rehashing (load factor ≤ 0.75) | Insert/Update/Search/Delete: **O(1) avg**, **O(n) worst** · Rehash: **O(n) amortized** | O(n + m) |
| **Weighted Directed Graph + Dijkstra (`StationGraph` + `CustomMinHeap`)** | `backend/structures/rail_rescue_graph.hpp` | **RailRescue** intelligent alternative journey generator using live `RouteLinkedList` routes and bookings | Dijkstra with binary min-heap: **O((V + E) log V)** | O(V + E) |

### Why Dequeue is Truly O(1)
Previously, `CustomQueue::dequeue()` called `renumber()`, making dequeue O(n). Each queue node now carries a monotonic `queue_seq` integer and the queue maintains `dequeue_seq_`. Every node's live position is computed in **O(1)** as `node.queue_seq - dequeue_seq_`. Only middle-node cancellation (`remove_by_pnr`, which is already O(n)) compacts sequence numbers in the same single pass.

---

## Key Features & Enhancements

1. **RAC Management (`Waiting List → RAC → Confirmed`)**
   - Separate custom `CustomQueue("RAC")` and `CustomQueue("WL")` per `(train_id, journey_date, travel_class)`.
   - Configurable `rac_capacity` per travel class (`SL`, `3A`, `2A`, `1A`).
   - Cancelling a Confirmed booking promotes `RAC1 → Confirmed` and `WL1 → RAC` automatically with notifications and audit logs.
   - Handles empty RAC, empty WL, group cancellations (cancels WL → RAC → Confirmed order so group members aren't promoted while cancelling), and direct RAC/WL cancellations.
2. **Segment-Based Reservations & Seat Reuse**
   - Passengers select valid boarding & destination stations from the train's `RouteLinkedList`.
   - Half-open interval overlap math `[a_start, a_end) ∩ [b_start, b_end)` permits non-overlapping seat reuse (e.g., `Hyderabad → Warangal` and `Warangal → Vijayawada` share Seat #1), while rejecting overlapping conflicts (`HTTP 409`).
   - Segment fares scale proportionally with distance (with a 25% minimum base floor).
3. **Interactive Real-Data Coach Seat Map**
   - `GET /api/trains/:id/seats?date=YYYY-MM-DD&class=3A&boarding=...&destination=...` returns real occupancy, berth types (`Lower`, `Middle`, `Upper`, `Side Lower`, `Side Upper`), coach prefix (`S1`, `B1`, `A1`, `H1`), reusable segment indicators, RAC slots, and waiting count.
   - Selected seats are enforced atomically on the server.
4. **7-Tab Live ADS Visualizer (Strictly MongoDB-Backed C++17 Data)**
   - Tabs: (1) Route Linked List, (2) Confirmed Passenger Linked List, (3) Waiting List FIFO Queue, (4) RAC FIFO Queue, (5) Binary Max-Heap Priority Queue, (6) Separate-Chaining Hash Map, (7) RailRescue Weighted Graph & Dijkstra.
   - Zero sandbox mode — every view reads directly from live C++17 data structures reconstructed from MongoDB `RailConnectDB`.
   - Displays pointer badges (`HEAD`/`TAIL`, `FRONT`/`REAR`), hash bucket collision chains, load factors, heap validity, and Dijkstra step traces.
5. **Security & Referential Integrity**
   - Strict server-side travel class validation (`HTTP 400` for invalid or unoffered classes — zero fallback).
   - Referential integrity blocks deleting trains with active bookings (`HTTP 409`), paired with a controlled `POST /api/admin/trains/:id/cancel-service` workflow.
   - Capacity reductions below allocated confirmed seats are blocked (`HTTP 409`).
   - Mandatory `SECRET_KEY` (minimum 32 random characters; no auto-generated fallback secret file).
   - Automatic server-side administrator initialization from `ADMIN_EMAIL` + `ADMIN_PASSWORD` ONLY when zero admin accounts exist in MongoDB (public `/api/auth/bootstrap-admin` and `/api/auth/admin-status` endpoints have been removed).
   - PBKDF2-HMAC-SHA256 password hashing (25,000 iterations), HS256 JWT tokens, HttpOnly cookies, CSRF header check, sliding-window login rate limiting (`HTTP 429`), and RBAC enforcement (`HTTP 403`).
   - Online payment module is disabled (`HTTP 503`) unless both `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` are configured. Unpaid direct/RailRescue reservations are recorded strictly as `Unpaid (Payment Not Configured)` — never marked as `"Paid"`.
6. **RailRescue — Intelligent Alternative Journey Generator**
   - Automatically triggers in `SearchTrainsPage` when direct trains are full or unavailable.
   - Builds a weighted directed graph dynamically from every train's `RouteLinkedList` and live active bookings (zero mock routes or hardcoded availability).
   - Uses Dijkstra's algorithm with a custom C++17 `CustomMinHeap` (no `std::priority_queue`) validating overnight crossings and minimum transfer times (≥ 30 minutes).
   - Ranks multiple feasible connecting alternatives by travel time, total fare, seat availability, and minimum transfers.
   - `POST /api/railrescue/book` atomically rechecks confirmed seat availability on **all legs** before reserving any leg (`HTTP 409` on race/conflict, zero orphaned legs).
   - Includes **Tab 7: RailRescue Graph & Dijkstra** in the ADS Visualizer showing vertices, shortest-path highlights, heap pops, relaxations, step trace, and measured µs time.
7. **Admin Operations Console**
   - Fleet management with `Cancel Service` & `Delete`, Route Linked List editor, Reservation & RAC statistics, Database health status (`GET /api/health`, `GET /api/db/status`), Audit Logs, and **CSV + PDF report exports**.

---

## MongoDB Database Schema (`RailConnectDB`)

Managed by `backend/mongo_store.hpp` using the official **mongocxx / bsoncxx** C++ driver across **14 collections** with unique indexes, compound indexes, JSON Schema validators, document-level incremental upsert/delete helpers, and automatic replica-set transactions:

1. `users` — unique `email`, unique `id`, `role` index, schema validation.
2. `trains` — unique `train_number`, unique `id`, schema validation.
3. `stations` — unique `station_id`, `code` index.
4. `bookings` — unique `pnr`, `group_pnr`, `user_id`, compound `(train_id, journey_date, travel_class, status)`, enum validation (`Confirmed|RAC|Waiting|Cancelled`).
5. `waiting_lists` — unique `pnr`, compound `(train_id, journey_date, travel_class, waiting_position)`.
6. `rac_entries` — unique `pnr`, compound `(train_id, journey_date, travel_class, rac_position)`.
7. `seat_inventory` — unique segment key, compound `(train_id, journey_date, travel_class, seat_number)`.
8. `priority_requests` — unique `id`, compound `(user_id, train_id, journey_date, status)`, priority `1..3` validation.
9. `notifications` — unique `id`, compound `(user_id, read)`.
10. `cancellations` — unique `id`, tracks freed seat, `promoted_pnr`, and `promoted_wl_to_rac_pnr`.
11. `payments` — unique `order_id`.
12. `admin_logs` — unique `id`, `adminId`, `action`.
13. `activity_log` — unique `id`, `user_id`.
14. `meta` — monotonic ID counters (`_id: "counters"`, `schema_version: 3`).

> **Legacy Data Migration Note:** The legacy SQLite artifact (`backend/railway.db`) and JSON fallback store (`backend/data/railconnect_store.json`) have been removed after migrating the train and station catalogue (24 trains / 49 stations) into MongoDB `RailConnectDB`. Placeholder sample accounts and fake bookings were excluded.

> **Strict Database Reporting:** `GET /api/health` and `GET /api/db/status` perform a live MongoDB ping via the official `mongocxx` C++ driver. Startup fails immediately if MongoDB is unreachable or required environment variables are missing.

---

## Core API Endpoints

| Method | Endpoint | Access | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health`, `/api/db/status` | Public | Live engine & database connectivity check |
| `POST` | `/api/auth/register`, `/api/auth/login`, `/api/auth/logout` | Public | Account auth (rate-limited login) |
| `GET` | `/api/trains`, `/api/trains/search`, `/api/trains/:id` | Auth | Fleet search & train details |
| `GET` | `/api/trains/:id/seats` | Auth | Real segment-aware per-seat coach map (`?date=&class=&boarding=&destination=`) |
| `GET/POST/PUT/DELETE` | `/api/trains/:id/route[/stations[/:sid]]` | Auth / Admin | `RouteLinkedList` CRUD |
| `POST` | `/api/bookings` | Passenger | Create reservation (`Unpaid` when payment gateway disabled) |
| `GET` | `/api/payments/config`, `POST /api/payments/{create-order,verify}` | Auth / Passenger | Returns `disabled` / `HTTP 503` unless Razorpay keys configured |
| `GET` | `/api/bookings/:pnr` | Owner/Admin | PNR lookup via custom `PnrHashMap` (includes hash trace) |
| `POST` | `/api/bookings/cancel`, `/api/bookings/cancel-group` | Owner/Admin | Cancellation + `WL → RAC → Confirmed` promotion |
| `GET` | `/api/waiting-list`, `/api/waiting-list/:trainId` | Auth | Scoped Waiting List & RAC FIFO queues |
| `GET/POST` | `/api/priority`, `/api/priority/process`, `/api/priority/:id/decision` | Auth / Admin | Binary Max-Heap priority requests |
| `GET` | `/api/railrescue/search` | Auth | Weighted Graph + Dijkstra alternative journeys |
| `POST` | `/api/railrescue/book` | Passenger | Atomic multi-leg RailRescue reservation |
| `GET` | `/api/visualizer/{route-list,confirmed-list,queue,rac-queue,priority-queue,hash-map,rail-rescue-graph}` | Admin | Live MongoDB-backed ADS visualizer APIs |
| `POST` | `/api/admin/trains/:id/cancel-service` | Admin | Cancel train service & notify affected passengers |
| `GET` | `/api/admin/{analytics,bookings,users,activity}` | Admin | Operations dashboard data |

---

## Setup & Execution Instructions

### 1. Required Environment Variables
Copy `.env.example` → `.env` and `backend/.env.example` → `backend/.env`. All variables below are validated at startup (the backend and gateway refuse to start if any are missing or invalid):
```env
FRONTEND_PORT=3000
CPP_PORT=5000
MONGODB_URI=mongodb://127.0.0.1:27017
MONGODB_DB=RailConnectDB
SECRET_KEY=<minimum-32-character-random-secret>
ADMIN_EMAIL=admin@railconnect.local
ADMIN_PASSWORD=<strong-password-min-8-chars>
ADMIN_NAME=RailConnect Operations Admin
# Optional: leave both blank to disable online payments (reservations saved as Unpaid)
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
```

### 2. Build & Run (CMake + Mandatory Official `mongocxx` / `bsoncxx`)
- Ensure **MongoDB Server (`mongod`)** is running and the official **MongoDB C++ driver (`mongocxx` / `bsoncxx`)** is installed (e.g. `C:/msys64/mingw64` on Windows or via `vcpkg` / system packages on Linux).
- Run `npm install` in the project root.
- Configure & build via CMake:
  ```powershell
  cmake -G Ninja -S backend -B backend/build -DCMAKE_BUILD_TYPE=Release -DCMAKE_PREFIX_PATH=C:/msys64/mingw64
  cmake --build backend/build --config Release
  ```
- Start the application:
  ```powershell
  npm run dev
  ```
  `server.ts` validates all environment variables, builds via CMake if needed, waits for live MongoDB `/api/health` (`HTTP 200`), and fails immediately if MongoDB is unavailable.
- **Reset Administrator Credentials (Local CLI Only):**
  After updating `ADMIN_EMAIL` / `ADMIN_PASSWORD` in `backend/.env`, run:
  ```powershell
  npm run reset-admin
  ```
  This invokes `backend/build/railconnect_server.exe --reset-admin backend` (never exposed over HTTP), hashes the new password with PBKDF2-SHA256, and updates the existing admin document in MongoDB without duplicating admins or affecting passenger/booking records. Restart `npm run dev` afterwards.

### 3. MongoDB Compass Setup
1. Ensure MongoDB Server (`mongod`) is running on `127.0.0.1:27017`.
2. Open **MongoDB Compass** and connect using:
   ```
   mongodb://127.0.0.1:27017
   ```
3. Open database **`RailConnectDB`** to inspect all 14 collections (`users`, `trains`, `stations`, `bookings`, `waiting_lists`, `rac_entries`, `seat_inventory`, `priority_requests`, `notifications`, `cancellations`, `payments`, `admin_logs`, `activity_log`, `meta`).

### 4. Running Automated Tests
```powershell
# C++17 ADS unit tests (59 assertions)
g++ -std=c++17 -O2 -Wall -Wextra -Ibackend backend/tests/test_ads.cpp -o backend/tests/test_ads.exe
.\backend\tests\test_ads.exe

# Live end-to-end API integration tests (40 assertions)
node backend/tests/test_api_integration.mjs
```

---

## Known Limitations
- **Standalone MongoDB vs Replica Set:** Multi-document ACID transactions require a MongoDB replica set or MongoDB Atlas. On standalone `mongod`, `mongo_store.hpp` detects this via `{hello: 1}` and reports `transactions_supported: false`.
- **Online Payments:** Without `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`, the payment module returns `HTTP 503` and reservations are saved strictly as `Unpaid (Payment Not Configured)`.
