import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  MapPin,
  Plus,
  Search,
  Trash2,
  User,
  X,
} from 'lucide-react';
import DashboardLayout from '../layouts/DashboardLayout';
import MaxHeapTree from '../components/MaxHeapTree';
import { useToast } from '../components/ToastProvider';
import { useAuth } from '../context/AuthContext';
import {
  adminAPI,
  bookingAPI,
  dbAPI,
  extractErrorMessage,
  priorityAPI,
  trainAPI,
  waitingAPI,
} from '../services/api';

const CHART_PALETTE = ['#142B4A', '#0EA5E9', '#F28C38', '#94A3B8'];

const SECTION_META = {
  dashboard: {
    title: 'Admin Dashboard',
    subtitle: 'Overview of fleet capacity, reservations, RAC, waiting lists, and priority requests',
  },
  trains: {
    title: 'Train Management',
    subtitle: 'Add new trains, review seat availability, cancel services, or remove inactive trains',
  },
  routes: {
    title: 'Route Management',
    subtitle: 'Manage intermediate stations, arrival timings, and route distances',
  },
  bookings: {
    title: 'Reservations',
    subtitle: 'Search, filter, cancel, and export passenger booking records',
  },
  waitlist: {
    title: 'Waiting List & RAC',
    subtitle: 'Monitor active RAC allocations and FIFO waiting-list queues',
  },
  priority: {
    title: 'Priority Requests',
    subtitle: 'Review and process pending priority requests',
  },
  passengers: {
    title: 'Passengers',
    subtitle: 'Registered passenger and administrator accounts',
  },
  activity: {
    title: 'Activity Logs',
    subtitle: 'Audit history of bookings, cancellations, and administrative actions',
  },
  settings: {
    title: 'Settings',
    subtitle: 'Administrator profile and operational health overview',
  },
};

