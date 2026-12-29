import { useState } from 'react';
import { ArrowRight, Search } from 'lucide-react';

export function ConfirmedListVisualizer({ data }) {
  const [query, setQuery] = useState('');
  const nodes = data?.nodes || [];
  const q = query.trim().toLowerCase();
  const matchedIdx = q
    ? nodes.findIndex(
        (n) =>
          (n.pnr || '').toLowerCase().includes(q) ||
          (n.passenger_name || '').toLowerCase().includes(q)
      )
    : -1;

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-base font-bold text-[#142B4A]">
            Live Confirmed Passenger Singly Linked List ({nodes.length})
          </h3>
          <p className="text-xs text-[#5B6B7F]">
            HEAD: <span className="font-mono font-bold text-[#142B4A]">{data?.head_pnr || 'NULL'}</span> · TAIL:{' '}
            <span className="font-mono font-bold text-[#142B4A]">{data?.tail_pnr || 'NULL'}</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#5B6B7F] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter PNR or name..."
              className="pl-8 pr-3 py-1.5 text-xs bg-[#F4F6F9] border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#24476B]"
            />
          </div>
          <span className="font-mono text-[11px] px-2.5 py-1 rounded-lg bg-[#F4F6F9] text-[#24476B] font-semibold">
            Insert O(1) · Search/Delete O(n)
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2.5 overflow-x-auto pb-2 min-h-[120px]">
        <span className="font-mono text-[10px] font-bold px-2 py-1 rounded bg-emerald-100 text-emerald-800 shrink-0">
          HEAD
        </span>
        {nodes.length === 0 ? (
          <span className="text-xs font-mono text-[#5B6B7F]">NULL (No live confirmed passengers for this train)</span>
        ) : (
          nodes.map((n, idx) => (
            <div key={n.pnr} className="flex items-center gap-2 shrink-0">
              <div
                className={`px-4 py-3 rounded-xl border text-xs min-w-[150px] transition-colors ${
                  idx === matchedIdx
                    ? 'border-[#F28C38] bg-[#FFF4EB]'
                    : 'border-slate-200 bg-[#F4F6F9]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold text-[#142B4A]">{n.pnr}</span>
                  {n.seat_number ? (
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#142B4A] text-white">
                      S{n.seat_number}
                    </span>
                  ) : null}
                </div>
                <p className="font-semibold text-[#1A2433] mt-1 truncate max-w-[150px]">{n.passenger_name}</p>
                <p className="text-[10px] text-[#5B6B7F] mt-0.5 font-mono">
                  {n.travel_class} · next: {n.next_pnr || 'NULL'}
                </p>
              </div>
              {idx < nodes.length - 1 && <ArrowRight className="w-4 h-4 text-[#F28C38] shrink-0" />}
            </div>
          ))
        )}
        <span className="font-mono text-[10px] font-bold px-2 py-1 rounded bg-slate-200 text-slate-700 shrink-0">
          NULL
        </span>
      </div>
      <p className="text-[11px] text-[#5B6B7F]">
        Active confirmed passenger <span className="font-mono">LinkedList</span>. Confirmed bookings and cancellations update these pointers in real time.
      </p>
    </div>
  );
}

export function RacQueueVisualizer({ data }) {
  const nodes = data?.nodes || [];

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-display text-base font-bold text-[#142B4A]">
            Live RAC FIFO Queue — Reservation Against Cancellation ({nodes.length})
          </h3>
          <p className="text-xs text-[#5B6B7F]">
            FRONT: <span className="font-mono font-bold text-[#142B4A]">{data?.front_pnr || 'EMPTY'}</span> · REAR:{' '}
            <span className="font-mono font-bold text-[#142B4A]">{data?.rear_pnr || 'EMPTY'}</span> · Promotion chain:{' '}
            <strong>Waiting List &rarr; RAC &rarr; Confirmed</strong>
          </p>
        </div>
        <span className="font-mono text-[11px] px-2.5 py-1 rounded-lg bg-sky-50 text-sky-800 font-semibold">
          Enqueue/Dequeue/Peek O(1)
        </span>
      </div>

      <div className="flex items-center gap-2.5 overflow-x-auto pb-2 min-h-[120px]">
        <span className="font-mono text-[10px] font-bold px-2 py-1 rounded bg-emerald-100 text-emerald-800 shrink-0">
          FRONT
        </span>
        {nodes.length === 0 ? (
          <span className="text-xs font-mono text-[#5B6B7F]">EMPTY RAC QUEUE (No live RAC entries for this train)</span>
        ) : (
          nodes.map((n, idx) => (
            <div key={n.pnr} className="flex items-center gap-2 shrink-0">
              <div
                className={`px-4 py-3 rounded-xl border text-xs min-w-[145px] ${
                  idx === 0 ? 'bg-[#142B4A] text-white border-[#142B4A]' : 'bg-sky-50 text-[#1A2433] border-sky-200'
                }`}
              >
                <p className={`font-mono font-bold ${idx === 0 ? 'text-[#F8B982]' : 'text-sky-700'}`}>
                  {n.wl_label || `RAC${n.waiting_position}`}
                </p>
                <p className="font-semibold mt-1 truncate max-w-[140px]">{n.passenger_name}</p>
                <p className={`text-[10px] font-mono ${idx === 0 ? 'text-slate-300' : 'text-[#5B6B7F]'}`}>
                  {n.pnr} · {n.travel_class}
                </p>
              </div>
              {idx < nodes.length - 1 && <ArrowRight className="w-4 h-4 text-sky-500 shrink-0" />}
            </div>
          ))
        )}
        <span className="font-mono text-[10px] font-bold px-2 py-1 rounded bg-sky-100 text-sky-800 shrink-0">
          REAR
        </span>
      </div>
      <p className="text-[11px] text-[#5B6B7F]">
        Active linked-node <span className="font-mono">CustomQueue</span> holding current RAC reservations in FIFO order.
      </p>
    </div>
  );
}

export function HashMapVisualizer({ data }) {
  const [searchPnr, setSearchPnr] = useState('');
  const buckets = data?.buckets || [];
  const q = searchPnr.trim().toUpperCase();

  let matchedBucket = null;
  let matchedNode = null;
  if (q) {
    for (const b of buckets) {
      const hit = (b.chain || []).find((n) => (n.key || '').toUpperCase() === q);
      if (hit) {
        matchedBucket = b.index;
        matchedNode = hit;
        break;
      }
    }
  }

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-display text-base font-bold text-[#142B4A]">
            Live Separate-Chaining Hash Map — PNR Lookup
          </h3>
          <p className="text-xs text-[#5B6B7F]">
            {data?.hash_algorithm || 'FNV-1a 64-bit mod bucket_count'} · {data?.collision_strategy || 'Separate Chaining'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#5B6B7F] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={searchPnr}
              onChange={(e) => setSearchPnr(e.target.value)}
              placeholder="Locate live PNR..."
              className="pl-8 pr-3 py-1.5 text-xs bg-[#F4F6F9] border border-slate-200 rounded-lg font-mono focus:outline-none focus:ring-2 focus:ring-[#24476B]"
            />
          </div>
          <span className="font-mono text-[11px] px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 font-semibold">
            Avg O(1) · Worst O(n)
          </span>
        </div>
      </div>

      {q && (
        <div
          className={`p-3 rounded-xl border text-xs font-mono ${
            matchedNode
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          {matchedNode
            ? `Found ${matchedNode.key} in bucket [${matchedBucket}] · ${matchedNode.passenger_name} · ${matchedNode.status}`
            : `No live reservation with PNR "${q}" found in hash table.`}
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-center">
        {[
          ['Entries', data?.size ?? 0],
          ['Buckets', data?.bucket_count ?? 0],
          ['Load Factor', Number(data?.load_factor ?? 0).toFixed(2)],
          ['Collisions', data?.collision_count ?? 0],
          ['Rehashes', data?.rehash_count ?? 0],
        ].map(([label, val]) => (
          <div key={label} className="p-2.5 rounded-xl bg-[#F4F6F9] border border-slate-200">
            <p className="text-[10px] font-semibold uppercase text-[#5B6B7F]">{label}</p>
            <p className="font-mono text-base font-bold text-[#142B4A] tabular-nums">{val}</p>
          </div>
        ))}
      </div>

      <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
        {buckets.map((b) => (
          <div
            key={b.index}
            className={`flex items-center gap-2 p-2 rounded-xl border text-xs ${
              matchedBucket === b.index
                ? 'bg-emerald-50 border-emerald-400'
                : b.has_collision
                  ? 'bg-amber-50/70 border-amber-300'
                  : b.chain_length > 0
                    ? 'bg-[#F4F6F9] border-slate-200'
                    : 'bg-white border-dashed border-slate-200 opacity-75'
            }`}
          >
            <span className="font-mono font-bold text-[#142B4A] w-14 shrink-0 text-center px-1.5 py-1 rounded bg-white border border-slate-200">
              [{b.index}]
            </span>
            {b.chain_length === 0 ? (
              <span className="font-mono text-[11px] text-slate-400">NULL</span>
            ) : (
              <div className="flex items-center gap-1.5 overflow-x-auto">
                {b.chain.map((node, i) => (
                  <div key={node.key} className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`px-2.5 py-1 rounded-lg font-mono text-[11px] font-semibold border ${
                        matchedNode?.key === node.key
                          ? 'bg-emerald-600 border-emerald-700 text-white'
                          : b.has_collision
                            ? 'bg-amber-100 border-amber-400 text-amber-950'
                            : 'bg-[#142B4A] border-[#142B4A] text-white'
                      }`}
                    >
                      {node.key} <span className="opacity-75 font-sans">({node.status})</span>
                    </span>
                    {i < b.chain.length - 1 && <ArrowRight className="w-3 h-3 text-amber-600" />}
                  </div>
                ))}
                <span className="font-mono text-[10px] text-slate-400">→ NULL</span>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function RailRescueGraphVisualizer({ graphData, loading, onRun }) {
  const [src, setSrc] = useState('Hyderabad');
  const [dst, setDst] = useState('New Delhi');
  const [cls, setCls] = useState('3A');
  const [mode, setMode] = useState('balanced');

  const vertices = graphData?.vertices || [];
  const edges = graphData?.edges || [];
  const dijkstra = graphData?.dijkstra || null;
  const shortestSet = new Set(dijkstra?.shortest_path_stations || []);
  const visitedOrder = dijkstra?.visited_order || [];
  const trace = dijkstra?.dijkstra_trace || [];

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-wrap items-end gap-3">
        <div className="flex-1 min-w-[160px]">
          <label className="block text-[11px] font-semibold text-[#5B6B7F] mb-1">Origin Station</label>
          <select value={src} onChange={(e) => setSrc(e.target.value)} className="w-full px-3 py-2 text-xs bg-[#F4F6F9] border border-slate-200 rounded-xl">
            {vertices.map((v) => <option key={v.index} value={v.name}>{v.name} ({v.code})</option>)}
          </select>
        </div>
        <div className="flex-1 min-w-[160px]">
          <label className="block text-[11px] font-semibold text-[#5B6B7F] mb-1">Destination Station</label>
          <select value={dst} onChange={(e) => setDst(e.target.value)} className="w-full px-3 py-2 text-xs bg-[#F4F6F9] border border-slate-200 rounded-xl">
            {vertices.map((v) => <option key={v.index} value={v.name}>{v.name} ({v.code})</option>)}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-[#5B6B7F] mb-1">Class</label>
          <select value={cls} onChange={(e) => setCls(e.target.value)} className="px-3 py-2 text-xs bg-[#F4F6F9] border border-slate-200 rounded-xl">
            <option value="SL">SL</option>
            <option value="3A">3A</option>
            <option value="2A">2A</option>
            <option value="1A">1A</option>
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-semibold text-[#5B6B7F] mb-1">Weight Mode</label>
          <select value={mode} onChange={(e) => setMode(e.target.value)} className="px-3 py-2 text-xs bg-[#F4F6F9] border border-slate-200 rounded-xl">
            <option value="balanced">Balanced</option>
            <option value="fastest">Fastest</option>
            <option value="cheapest">Cheapest</option>
            <option value="min_transfers">Min Transfers</option>
          </select>
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => onRun({ source: src, destination: dst, class: cls, mode })}
          className="px-5 py-2 text-xs font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] disabled:opacity-60 rounded-xl"
        >
          {loading ? 'Running Dijkstra...' : 'Run Dijkstra Traversal'}
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-center">
        {[
          ['Stations (V)', graphData?.vertex_count ?? 0],
          ['Edges (E)', graphData?.edge_count ?? 0],
          ['Heap Pops', dijkstra?.min_heap_pops ?? 0],
          ['Relaxations', dijkstra?.relaxations ?? 0],
          ['C++ Time', dijkstra ? `${Number(dijkstra.algorithm_time_us || 0).toFixed(1)} µs` : '—'],
        ].map(([label, val]) => (
          <div key={label} className="bg-white border border-slate-200 rounded-xl p-3">
            <p className="text-[10px] font-semibold uppercase text-[#5B6B7F]">{label}</p>
            <p className="font-mono text-base font-bold text-[#142B4A] tabular-nums">{val}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-[#142B4A]">
              Station Graph Vertices &amp; Shortest Path Highlight
            </h3>
            <span className="font-mono text-[11px] px-2.5 py-0.5 rounded bg-orange-50 text-[#C2410C] font-semibold">
              O((V + E) log V)
            </span>
          </div>

          {dijkstra?.shortest_path_stations?.length > 0 && (
            <div className="p-3 rounded-xl bg-[#142B4A] text-white text-xs font-mono">
              Shortest Path: {dijkstra.shortest_path_stations.join(' → ')}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {vertices.map((v) => {
              const onPath = shortestSet.has(v.name);
              const visitedIdx = visitedOrder.indexOf(v.name);
              return (
                <div
                  key={v.index}
                  className={`px-3 py-1.5 rounded-xl border text-xs font-medium ${
                    onPath
                      ? 'bg-[#F28C38] border-[#DF7B27] text-white font-bold'
                      : visitedIdx >= 0
                        ? 'bg-[#EBF2F8] border-[#24476B]/30 text-[#142B4A]'
                        : 'bg-[#F4F6F9] border-slate-200 text-[#5B6B7F]'
                  }`}
                >
                  {v.code}
                  {visitedIdx >= 0 ? <span className="ml-1 font-mono text-[10px] opacity-80">#{visitedIdx + 1}</span> : null}
                </div>
              );
            })}
          </div>

          <div className="max-h-[240px] overflow-y-auto space-y-1.5 pt-2 border-t border-slate-100">
            <p className="text-[11px] font-semibold text-[#5B6B7F]">Live Corridor Edges (consecutive hops)</p>
            {edges.slice(0, 30).map((e) => (
              <div key={e.edge_id} className="flex items-center justify-between text-[11px] px-2.5 py-1.5 rounded-lg bg-[#F4F6F9] font-mono">
                <span className="text-[#142B4A] font-semibold">{e.from_code} → {e.to_code} (#{e.train_number})</span>
                <span className="text-[#5B6B7F]">{e.duration_minutes}m · ₹{e.fare} · {e.available_seats} seats</span>
              </div>
            ))}
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-3">
          <h3 className="font-display text-sm font-bold text-[#142B4A]">
            Dijkstra CustomMinHeap Step Trace
          </h3>
          {trace.length === 0 ? (
            <p className="text-xs text-[#5B6B7F]">Click &ldquo;Run Dijkstra Traversal&rdquo; to inspect heap pops and edge relaxations.</p>
          ) : (
            <div className="space-y-1.5 max-h-[340px] overflow-y-auto pr-1 text-[11px] font-mono">
              {trace.map((step, i) => (
                <div key={i} className={`p-2 rounded-lg border ${step.action === 'visit' ? 'bg-[#142B4A] text-white border-[#142B4A]' : 'bg-[#F4F6F9] text-[#1A2433] border-slate-200'}`}>
                  <div className="flex justify-between gap-2 font-bold">
                    <span>{i + 1}. [{step.action.toUpperCase()}] {step.station}</span>
                    <span className={step.action === 'visit' ? 'text-[#F8B982]' : 'text-[#24476B]'}>cost {step.cost}</span>
                  </div>
                  <p className={`text-[10px] mt-0.5 ${step.action === 'visit' ? 'text-slate-300' : 'text-[#5B6B7F]'}`}>
                    #{step.via_train} · {step.detail}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
