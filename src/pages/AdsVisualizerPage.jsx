import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Clock,
  GitBranch,
  Layers,
  MapPin,
  RotateCcw,
  Search,
  Zap,
} from 'lucide-react';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import MaxHeapTree from '../components/MaxHeapTree';
import {
  ConfirmedListVisualizer,
  HashMapVisualizer,
  RacQueueVisualizer,
  RailRescueGraphVisualizer,
} from '../components/ExtraAdsVisualizers';
import DashboardLayout from '../layouts/DashboardLayout';
import { useAuth } from '../context/AuthContext';
import { extractErrorMessage, visualizerAPI } from '../services/api';

const STRUCTURE_META = {
  route_list: {
    title: 'Singly Linked List — Train Route Stations',
    subtitle: 'Stores ordered stations along each corridor with dynamic head, tail, and positional edits.',
    application: 'Real-world railway use: Adding intermediate halts, updating arrival/departure timings, and traversing route distance end-to-end without shifting arrays.',
    symbol: 'RouteLinkedList',
    kind: 'Singly Linked List',
  },
  queue: {
    title: 'FIFO Queue — Normal Waiting List Management',
    subtitle: 'Linked-node first-in, first-out queue partitioned separately by train, date, and travel class.',
    application: 'Real-world railway use: Fair waiting-list ordering (WL1, WL2, WL3) where every seat cancellation dequeues and promotes the earliest waiting passenger.',
    symbol: 'CustomQueue',
    kind: 'FIFO Linked Queue',
  },
  priority_queue: {
    title: 'Binary Max-Heap Priority Queue (Academic Simulation)',
    subtitle: 'Complete binary tree stored in an array with High (3) > Medium (2) > Normal (1) and FIFO tie-breaking.',
    application: 'Real-world railway use: Academic demonstration of priority quota allocation, kept strictly separate from normal FIFO waiting-list bookings.',
    symbol: 'PriorityQueue',
    kind: 'Binary Max-Heap',
  },
  confirmed_list: {
    title: 'Singly Linked List — Confirmed Passenger Records',
    subtitle: 'Ordered linked nodes storing confirmed PNRs and seat assignments per train with HEAD and TAIL pointers.',
    application: 'Real-world railway use: Fast O(1) tail append on confirmation and clean unlink on cancellation without shifting arrays.',
    symbol: 'LinkedList',
    kind: 'Singly Linked List',
  },
  rac_queue: {
    title: 'FIFO Queue — RAC (Reservation Against Cancellation)',
    subtitle: 'Separate custom linked-node FIFO queue with lazy O(1) sequence numbering (RAC1, RAC2, ...).',
    application: 'Real-world railway use: Intermediate promotion stage in Waiting List → RAC → Confirmed on every seat cancellation.',
    symbol: 'CustomQueue("RAC")',
    kind: 'FIFO Linked Queue',
  },
  hash_map: {
    title: 'Separate-Chaining Hash Map — PNR Lookup',
    subtitle: 'Manual FNV-1a 64-bit hash table with linked-list collision chains and automatic prime rehashing.',
    application: 'Real-world railway use: Average-case O(1) PNR status tracking across reservations; degrades to O(n) only when all keys collide.',
    symbol: 'PnrHashMap',
    kind: 'Hash Table (Chaining)',
  },
  rail_rescue: {
    title: 'Weighted Graph + Dijkstra — RailRescue Alternative Journeys',
    subtitle: 'Dynamic station graph built from RouteLinkedLists & live bookings, searched via custom binary Min-Heap.',
    application: 'Real-world railway use: Automatically finds ranked connecting routes when direct trains are full or unavailable.',
    symbol: 'StationGraph + CustomMinHeap',
    kind: 'Weighted Directed Graph',
  },
};