export default function AdminDashboardPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [searchParams] = useSearchParams();
  const rawSection = searchParams.get('section') || 'dashboard';
  const section = SECTION_META[rawSection] ? rawSection : 'dashboard';
  const sectionMeta = SECTION_META[section];

  const [analytics, setAnalytics] = useState(null);
  const [trains, setTrains] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [waiting, setWaiting] = useState([]);
  const [racEntries, setRacEntries] = useState([]);
  const [waitDateFilter, setWaitDateFilter] = useState('all');
  const [waitTrainFilter, setWaitTrainFilter] = useState('all');
  const [priority, setPriority] = useState({
    active_queue: [],
    heap_tree: [],
    processed_history: [],
  });
  const [priorityEdits, setPriorityEdits] = useState({});
  const [users, setUsers] = useState([]);
  const [activities, setActivities] = useState([]);
  const [serviceHealthy, setServiceHealthy] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Train CRUD
  const [trainForm, setTrainForm] = useState({
    train_number: '',
    train_name: '',
    source: 'Hyderabad',
    destination: 'Bengaluru',
    departure_time: '07:00',
    arrival_time: '17:30',
    duration: '10h 30m',
    total_seats: 16,
    fare: 1200,
  });

  // Route Management
  const [routeTrainId, setRouteTrainId] = useState('');
  const [routeData, setRouteData] = useState({ stations: [], total_distance_km: 0 });
  const [stopForm, setStopForm] = useState({
    station_name: '',
    station_code: '',
    arrival_time: '14:00',
    departure_time: '14:10',
    distance_km: 240,
    position_mode: 'tail',
    position: 1,
  });

  // Booking Filters
  const [pnrSearch, setPnrSearch] = useState('');
  const [filterTrain, setFilterTrain] = useState('');
  const [filterDate, setFilterDate] = useState('');

  const loadAll = useCallback(async () => {
    setError('');
    try {
      const [anRes, trRes, bkRes, wlRes, pqRes, usRes, acRes, dbRes] = await Promise.all([
        adminAPI.analytics(),
        trainAPI.list(),
        adminAPI.bookings({
          ...(pnrSearch.trim() ? { pnr: pnrSearch.trim() } : {}),
          ...(filterTrain ? { train_id: filterTrain } : {}),
          ...(filterDate ? { date: filterDate } : {}),
        }),
        waitingAPI.listAll(),
        priorityAPI.list(),
        adminAPI.users(),
        adminAPI.activity(),
        dbAPI.status().catch(() => null),
      ]);
      setAnalytics(anRes.data);
      const tList = trRes.data?.trains || [];
      setTrains(tList);
      setBookings(bkRes.data?.bookings || []);
      setWaiting(wlRes.data?.entries || []);
      setRacEntries(wlRes.data?.rac_entries || []);
      setPriority(
        pqRes.data || { active_queue: [], heap_tree: [], processed_history: [] }
      );
      setUsers(usRes.data?.users || []);
      setActivities(acRes.data?.activities || []);
      setServiceHealthy(Boolean(dbRes?.data?.connected));
      if (!routeTrainId && tList.length > 0) {
        setRouteTrainId(String(tList[0].id));
      }
    } catch (err) {
      setError(extractErrorMessage(err, 'Unable to load admin console data.'));
    } finally {
      setLoading(false);
    }
  }, [pnrSearch, filterTrain, filterDate, routeTrainId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const loadRoute = useCallback(async () => {
    if (!routeTrainId) return;
    try {
      const res = await trainAPI.getRoute(routeTrainId);
      setRouteData(res.data);
    } catch {
      setRouteData({ stations: [], total_distance_km: 0 });
    }
  }, [routeTrainId]);

  useEffect(() => {
    loadRoute();
  }, [loadRoute]);

  const handleCreateTrain = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await adminAPI.createTrain({
        ...trainForm,
        total_seats: Number(trainForm.total_seats),
        fare: Number(trainForm.fare),
      });
      const addedNumber = trainForm.train_number;
      setTrainForm({ ...trainForm, train_number: '', train_name: '' });
      showToast(`Train ${addedNumber} added to the fleet.`, 'success');
      await loadAll();
    } catch (err) {
      const msg = extractErrorMessage(err, 'Could not create train.');
      setError(msg);
      showToast(msg, 'error');
    }
  };

  const handleDeleteTrain = async (id, num) => {
    setError('');
    try {
      await adminAPI.deleteTrain(id);
      showToast(`Train ${num} deleted.`, 'info');
      await loadAll();
    } catch (err) {
      const msg = extractErrorMessage(err, 'Could not delete train.');
      setError(msg);
      showToast(msg, 'error');
    }
  };

  const handleCancelTrainService = async (id, num) => {
    setError('');
    try {
      const res = await adminAPI.cancelTrainService(id, 'Operational cancellation by admin');
      showToast(res.data?.message || `Service cancelled for Train ${num}.`, 'success');
      await loadAll();
    } catch (err) {
      const msg = extractErrorMessage(err, 'Could not cancel train service.');
      setError(msg);
      showToast(msg, 'error');
    }
  };

  const handleExportCsv = () => {
    const header = ['PNR', 'GroupPNR', 'Passenger', 'Train', 'Class', 'Date', 'Boarding', 'Destination', 'Status', 'Seat', 'RAC', 'WL', 'Fare'];
    const rows = bookings.map((b) => [
      b.pnr, b.group_pnr || b.pnr, b.passenger_name, b.train_number, b.travel_class,
      b.journey_date, b.boarding_station || b.source, b.destination_station || b.destination,
      b.status, b.seat_label || b.seat_number || '', b.rac_label || '', b.wl_label || '',
      b.fare_paid ?? b.fare ?? 0,
    ]);
    const csv = [header, ...rows].map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `railconnect-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('CSV reservation report exported.', 'success');
  };

  const handleExportPdf = async () => {
    const { jsPDF } = await import('jspdf');
    const doc = new jsPDF({ orientation: 'landscape' });
    doc.setFontSize(14);
    doc.text('RailConnect — Operations & Reservation Report', 14, 15);
    doc.setFontSize(9);
    doc.text(`Generated: ${new Date().toLocaleString()} | Bookings: ${bookings.length} | Trains: ${trains.length}`, 14, 22);
    let y = 30;
    doc.text('PNR | Passenger | Train | Class | Date | Status | Allocation | Fare', 14, y);
    y += 6;
    for (const b of bookings.slice(0, 32)) {
      const slot = b.seat_label || b.rac_label || b.wl_label || '—';
      doc.text(`${b.pnr} | ${b.passenger_name} | ${b.train_number} | ${b.travel_class} | ${b.journey_date} | ${b.status} | ${slot} | INR ${b.fare_paid ?? b.fare ?? 0}`, 14, y);
      y += 5.5;
      if (y > 195) break;
    }
    doc.save(`railconnect-report-${new Date().toISOString().slice(0, 10)}.pdf`);
    showToast('PDF operations report downloaded.', 'success');
  };

  const handleAddStation = async (e) => {
    e.preventDefault();
    if (!routeTrainId) return;
    setError('');
    try {
      const res = await trainAPI.addStation(routeTrainId, {
        ...stopForm,
        distance_km: Number(stopForm.distance_km),
        position: Number(stopForm.position),
      });
      setStopForm({ ...stopForm, station_name: '', station_code: '' });
      showToast(res.data.message || 'Station added to route.', 'success');
      await loadRoute();
      await loadAll();
    } catch (err) {
      const msg = extractErrorMessage(err, 'Could not add station to route.');
      setError(msg);
      showToast(msg, 'error');
    }
  };

  const handleDeleteStation = async (stationId) => {
    if (!routeTrainId) return;
    setError('');
    try {
      const res = await trainAPI.deleteStation(routeTrainId, stationId);
      showToast(res.data.message || 'Station removed from route.', 'info');
      await loadRoute();
      await loadAll();
    } catch (err) {
      const msg = extractErrorMessage(err, 'Could not remove station.');
      setError(msg);
      showToast(msg, 'error');
    }
  };

  const handleCancelBooking = async (pnr) => {
    setError('');
    try {
      const res = await bookingAPI.cancel(pnr);
      showToast(res.data.message || `Booking ${pnr} cancelled.`, 'success');
      window.dispatchEvent(new CustomEvent('railconnect:availability-changed'));
      await loadAll();
    } catch (err) {
      const msg = extractErrorMessage(err, 'Cancellation failed.');
      setError(msg);
      showToast(msg, 'error');
    }
  };

  const handleAssignPriority = async (id, currentPriority) => {
    setError('');
    try {
      const nextPriority = Number(priorityEdits[id] ?? currentPriority);
      const res = await adminAPI.updatePriority(id, { priority: nextPriority, verified: true });
      showToast(res.data.message || `Updated PRQ-${id}.`, 'success');
      await loadAll();
    } catch (err) {
      const msg = extractErrorMessage(err, 'Could not update priority level.');
      setError(msg);
      showToast(msg, 'error');
    }
  };

  const handlePriorityDecision = async (id, decision) => {
    setError('');
    try {
      const res = await adminAPI.decidePriority(id, decision);
      showToast(res.data.message || `Request ${decision}d.`, 'success');
      await loadAll();
    } catch (err) {
      const msg = extractErrorMessage(err, 'Could not update priority request.');
      setError(msg);
      showToast(msg, 'error');
    }
  };

  const stats = analytics?.stats || {};
  const statusDistribution = analytics?.status_distribution || [];
  const hasStatusData = statusDistribution.some((e) => Number(e.value || 0) > 0);
  const occupancyData = (analytics?.train_occupancy || []).slice(0, 8);
  const hasOccupancyData = occupancyData.some((e) => Number(e.occupancy_pct || 0) > 0);

  const heapNodes = (priority.heap_tree?.length ? priority.heap_tree : priority.active_queue || []).map(
    (n) => ({ ...n, priority_score: n.priority_score ?? n.priority ?? 1 })
  );

  const inputClass =
    'px-3 py-2 text-sm bg-[#F4F6F9] border border-slate-200 rounded-xl text-[#1A2433] focus:outline-none focus:ring-2 focus:ring-[#24476B] focus:bg-white transition-colors';

  return (
    <DashboardLayout title={sectionMeta.title} subtitle={sectionMeta.subtitle}>
      <div className="space-y-6">
        {error && (
          <div className="p-3.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl">
            {error}
          </div>
        )}

        {/* 1. DASHBOARD */}
        {section === 'dashboard' && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
              {[
                { label: 'Total Passengers', value: stats.total_passengers ?? 0, tone: 'text-[#1A2433]' },
                { label: 'Total Bookings', value: stats.total_bookings ?? 0, tone: 'text-[#142B4A]' },
                { label: 'Confirmed', value: stats.confirmed_bookings ?? 0, tone: 'text-emerald-700' },
                { label: 'RAC', value: stats.rac_passengers ?? 0, tone: 'text-sky-700' },
                { label: 'Waiting List', value: stats.waiting_passengers ?? 0, tone: 'text-[#D97706]' },
                { label: 'Cancelled', value: stats.cancelled_bookings ?? 0, tone: 'text-[#5B6B7F]' },
              ].map((kpi) => (
                <div key={kpi.label} className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs">
                  <p className="text-xs font-medium text-[#5B6B7F]">{kpi.label}</p>
                  <p className={`font-display text-3xl font-extrabold mt-2 tabular-nums ${kpi.tone}`}>
                    {loading ? '—' : kpi.value}
                  </p>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
                <h2 className="font-display text-base font-bold text-[#142B4A] mb-4">
                  Booking Distribution
                </h2>
                {!hasStatusData ? (
                  <div className="h-64 rounded-xl border border-dashed border-slate-200 bg-[#F4F6F9] flex items-center justify-center text-sm text-[#5B6B7F]">
                    No booking records available yet.
                  </div>
                ) : (
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={statusDistribution}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                        <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#5B6B7F' }} />
                        <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#5B6B7F' }} />
                        <Tooltip contentStyle={{ borderRadius: '12px', border: '1px solid #E2E8F0', fontSize: '12px' }} />
                        <Bar dataKey="value" radius={[8, 8, 0, 0]}>
                          {statusDistribution.map((entry, idx) => (
                            <Cell
                              key={idx}
                              fill={
                                entry.name?.toLowerCase().includes('confirm')
                                  ? '#142B4A'
                                  : entry.name?.toLowerCase() === 'rac'
                                    ? '#0EA5E9'
                                    : entry.name?.toLowerCase().includes('wait')
                                      ? '#F28C38'
                                      : entry.name?.toLowerCase().includes('cancel')
                                        ? '#94A3B8'
                                        : CHART_PALETTE[idx % CHART_PALETTE.length]
                              }
                            />
                          ))}
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
                <h2 className="font-display text-base font-bold text-[#142B4A] mb-4">
                  Train Occupancy (%)
                </h2>
                {!hasOccupancyData ? (
                  <div className="h-64 rounded-xl border border-dashed border-slate-200 bg-[#F4F6F9] flex items-center justify-center text-sm text-[#5B6B7F]">
                    No active seat occupancy recorded yet.
                  </div>
                ) : (
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={occupancyData}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                        <XAxis dataKey="train_number" tick={{ fontSize: 11, fill: '#5B6B7F' }} />
                        <YAxis domain={[0, 100]} tick={{ fontSize: 12, fill: '#5B6B7F' }} />
                        <Tooltip contentStyle={{ borderRadius: '12px', border: '1px solid #E2E8F0', fontSize: '12px' }} />
                        <Bar dataKey="occupancy_pct" fill="#F28C38" radius={[8, 8, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 2. TRAIN MANAGEMENT */}
        {section === 'trains' && (
          <div className="space-y-6">
            <form
              onSubmit={handleCreateTrain}
              className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4"
            >
              <h2 className="font-display text-base font-bold text-[#142B4A]">Add New Train</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                <input
                  required
                  placeholder="Train Number"
                  value={trainForm.train_number}
                  onChange={(e) => setTrainForm({ ...trainForm, train_number: e.target.value })}
                  className={inputClass}
                />
                <input
                  required
                  placeholder="Train Name"
                  value={trainForm.train_name}
                  onChange={(e) => setTrainForm({ ...trainForm, train_name: e.target.value })}
                  className={`${inputClass} sm:col-span-2`}
                />
                <input
                  required
                  placeholder="Source"
                  value={trainForm.source}
                  onChange={(e) => setTrainForm({ ...trainForm, source: e.target.value })}
                  className={inputClass}
                />
                <input
                  required
                  placeholder="Destination"
                  value={trainForm.destination}
                  onChange={(e) => setTrainForm({ ...trainForm, destination: e.target.value })}
                  className={inputClass}
                />
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                <input
                  placeholder="Dep (07:00)"
                  value={trainForm.departure_time}
                  onChange={(e) => setTrainForm({ ...trainForm, departure_time: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
                <input
                  placeholder="Arr (17:30)"
                  value={trainForm.arrival_time}
                  onChange={(e) => setTrainForm({ ...trainForm, arrival_time: e.target.value })}
                  className={`${inputClass} font-mono`}
                />
                <input
                  type="number"
                  min={4}
                  placeholder="Seats"
                  value={trainForm.total_seats}
                  onChange={(e) => setTrainForm({ ...trainForm, total_seats: e.target.value })}
                  className={`${inputClass} tabular-nums`}
                />
                <input
                  type="number"
                  min={100}
                  placeholder="Base Fare"
                  value={trainForm.fare}
                  onChange={(e) => setTrainForm({ ...trainForm, fare: e.target.value })}
                  className={`${inputClass} tabular-nums`}
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-xl transition-colors whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Train</span>
                </button>
              </div>
            </form>

            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs overflow-x-auto">
              {trains.length === 0 ? (
                <p className="text-sm text-[#5B6B7F] py-8 text-center">No trains found in the catalogue.</p>
              ) : (
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-[#5B6B7F]">
                      <th className="py-2.5 pr-4">Train</th>
                      <th className="py-2.5 pr-4">Route</th>
                      <th className="py-2.5 pr-4">Stops</th>
                      <th className="py-2.5 pr-4">Capacity</th>
                      <th className="py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {trains.map((t) => (
                      <tr key={t.id} className="hover:bg-[#F4F6F9]/60 transition-colors">
                        <td className="py-3 pr-4">
                          <p className="font-semibold text-[#1A2433]">{t.train_name}</p>
                          <p className="font-mono text-xs text-[#5B6B7F]">#{t.train_number}</p>
                        </td>
                        <td className="py-3 pr-4 text-[#1A2433]">
                          {t.source} &rarr; {t.destination}
                        </td>
                        <td className="py-3 pr-4 tabular-nums text-[#5B6B7F]">{t.stop_count}</td>
                        <td className="py-3 pr-4 tabular-nums text-[#1A2433]">
                          {t.available_seats} / {t.total_seats} open
                        </td>
                        <td className="py-3 text-right space-x-3 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => handleCancelTrainService(t.id, t.train_number)}
                            className="text-xs font-semibold text-[#C2410C] hover:text-[#9A3412] whitespace-nowrap"
                          >
                            Cancel Service
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteTrain(t.id, t.train_number)}
                            className="text-xs font-semibold text-red-700 hover:text-red-900 whitespace-nowrap"
                          >
                            Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {/* 3. ROUTE MANAGEMENT */}
        {section === 'routes' && (
          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-[#142B4A]">Train Route Stops</h2>
                <p className="text-xs text-[#5B6B7F] mt-0.5">
                  Total Distance:{' '}
                  <strong className="tabular-nums text-[#142B4A]">{routeData.total_distance_km} km</strong>{' '}
                  · Stops:{' '}
                  <strong className="tabular-nums text-[#142B4A]">{routeData.stations?.length || 0}</strong>
                </p>
              </div>
              <select
                value={routeTrainId}
                onChange={(e) => setRouteTrainId(e.target.value)}
                className={inputClass}
              >
                {trains.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.train_number} · {t.train_name}
                  </option>
                ))}
              </select>
            </div>

            <div className="bg-[#F8FAFC] border border-slate-200 rounded-xl p-4 overflow-x-auto">
              {(routeData.stations || []).length === 0 ? (
                <p className="text-sm text-[#5B6B7F] py-6 text-center">No stations configured for this route.</p>
              ) : (
                <div className="flex items-center gap-2 min-w-max">
                  {routeData.stations.map((st, idx) => (
                    <div key={`${st.station_id}-${idx}`} className="flex items-center gap-2">
                      <div className="bg-white border border-slate-200 rounded-xl p-3 min-w-[168px]">
                        <div className="flex items-center justify-between text-[11px] font-mono text-[#24476B] font-semibold">
                          <span>{st.station_code}</span>
                          <button
                            type="button"
                            onClick={() => handleDeleteStation(st.station_id)}
                            className="text-red-600 hover:text-red-800 transition-colors"
                            title="Delete station"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        <p className="text-sm font-bold text-[#1A2433] mt-1 flex items-center gap-1">
                          <MapPin className="w-3 h-3 text-[#F28C38] shrink-0" />
                          <span>{st.station_name}</span>
                        </p>
                        <p className="text-[11px] font-mono text-[#5B6B7F] mt-0.5 tabular-nums">
                          {st.distance_km} km · {st.departure_time}
                        </p>
                      </div>
                      {idx < routeData.stations.length - 1 && (
                        <ArrowRight className="w-4 h-4 text-[#24476B] shrink-0" />
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <form onSubmit={handleAddStation} className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
              <input
                required
                placeholder="Station Name"
                value={stopForm.station_name}
                onChange={(e) => setStopForm({ ...stopForm, station_name: e.target.value })}
                className={`${inputClass} text-xs`}
              />
              <input
                placeholder="Code"
                value={stopForm.station_code}
                onChange={(e) => setStopForm({ ...stopForm, station_code: e.target.value.toUpperCase() })}
                className={`${inputClass} text-xs font-mono`}
              />
              <input
                placeholder="Arr (14:00)"
                value={stopForm.arrival_time}
                onChange={(e) => setStopForm({ ...stopForm, arrival_time: e.target.value })}
                className={`${inputClass} text-xs font-mono`}
              />
              <input
                type="number"
                placeholder="Dist km"
                value={stopForm.distance_km}
                onChange={(e) => setStopForm({ ...stopForm, distance_km: e.target.value })}
                className={`${inputClass} text-xs font-mono tabular-nums`}
              />
              <select
                value={stopForm.position_mode}
                onChange={(e) => setStopForm({ ...stopForm, position_mode: e.target.value })}
                className={`${inputClass} text-xs`}
              >
                <option value="tail">Insert at End</option>
                <option value="head">Insert at Start</option>
                <option value="position">Insert at Position 1</option>
              </select>
              <button
                type="submit"
                className="px-3 py-2 text-xs font-semibold text-white bg-[#F28C38] hover:bg-[#DF7B27] rounded-xl transition-colors whitespace-nowrap"
              >
                Add Station
              </button>
            </form>
          </div>
        )}

        {/* 4. RESERVATIONS */}
        {section === 'bookings' && (
          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 flex-1 min-w-[260px]">
                <div className="relative sm:col-span-2">
                  <Search className="w-4 h-4 text-[#5B6B7F] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={pnrSearch}
                    onChange={(e) => setPnrSearch(e.target.value)}
                    placeholder="Search by PNR..."
                    className={`w-full pl-9 pr-3 ${inputClass}`}
                  />
                </div>
                <select value={filterTrain} onChange={(e) => setFilterTrain(e.target.value)} className={inputClass}>
                  <option value="">All Trains</option>
                  {trains.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.train_number} · {t.train_name}
                    </option>
                  ))}
                </select>
                <input type="date" value={filterDate} onChange={(e) => setFilterDate(e.target.value)} className={inputClass} />
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="px-3 py-2 text-xs font-semibold bg-[#F4F6F9] hover:bg-[#E7ECF3] text-[#142B4A] border border-slate-200 rounded-xl"
                >
                  Export CSV
                </button>
                <button
                  type="button"
                  onClick={handleExportPdf}
                  className="px-3 py-2 text-xs font-semibold bg-[#142B4A] hover:bg-[#0F223B] text-white rounded-xl"
                >
                  Export PDF
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              {bookings.length === 0 ? (
                <p className="text-sm text-[#5B6B7F] py-8 text-center">No reservations match your filter criteria.</p>
              ) : (
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-[#5B6B7F]">
                      <th className="py-2.5 pr-4">PNR</th>
                      <th className="py-2.5 pr-4">Passenger</th>
                      <th className="py-2.5 pr-4">Train</th>
                      <th className="py-2.5 pr-4">Date / Class</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {bookings.map((b) => (
                      <tr key={b.id} className="hover:bg-[#F4F6F9]/60 transition-colors">
                        <td className="py-3 pr-4 font-mono text-xs font-bold text-[#142B4A]">{b.pnr}</td>
                        <td className="py-3 pr-4 text-[#1A2433]">{b.passenger_name}</td>
                        <td className="py-3 pr-4 text-xs text-[#5B6B7F]">
                          {b.train_number} · {b.train_name}
                        </td>
                        <td className="py-3 pr-4 text-xs tabular-nums text-[#5B6B7F]">
                          {b.journey_date} · {b.travel_class}
                        </td>
                        <td className="py-3 pr-4 text-xs font-semibold">
                          <span
                            className={
                              b.status === 'Confirmed'
                                ? 'text-emerald-700'
                                : b.status === 'RAC'
                                  ? 'text-sky-700'
                                  : b.status === 'Waiting'
                                    ? 'text-[#D97706]'
                                    : 'text-[#5B6B7F]'
                            }
                          >
                            {b.status}
                            {b.seat_number ? ` (#${b.seat_number})` : ''}
                            {b.status === 'RAC' && b.rac_position ? ` (RAC${b.rac_position})` : ''}
                            {b.status === 'Waiting' && b.waiting_position ? ` (WL${b.waiting_position})` : ''}
                          </span>
                        </td>
                        <td className="py-3 text-right">
                          {b.status !== 'Cancelled' && (
                            <button
                              type="button"
                              onClick={() => handleCancelBooking(b.pnr)}
                              className="text-xs font-semibold text-red-700 hover:underline whitespace-nowrap"
                            >
                              Cancel
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {/* 5. WAITING LIST & RAC */}
        {section === 'waitlist' && (() => {
          const allRecords = [...waiting, ...racEntries];
          const waitDates = [...new Set(allRecords.map((w) => w.journey_date).filter(Boolean))].sort();
          const waitTrains = [...new Map(
            allRecords.map((w) => [String(w.train_number), `${w.train_number} · ${w.train_name}`])
          ).entries()].sort((a, b) => a[0].localeCompare(b[0]));
          const filteredWaiting = waiting.filter(
            (w) =>
              (waitDateFilter === 'all' || w.journey_date === waitDateFilter) &&
              (waitTrainFilter === 'all' || String(w.train_number) === waitTrainFilter)
          );
          const filteredRac = racEntries.filter(
            (w) =>
              (waitDateFilter === 'all' || w.journey_date === waitDateFilter) &&
              (waitTrainFilter === 'all' || String(w.train_number) === waitTrainFilter)
          );
          return (
            <div className="space-y-6">
              {(waitDates.length > 1 || waitTrains.length > 1) && (
                <div className="flex flex-wrap items-center gap-2">
                  {waitDates.length > 1 && (
                    <select
                      aria-label="Filter by date"
                      value={waitDateFilter}
                      onChange={(e) => setWaitDateFilter(e.target.value)}
                      className="px-3 py-1.5 text-xs font-semibold bg-white border border-slate-200 rounded-xl text-[#142B4A]"
                    >
                      <option value="all">All Dates ({waitDates.length})</option>
                      {waitDates.map((d) => <option key={d} value={d}>{d}</option>)}
                    </select>
                  )}
                  {waitTrains.length > 1 && (
                    <select
                      aria-label="Filter by train"
                      value={waitTrainFilter}
                      onChange={(e) => setWaitTrainFilter(e.target.value)}
                      className="px-3 py-1.5 text-xs font-semibold bg-white border border-slate-200 rounded-xl text-[#142B4A]"
                    >
                      <option value="all">All Trains ({waitTrains.length})</option>
                      {waitTrains.map(([num, label]) => <option key={num} value={num}>{label}</option>)}
                    </select>
                  )}
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs overflow-x-auto">
                <h2 className="font-display text-base font-bold text-[#142B4A] mb-4">
                  RAC Reservations ({filteredRac.length})
                </h2>
                {filteredRac.length === 0 ? (
                  <p className="text-sm text-[#5B6B7F] py-6 text-center">No passengers currently in RAC status.</p>
                ) : (
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-medium text-[#5B6B7F]">
                        <th className="py-2.5 pr-4">RAC Pos</th>
                        <th className="py-2.5 pr-4">PNR</th>
                        <th className="py-2.5 pr-4">Passenger</th>
                        <th className="py-2.5 pr-4">Train</th>
                        <th className="py-2.5 pr-4">Class / Date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredRac.map((r) => (
                        <tr key={r.pnr} className="hover:bg-[#F4F6F9]/60 transition-colors">
                          <td className="py-3 pr-4 font-mono text-xs font-bold text-sky-700">
                            RAC{r.rac_position}
                          </td>
                          <td className="py-3 pr-4 font-mono text-xs text-[#142B4A]">{r.pnr}</td>
                          <td className="py-3 pr-4 font-medium text-[#1A2433]">{r.passenger_name}</td>
                          <td className="py-3 pr-4 text-xs text-[#5B6B7F]">{r.train_number} · {r.train_name}</td>
                          <td className="py-3 pr-4 text-xs tabular-nums text-[#5B6B7F]">{r.travel_class} · {r.journey_date}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs overflow-x-auto">
                <h2 className="font-display text-base font-bold text-[#142B4A] mb-4">
                  Waiting List ({filteredWaiting.length})
                </h2>
                {filteredWaiting.length === 0 ? (
                  <p className="text-sm text-[#5B6B7F] py-6 text-center">No passengers currently on the waiting list.</p>
                ) : (
                  <table className="w-full text-left border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-medium text-[#5B6B7F]">
                        <th className="py-2.5 pr-4">WL Pos</th>
                        <th className="py-2.5 pr-4">PNR</th>
                        <th className="py-2.5 pr-4">Passenger</th>
                        <th className="py-2.5 pr-4">Train</th>
                        <th className="py-2.5 pr-4">Class / Date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredWaiting.map((w) => (
                        <tr key={w.pnr} className="hover:bg-[#F4F6F9]/60 transition-colors">
                          <td className="py-3 pr-4 font-mono text-xs font-bold text-[#D97706]">
                            WL{w.waiting_position}
                          </td>
                          <td className="py-3 pr-4 font-mono text-xs text-[#142B4A]">{w.pnr}</td>
                          <td className="py-3 pr-4 font-medium text-[#1A2433]">{w.passenger_name}</td>
                          <td className="py-3 pr-4 text-xs text-[#5B6B7F]">{w.train_number} · {w.train_name}</td>
                          <td className="py-3 pr-4 text-xs tabular-nums text-[#5B6B7F]">{w.travel_class} · {w.journey_date}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          );
        })()}

        {/* 6. PRIORITY REQUESTS */}
        {section === 'priority' && (
          <div className="space-y-6">
            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-[#142B4A]">
                  Pending Priority Order
                </h2>
                <span className="font-mono text-xs text-[#5B6B7F] tabular-nums">
                  Pending: <strong className="text-[#142B4A]">{heapNodes.length}</strong>
                </span>
              </div>
              <MaxHeapTree
                nodes={heapNodes}
                compact
                emptyMessage="No pending priority requests."
              />
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs overflow-x-auto">
              <h3 className="font-display text-base font-bold text-[#142B4A] mb-4">
                Verify, Assign Priority &amp; Decide
              </h3>
              {(priority.active_queue || []).length === 0 ? (
                <p className="text-sm text-[#5B6B7F] py-8 text-center">No pending priority requests.</p>
              ) : (
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-medium text-[#5B6B7F]">
                      <th className="py-2.5 pr-3">Order</th>
                      <th className="py-2.5 pr-3">Passenger</th>
                      <th className="py-2.5 pr-3">PNR / Journey</th>
                      <th className="py-2.5 pr-3">Priority Level</th>
                      <th className="py-2.5 pr-3">Verified</th>
                      <th className="py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {priority.active_queue.map((req) => (
                      <tr key={req.id} className="hover:bg-[#F4F6F9]/60 transition-colors">
                        <td className="py-3 pr-3 font-mono text-xs font-bold text-[#142B4A] tabular-nums">
                          #{req.order_rank}
                        </td>
                        <td className="py-3 pr-3">
                          <p className="font-medium text-[#1A2433]">{req.passenger_name}</p>
                          <p className="text-[11px] text-[#5B6B7F] max-w-[220px] truncate">{req.reason}</p>
                        </td>
                        <td className="py-3 pr-3 text-xs text-[#5B6B7F]">
                          <p className="font-mono font-bold text-[#24476B]">{req.pnr || '—'}</p>
                          <p>{req.train_number || '—'} · {req.travel_class || '—'} · {req.journey_date}</p>
                        </td>
                        <td className="py-3 pr-3">
                          <select
                            aria-label={`Assign priority for PRQ-${req.id}`}
                            value={priorityEdits[req.id] ?? String(req.priority)}
                            onChange={(e) =>
                              setPriorityEdits((prev) => ({ ...prev, [req.id]: e.target.value }))
                            }
                            className="px-2 py-1 text-xs font-semibold bg-[#F4F6F9] border border-slate-200 rounded-lg text-[#142B4A]"
                          >
                            <option value="3">P3 · High</option>
                            <option value="2">P2 · Medium</option>
                            <option value="1">P1 · Normal</option>
                          </select>
                        </td>
                        <td className="py-3 pr-3 text-xs">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full font-semibold ${
                              req.admin_verified
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-slate-100 text-[#5B6B7F] border border-slate-200'
                            }`}
                          >
                            {req.admin_verified ? 'Verified' : 'Pending'}
                          </span>
                        </td>
                        <td className="py-3 text-right">
                          <div className="inline-flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleAssignPriority(req.id, req.priority)}
                              className="px-2.5 py-1.5 text-xs font-semibold text-[#142B4A] bg-[#EBF2F8] hover:bg-[#DCE7F2] rounded-lg transition-colors whitespace-nowrap"
                            >
                              Verify &amp; Set
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePriorityDecision(req.id, 'approve')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-lg transition-colors whitespace-nowrap"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Approve</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePriorityDecision(req.id, 'reject')}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded-lg transition-colors whitespace-nowrap"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>Reject</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}

        {/* 7. PASSENGERS */}
        {section === 'passengers' && (
          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs overflow-x-auto">
            <h2 className="font-display text-base font-bold text-[#142B4A] mb-4">
              Registered Accounts ({users.length})
            </h2>
            {users.length === 0 ? (
              <p className="text-sm text-[#5B6B7F] py-8 text-center">No registered accounts found.</p>
            ) : (
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-[#5B6B7F]">
                    <th className="py-2.5 pr-4">ID</th>
                    <th className="py-2.5 pr-4">Name</th>
                    <th className="py-2.5 pr-4">Email</th>
                    <th className="py-2.5 pr-4">Phone</th>
                    <th className="py-2.5 pr-4">Role</th>
                    <th className="py-2.5 text-right">Bookings</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {users.map((u) => {
                    const userBookingCount = bookings.filter((b) => b.user_id === u.id).length;
                    return (
                      <tr key={u.id} className="hover:bg-[#F4F6F9]/60 transition-colors">
                        <td className="py-3 pr-4 font-mono text-xs text-[#5B6B7F] tabular-nums">#{u.id}</td>
                        <td className="py-3 pr-4 font-medium text-[#1A2433]">{u.name}</td>
                        <td className="py-3 pr-4 text-xs text-[#5B6B7F]">{u.email}</td>
                        <td className="py-3 pr-4 text-xs font-mono text-[#5B6B7F]">{u.phone || '—'}</td>
                        <td className="py-3 pr-4">
                          <span className={`text-xs font-semibold capitalize ${u.role === 'admin' ? 'text-[#C2410C]' : 'text-[#24476B]'}`}>
                            {u.role}
                          </span>
                        </td>
                        <td className="py-3 text-right font-mono text-xs font-semibold text-[#142B4A] tabular-nums">
                          {userBookingCount}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* 8. ACTIVITY LOGS */}
        {section === 'activity' && (
          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs overflow-x-auto">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h2 className="font-display text-base font-bold text-[#142B4A]">
                System Activity Logs ({activities.length})
              </h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="px-3 py-1.5 text-xs font-semibold bg-[#F4F6F9] hover:bg-[#E7ECF3] text-[#142B4A] border border-slate-200 rounded-xl"
                >
                  Export CSV
                </button>
                <button
                  type="button"
                  onClick={handleExportPdf}
                  className="px-3 py-1.5 text-xs font-semibold bg-[#142B4A] hover:bg-[#0F223B] text-white rounded-xl"
                >
                  Export PDF
                </button>
              </div>
            </div>
            {activities.length === 0 ? (
              <p className="text-sm text-[#5B6B7F] py-8 text-center">No activity logged yet.</p>
            ) : (
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-medium text-[#5B6B7F]">
                    <th className="py-2.5 pr-4">Time</th>
                    <th className="py-2.5 pr-4">Action</th>
                    <th className="py-2.5 pr-4">Actor</th>
                    <th className="py-2.5">Description</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {activities.map((a) => (
                    <tr key={a.id} className="hover:bg-[#F4F6F9]/60 transition-colors">
                      <td className="py-3 pr-4 font-mono text-[11px] text-[#5B6B7F] whitespace-nowrap tabular-nums">
                        {a.created_at ? new Date(a.created_at).toLocaleString() : '—'}
                      </td>
                      <td className="py-3 pr-4 font-mono text-xs font-semibold text-[#142B4A] whitespace-nowrap">
                        {a.action_type}
                      </td>
                      <td className="py-3 pr-4 text-xs text-[#1A2433] whitespace-nowrap">
                        <span className="font-medium">{a.user_name || 'System'}</span>
                        {a.user_role ? (
                          <span className="ml-1.5 text-[11px] text-[#5B6B7F] capitalize">({a.user_role})</span>
                        ) : null}
                      </td>
                      <td className="py-3 text-xs text-[#5B6B7F]">{a.description}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* 9. SETTINGS */}
        {section === 'settings' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#EBF2F8] text-[#142B4A] flex items-center justify-center">
                  <User className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-display text-base font-bold text-[#142B4A]">Administrator Account</h2>
                  <p className="text-xs text-[#5B6B7F]">{user?.email || '—'}</p>
                </div>
              </div>
              <dl className="divide-y divide-slate-100 text-sm">
                <div className="py-2.5 flex justify-between">
                  <dt className="text-[#5B6B7F]">Name</dt>
                  <dd className="font-semibold text-[#1A2433]">{user?.name || '—'}</dd>
                </div>
                <div className="py-2.5 flex justify-between">
                  <dt className="text-[#5B6B7F]">Role</dt>
                  <dd className="font-semibold text-[#C2410C] capitalize">{user?.role || 'admin'}</dd>
                </div>
              </dl>
              <Link
                to="/profile"
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-xl transition-colors"
              >
                <span>Edit Profile Details</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
              <div className="flex items-center gap-3">
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${serviceHealthy ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-display text-base font-bold text-[#142B4A]">Service Status</h2>
                  <p className="text-xs text-[#5B6B7F]">
                    {serviceHealthy === null
                      ? 'Checking service availability...'
                      : serviceHealthy
                        ? 'All reservation services are operational.'
                        : 'Reservation service needs attention.'}
                  </p>
                </div>
              </div>
              <dl className="divide-y divide-slate-100 text-sm">
                <div className="py-2.5 flex justify-between">
                  <dt className="text-[#5B6B7F]">Active Trains</dt>
                  <dd className="font-mono font-bold text-[#142B4A] tabular-nums">{trains.length}</dd>
                </div>
                <div className="py-2.5 flex justify-between">
                  <dt className="text-[#5B6B7F]">Registered Accounts</dt>
                  <dd className="font-mono font-bold text-[#142B4A] tabular-nums">{users.length}</dd>
                </div>
                <div className="py-2.5 flex justify-between">
                  <dt className="text-[#5B6B7F]">Booking Window</dt>
                  <dd className="font-mono font-bold text-[#142B4A]">60 Days</dd>
                </div>
              </dl>
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