export default function AdsVisualizerPage() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState('route_list');
  const [selectedTrainId, setSelectedTrainId] = useState('');
  const [error, setError] = useState('');
  const [trace, setTrace] = useState(null);
  const [highlightedNodes, setHighlightedNodes] = useState([]);
  const [foundNodeIndex, setFoundNodeIndex] = useState(-1);
  const [heapHighlights, setHeapHighlights] = useState([]);
  const [heapSteps, setHeapSteps] = useState([]);

  const [routeState, setRouteState] = useState(null);
  const [confirmedState, setConfirmedState] = useState(null);
  const [racState, setRacState] = useState(null);
  const [qState, setQState] = useState(null);
  const [pqState, setPqState] = useState(null);
  const [hashState, setHashState] = useState(null);
  const [graphState, setGraphState] = useState(null);
  const [graphLoading, setGraphLoading] = useState(false);

  const activeMeta = STRUCTURE_META[activeTab] || STRUCTURE_META.route_list;

  const normalizedHeapNodes = (Array.isArray(pqState?.heap_tree) ? pqState.heap_tree : []).map((n) => ({
    ...n,
    priority_score: n.priority_score ?? n.priority ?? 1,
  }));

  const loadData = useCallback(async () => {
    setError('');
    try {
      const [rtRes, cfRes, racRes, qRes, pqRes, hmRes, grRes] = await Promise.all([
        visualizerAPI.routeList(selectedTrainId || undefined),
        visualizerAPI.confirmedList(selectedTrainId || undefined),
        visualizerAPI.racQueue(selectedTrainId || undefined),
        visualizerAPI.queue(selectedTrainId || undefined),
        visualizerAPI.priorityQueue(),
        visualizerAPI.hashMap(),
        visualizerAPI.railRescueGraph({ source: 'Hyderabad', destination: 'New Delhi', class: '3A', mode: 'balanced' }).catch(() => ({ data: null })),
      ]);
      setRouteState(rtRes.data || null);
      setConfirmedState(cfRes.data || null);
      setRacState(racRes.data || null);
      setQState(qRes.data || null);
      setPqState(pqRes.data || null);
      setHashState(hmRes.data || null);
      if (grRes?.data) setGraphState(grRes.data);
      if (!selectedTrainId) {
        const queueTrains = qRes.data?.trains || [];
        const withWaiting = queueTrains.find((t) => (t.waiting_count || 0) > 0);
        if (withWaiting) {
          setSelectedTrainId(String(withWaiting.id));
        } else if (rtRes.data?.trains?.length) {
          setSelectedTrainId(String(rtRes.data.trains[0].id));
        }
      }
    } catch (err) {
      setError(extractErrorMessage(err, 'Unable to load visualizer state from the backend.'));
    }
  }, [selectedTrainId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const content = (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white border border-slate-200 rounded-2xl p-3.5 shadow-xs">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F4F6F9] rounded-xl">
          {[
            { id: 'route_list', label: '1. Route List', icon: GitBranch },
            { id: 'confirmed_list', label: '2. Confirmed List', icon: Layers },
            { id: 'queue', label: '3. WL Queue', icon: Clock },
            { id: 'rac_queue', label: '4. RAC Queue', icon: MapPin },
            { id: 'priority_queue', label: '5. Max-Heap', icon: Zap },
            { id: 'hash_map', label: '6. Hash Map', icon: Search },
            { id: 'rail_rescue', label: '7. RailRescue Graph', icon: ArrowRight },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setTrace(null);
                  setHeapSteps([]);
                  setHighlightedNodes([]);
                  setFoundNodeIndex(-1);
                }}
                className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === tab.id
                    ? 'bg-[#142B4A] text-white shadow-xs'
                    : 'text-[#5B6B7F] hover:text-[#142B4A]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2 self-start lg:self-auto">
          <button
            type="button"
            onClick={loadData}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-xl bg-[#F4F6F9] hover:bg-[#E7ECF3] text-[#142B4A] transition-colors whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Concise Structure Overview */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1 max-w-3xl">
          <h2 className="font-display text-lg font-extrabold text-[#142B4A] tracking-tight">
            {activeMeta.title}
          </h2>
          <p className="text-sm text-[#5B6B7F]">{activeMeta.subtitle}</p>
          <p className="text-xs text-[#1A2433] pt-0.5">{activeMeta.application}</p>
        </div>
        <div className="shrink-0 text-left md:text-right font-mono text-xs text-[#5B6B7F] space-y-0.5">
          <p className="text-[#142B4A] font-semibold">{activeMeta.symbol}</p>
          <p>{activeMeta.kind}</p>
        </div>
      </div>

      {error && (
        <div className="p-4 text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl">
          {error}
        </div>
      )}

      {/* Operation Trace Card */}
      {trace && (
        <div className="bg-[#142B4A] text-white rounded-2xl p-5 shadow-sm space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <p className="text-[11px] font-mono text-[#F8B982]">Operation Result</p>
              <p className="font-mono text-sm font-bold text-white">{trace.operation}</p>
              <p className="text-xs text-slate-300">{trace.message}</p>
            </div>
            <div className="text-left sm:text-right">
              <p className="text-[11px] font-mono text-slate-300">Time Complexity</p>
              <p className="font-mono text-xl font-bold text-[#F8B982] tabular-nums">
                {trace.complexity}
              </p>
              {trace.algorithm_time_us != null && (
                <p className="text-[10px] font-mono text-slate-300 mt-1 tabular-nums">
                  C++ op: {Number(trace.algorithm_time_us).toFixed(2)} µs · API: {Number(trace.api_time_ms || 0).toFixed(1)} ms
                </p>
              )}
            </div>
          </div>

          {heapSteps.length > 0 && (
            <div className="pt-3 border-t border-white/15 space-y-1.5">
              <p className="text-[11px] font-mono text-slate-300">Heapify Swap Trace</p>
              {heapSteps.map((s, idx) => (
                <p key={idx} className="text-xs font-mono text-[#F8B982]">
                  {idx + 1}. [{s.phase}] index {s.from_index} &harr; {s.to_index}: {s.note}
                </p>
              ))}
            </div>
          )}

          {trace.before_display && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-white/15 text-xs font-mono">
              <div className="bg-[#0F223B] border border-white/10 rounded-xl p-3">
                <span className="text-slate-300 block mb-1">Before</span>
                <span className="text-slate-100 break-all">{trace.before_display}</span>
              </div>
              <div className="bg-[#0F223B] border border-[#F28C38]/40 rounded-xl p-3">
                <span className="text-[#F8B982] block mb-1">After</span>
                <span className="text-white break-all">{trace.after_display}</span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 1: LINKED LIST (TRAIN ROUTES) */}
      {activeTab === 'route_list' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-xs text-[#5B6B7F]">
                <span>
                  Stops: <strong className="tabular-nums text-[#142B4A]">{routeState?.size ?? 0}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Total Distance:{' '}
                  <strong className="tabular-nums text-[#142B4A]">
                    {routeState?.total_distance_km ?? 0} km
                  </strong>
                </span>
              </div>
              {routeState?.trains && (
                <select
                  value={selectedTrainId}
                  onChange={(e) => setSelectedTrainId(e.target.value)}
                  className="px-3 py-2 text-xs bg-[#F4F6F9] border border-slate-200 rounded-xl text-[#1A2433] focus:outline-none focus:ring-2 focus:ring-[#24476B]"
                >
                  {routeState.trains.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.train_number} · {t.train_name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="bg-[#F8FAFC] border border-slate-200 rounded-xl p-5 overflow-x-auto min-h-[190px] flex items-center">
              {!routeState?.stations?.length ? (
                <div className="font-mono text-sm text-[#5B6B7F]">HEAD &rarr; NULL</div>
              ) : (
                <div className="flex items-center gap-3 min-w-max">
                  <div className="px-3.5 py-2.5 rounded-xl bg-[#142B4A] text-white font-mono text-xs font-bold">
                    HEAD
                  </div>
                  <ArrowRight className="w-4 h-4 text-[#24476B] shrink-0" />
                  {routeState.stations.map((node, idx) => {
                    const isVisited = highlightedNodes.includes(idx);
                    const isFound = foundNodeIndex === idx;
                    return (
                      <div key={`${node.station_id}-${idx}`} className="flex items-center gap-3">
                        <div
                          className={`rounded-xl p-3.5 min-w-[186px] border transition-transform transition-colors duration-200 ${
                            isFound
                              ? 'bg-[#FFF5EC] border-[#F28C38] shadow-sm scale-[1.03]'
                              : isVisited
                                ? 'bg-[#EBF2F8] border-[#24476B] shadow-xs'
                                : 'bg-white border-slate-200'
                          }`}
                        >
                          <div className="flex items-center justify-between text-[11px] font-mono font-semibold text-[#24476B]">
                            <span>{node.station_code}</span>
                            <span className="tabular-nums">{node.distance_km} km</span>
                          </div>
                          <p className="text-sm font-bold text-[#1A2433] mt-1 flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-[#F28C38] shrink-0" />
                            <span>{node.station_name}</span>
                          </p>
                          <p className="text-[11px] font-mono text-[#5B6B7F] mt-1 tabular-nums">
                            Arr {node.arrival_time} · Dep {node.departure_time}
                          </p>
                          <p className="text-[10px] font-mono text-slate-400 mt-1">
                            next &rarr; {node.next_station_name || 'NULL'}
                          </p>
                        </div>
                        <ArrowRight className="w-4 h-4 text-[#24476B] shrink-0" />
                      </div>
                    );
                  })}
                  <div className="px-3.5 py-2.5 rounded-xl bg-slate-200 text-[#1A2433] font-mono text-xs font-bold">
                    NULL
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { op: 'Insert at Head', cx: 'O(1)' },
                { op: 'Insert at Position', cx: 'O(n)' },
                { op: 'Search / Update', cx: 'O(n)' },
                { op: 'Delete / Traverse', cx: 'O(n)' },
              ].map((c) => (
                <div key={c.op} className="p-3.5 rounded-xl bg-[#F4F6F9] border border-slate-200/80">
                  <p className="text-xs text-[#5B6B7F]">{c.op}</p>
                  <p className="font-mono text-sm font-bold text-[#142B4A] mt-0.5 tabular-nums">
                    {c.cx}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
            <h3 className="font-display text-base font-bold text-[#142B4A]">Route Operations</h3>
              <p className="text-xs text-[#5B6B7F] leading-relaxed">
                Displays the active train route singly linked list. Route updates made in <strong>Route Management</strong> update these node pointers immediately.
              </p>
          </div>
        </div>
      )}

      {/* TAB 2: FIFO QUEUE (WAITING LIST) */}
      {activeTab === 'queue' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-xs text-[#5B6B7F]">
                <span>
                  Size: <strong className="tabular-nums text-[#142B4A]">{qState?.size ?? 0}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Empty:{' '}
                  <strong className="font-mono text-[#142B4A]">
                    {String(qState?.is_empty ?? qState?.size === 0)}
                  </strong>
                </span>
              </div>
              {qState?.trains && (
                <select
                  value={selectedTrainId}
                  onChange={(e) => setSelectedTrainId(e.target.value)}
                  className="px-3 py-2 text-xs bg-[#F4F6F9] border border-slate-200 rounded-xl text-[#1A2433] focus:outline-none focus:ring-2 focus:ring-[#24476B]"
                >
                  {qState.trains.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.train_number} · {t.train_name}
                      {t.waiting_count > 0 ? ` (${t.waiting_count} waiting)` : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {qState?.partitions?.length > 0 ? (
              <div className="space-y-4">
                {qState.partitions.map((part) => (
                  <div
                    key={part.key}
                    className="bg-[#F8FAFC] border border-slate-200 rounded-xl p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-bold text-[#142B4A]">
                        {part.journey_date} · Class {part.travel_class}
                      </span>
                      <span className="font-mono text-[#5B6B7F] tabular-nums">
                        Size: <strong className="text-[#142B4A]">{part.size}</strong> · Front:{' '}
                        <strong className="text-[#142B4A]">{part.front_pnr || '-'}</strong> · Rear:{' '}
                        <strong className="text-[#142B4A]">{part.rear_pnr || '-'}</strong>
                      </span>
                    </div>
                    <div className="overflow-x-auto pb-1">
                      <div className="flex items-center gap-3 min-w-max">
                        <div className="px-3.5 py-2.5 rounded-xl bg-[#142B4A] text-white font-mono text-xs font-bold">
                          FRONT
                        </div>
                        <ArrowRight className="w-4 h-4 text-[#24476B] shrink-0" />
                        {(part.nodes || []).map((node) => (
                          <div
                            key={`${part.key}-${node.waiting_position}-${node.pnr}`}
                            className="flex items-center gap-3"
                          >
                            <div className="bg-white border border-slate-200 rounded-xl p-3.5 min-w-[178px]">
                              <div className="flex justify-between font-mono text-xs font-bold">
                                <span className="text-[#D97706]">WL{node.waiting_position}</span>
                                <span className="text-[#24476B]">
                                  {node.travel_class || part.travel_class}
                                </span>
                              </div>
                              <p className="text-sm font-bold text-[#1A2433] mt-1">
                                {node.passenger_name}
                              </p>
                              <p className="text-[11px] font-mono text-[#5B6B7F] mt-1">
                                {node.pnr}
                              </p>
                            </div>
                            <ArrowRight className="w-4 h-4 text-[#24476B] shrink-0" />
                          </div>
                        ))}
                        <div className="px-3.5 py-2.5 rounded-xl bg-[#F28C38] text-white font-mono text-xs font-bold">
                          REAR
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="bg-[#F8FAFC] border border-slate-200 rounded-xl p-5 overflow-x-auto min-h-[190px] flex items-center">
                {!qState?.nodes?.length ? (
                  <div className="font-mono text-sm text-[#5B6B7F]">
                    FRONT &rarr; EMPTY QUEUE &larr; REAR
                  </div>
                ) : (
                  <div className="flex items-center gap-3 min-w-max">
                    <div className="px-3.5 py-2.5 rounded-xl bg-[#142B4A] text-white font-mono text-xs font-bold">
                      FRONT
                    </div>
                    <ArrowRight className="w-4 h-4 text-[#24476B] shrink-0" />
                    {qState.nodes.map((node) => (
                      <div
                        key={`${node.waiting_position}-${node.pnr}`}
                        className="flex items-center gap-3"
                      >
                        <div className="bg-white border border-slate-200 rounded-xl p-3.5 min-w-[180px]">
                          <div className="flex justify-between font-mono text-xs font-bold">
                            <span className="text-[#D97706]">WL{node.waiting_position}</span>
                            <span className="text-[#24476B]">{node.travel_class || '3A'}</span>
                          </div>
                          <p className="text-sm font-bold text-[#1A2433] mt-1">
                            {node.passenger_name}
                          </p>
                          <p className="text-[11px] font-mono text-[#5B6B7F] mt-1">{node.pnr}</p>
                        </div>
                        <ArrowRight className="w-4 h-4 text-[#24476B] shrink-0" />
                      </div>
                    ))}
                    <div className="px-3.5 py-2.5 rounded-xl bg-[#F28C38] text-white font-mono text-xs font-bold">
                      REAR
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {[
                { op: 'Enqueue', cx: 'O(1)' },
                { op: 'Dequeue', cx: 'O(1)' },
                { op: 'Peek', cx: 'O(1)' },
                { op: 'IsEmpty', cx: 'O(1)' },
                { op: 'Display', cx: 'O(n)' },
              ].map((c) => (
                <div key={c.op} className="p-3.5 rounded-xl bg-[#F4F6F9] border border-slate-200/80">
                  <p className="text-xs text-[#5B6B7F]">{c.op}</p>
                  <p className="font-mono text-sm font-bold text-[#142B4A] mt-0.5 tabular-nums">
                    {c.cx}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
            <h3 className="font-display text-base font-bold text-[#142B4A]">Queue Operations</h3>
              <p className="text-xs text-[#5B6B7F] leading-relaxed">
                Displays the active FIFO waiting-list queue partitioned by train, journey date, and travel class. Bookings and cancellations enqueue and dequeue nodes with O(1) lazy sequence tracking.
              </p>
          </div>
        </div>
      )}

      {/* TAB 3: PRIORITY QUEUE (BINARY MAX-HEAP) */}
      {activeTab === 'priority_queue' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#5B6B7F]">
              <span>
                Heap Size: <strong className="tabular-nums text-[#142B4A]">{pqState?.size ?? 0}</strong>
              </span>
              <span>Separate academic simulation · Does not alter normal FIFO waiting lists</span>
            </div>

            <MaxHeapTree
              nodes={normalizedHeapNodes}
              highlightIndices={heapHighlights}
              emptyMessage="Binary Max-Heap is empty (size = 0) — insert a priority request to visualize the tree."
            />

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { op: 'Insert (heapify-up)', cx: 'O(log n)' },
                { op: 'Extract Max', cx: 'O(log n)' },
                { op: 'Peek Max Root', cx: 'O(1)' },
                { op: 'Heapify Up/Down', cx: 'O(log n)' },
              ].map((c) => (
                <div key={c.op} className="p-3.5 rounded-xl bg-[#F4F6F9] border border-slate-200/80">
                  <p className="text-xs text-[#5B6B7F]">{c.op}</p>
                  <p className="font-mono text-sm font-bold text-[#F28C38] mt-0.5 tabular-nums">
                    {c.cx}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
            <h3 className="font-display text-base font-bold text-[#142B4A]">
              Max-Heap Operations
            </h3>
              <p className="text-xs text-[#5B6B7F] leading-relaxed">
                Displays pending priority requests ordered by the Binary Max-Heap (High &gt; Medium &gt; Normal, with FIFO tie-breaking). Approve or reject requests from <strong>Priority Requests</strong>.
              </p>
          </div>
        </div>
      )}
      {/* Extra ADS Visualizer Tabs (Confirmed List, RAC Queue, Hash Map) */}
      {activeTab === 'confirmed_list' && (
        <ConfirmedListVisualizer data={confirmedState} />
      )}
      {activeTab === 'rac_queue' && (
        <RacQueueVisualizer data={racState} />
      )}
      {activeTab === 'hash_map' && (
        <HashMapVisualizer data={hashState} />
      )}
      {activeTab === 'rail_rescue' && (
        <RailRescueGraphVisualizer
          graphData={graphState}
          loading={graphLoading}
          onRun={async (params) => {
            setGraphLoading(true);
            try {
              const res = await visualizerAPI.railRescueGraph(params);
              setGraphState(res.data);
            } catch (err) {
              setError(extractErrorMessage(err, 'Could not run RailRescue graph traversal.'));
            } finally {
              setGraphLoading(false);
            }
          }}
        />
      )}

    </div>
  );

  if (user) {
    return (
      <DashboardLayout
        title="ADS Visualizer"
        subtitle="Inspect Singly Linked Lists, FIFO Queues, Binary Max-Heap, Separate-Chaining Hash Map, and RailRescue Graph"
      >
        {content}
      </DashboardLayout>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6F9]">
      <Navbar />
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-10">
        <div className="mb-8">
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold text-[#142B4A] tracking-tight">
            DSA Visualizer
          </h1>
          <p className="text-sm text-[#5B6B7F] mt-1.5 max-w-2xl">
            Admin-only workspace to explore train route linked lists, waiting-list queues, and priority queues.
          </p>
        </div>
        {content}
      </main>
      <Footer />
    </div>
  );
}
