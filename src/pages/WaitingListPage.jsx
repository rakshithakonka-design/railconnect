import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Clock,
  RefreshCw,
  Search,
  TrainFront,
  UserCheck,
} from 'lucide-react';
import DashboardLayout from '../layouts/DashboardLayout';
import { useAuth } from '../context/AuthContext';
import { extractErrorMessage, trainAPI, waitingAPI } from '../services/api';
import { getBookingBounds, getOffsetDateISO } from '../utils/bookingDates';

export default function WaitingListPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const bounds = getBookingBounds();
  const tomorrowDate = getOffsetDateISO(1);

  const [trains, setTrains] = useState([]);
  const [selectedTrainId, setSelectedTrainId] = useState('');
  const [journeyDate, setJourneyDate] = useState('');
  const [travelClass, setTravelClass] = useState('all');
  const [boardingStation, setBoardingStation] = useState('');
  const [destinationStation, setDestinationStation] = useState('');

  const [data, setData] = useState({
    entries: [],
    rac_entries: [],
    queues_by_train: [],
    queue_partitions: [],
    rac_partitions: [],
    selected_summary: null,
    scope: isAdmin ? 'all' : 'queue_anonymized',
    updated_at: null,
    refresh_interval_seconds: 10,
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    trainAPI
      .list(tomorrowDate)
      .then((res) => {
        if (isMountedRef.current) setTrains(res.data?.trains || []);
      })
      .catch(() => {});
    return () => {
      isMountedRef.current = false;
    };
  }, [tomorrowDate]);

  const selectedTrain = useMemo(
    () => trains.find((t) => String(t.id) === String(selectedTrainId)) || null,
    [trains, selectedTrainId]
  );

  const routeStops = useMemo(() => selectedTrain?.stops || [], [selectedTrain]);

  const availableClasses = useMemo(() => {
    if (selectedTrain?.classes?.length) return selectedTrain.classes.map((c) => c.code);
    return ['SL', '3A', '2A', '1A'];
  }, [selectedTrain]);

  const handleTrainChange = (tid) => {
    setSelectedTrainId(tid);
    const tr = trains.find((t) => String(t.id) === String(tid));
    if (tr?.stops?.length >= 2) {
      setBoardingStation(tr.stops[0].station_name);
      setDestinationStation(tr.stops[tr.stops.length - 1].station_name);
      if (!journeyDate) setJourneyDate(tomorrowDate);
    } else if (tr) {
      setBoardingStation(tr.source);
      setDestinationStation(tr.destination);
      if (!journeyDate) setJourneyDate(tomorrowDate);
    } else {
      setBoardingStation('');
      setDestinationStation('');
    }
  };

  const handleBoardingChange = (val) => {
    setBoardingStation(val);
    if (!routeStops.length) return;
    const bIdx = routeStops.findIndex((s) => s.station_name === val);
    const dIdx = routeStops.findIndex((s) => s.station_name === destinationStation);
    if (bIdx >= 0 && dIdx <= bIdx && bIdx + 1 < routeStops.length) {
      setDestinationStation(routeStops[routeStops.length - 1].station_name);
    }
  };

  const fetchQueue = useCallback(
    async ({ silent = false } = {}) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const params = {};
        if (selectedTrainId) params.train_id = selectedTrainId;
        if (journeyDate) params.date = journeyDate;
        if (travelClass && travelClass !== 'all') params.class = travelClass;
        if (boardingStation) params.boarding = boardingStation;
        if (destinationStation) params.destination = destinationStation;
        const res = await waitingAPI.listAll(params);
        if (!isMountedRef.current) return;
        setData(
          res.data || {
            entries: [],
            rac_entries: [],
            queues_by_train: [],
            queue_partitions: [],
            rac_partitions: [],
          }
        );
        const serverUpdatedAt = res.data?.updated_at ? new Date(res.data.updated_at) : new Date();
        setLastUpdated(Number.isNaN(serverUpdatedAt.getTime()) ? new Date() : serverUpdatedAt);
        setError('');
      } catch (err) {
        if (!isMountedRef.current) return;
        setError(extractErrorMessage(err, 'Unable to load waiting list.'));
      } finally {
        if (isMountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [selectedTrainId, journeyDate, travelClass, boardingStation, destinationStation]
  );

  // Initial & filter-change load
  useEffect(() => {
    fetchQueue();
  }, [fetchQueue]);

  // Real-time auto-refresh every 10 seconds + instant refresh on booking/cancellation events
  useEffect(() => {
    const interval = setInterval(() => fetchQueue({ silent: true }), 10000);
    const onAvailChange = () => fetchQueue({ silent: true });
    window.addEventListener('railconnect:availability-changed', onAvailChange);
    return () => {
      clearInterval(interval);
      window.removeEventListener('railconnect:availability-changed', onAvailChange);
    };
  }, [fetchQueue]);

  const partitions = (data.queue_partitions || []).filter((q) => q.size > 0);
  const racPartitions = (data.rac_partitions || []).filter((q) => q.size > 0);
  const filteredEntries = data.entries || [];
  const filteredRacEntries = data.rac_entries || [];
  const selectedSummary = data.selected_summary || null;

  // Locate authenticated user's first active waiting or RAC entry for KPI highlight
  const myPrimaryWl = filteredEntries.find((e) => e.is_me) || null;
  const myPrimaryRac = filteredRacEntries.find((e) => e.is_me) || null;
  const myPrimary = myPrimaryRac || myPrimaryWl || null;

  const activeScheduleSource =
    selectedSummary ||
    (myPrimary
      ? {
          journey_date: myPrimary.journey_date,
          boarding_station: myPrimary.boarding_station,
          boarding_departure_time: myPrimary.boarding_departure_time,
          cutoff_passed: myPrimary.cutoff_passed,
          total_waiting: partitions.find(
            (p) =>
              p.train_id === myPrimary.train_id &&
              p.journey_date === myPrimary.journey_date &&
              p.travel_class === myPrimary.travel_class
          )?.total_waiting,
          rac_available:
            partitions.find(
              (p) =>
                p.train_id === myPrimary.train_id &&
                p.journey_date === myPrimary.journey_date &&
                p.travel_class === myPrimary.travel_class
            )?.rac_available ??
            racPartitions.find(
              (p) =>
                p.train_id === myPrimary.train_id &&
                p.journey_date === myPrimary.journey_date &&
                p.travel_class === myPrimary.travel_class
            )?.rac_available,
        }
      : partitions[0] || null);

  const selectedBoardingStop = routeStops.find((stop) => stop.station_name === boardingStation);
  const scheduledBoardingDate =
    activeScheduleSource?.journey_date ||
    journeyDate ||
    (selectedTrain ? tomorrowDate : '');
  const scheduledDepartureTime =
    activeScheduleSource?.boarding_departure_time ||
    (selectedBoardingStop?.departure_time && selectedBoardingStop.departure_time !== '--:--'
      ? selectedBoardingStop.departure_time
      : selectedBoardingStop?.arrival_time && selectedBoardingStop.arrival_time !== '--:--'
        ? selectedBoardingStop.arrival_time
        : selectedTrain?.departure_time) ||
    '';
  const isCutoffExpired = Boolean(activeScheduleSource?.cutoff_passed);

  const totalWaitingCount = selectedSummary
    ? selectedSummary.total_waiting
    : partitions.reduce((sum, p) => sum + Number(p.total_waiting ?? p.size ?? 0), 0);

  const racAvailabilityDisplay = selectedSummary
    ? `${selectedSummary.rac_available} / ${selectedSummary.rac_capacity}`
    : activeScheduleSource?.rac_available !== undefined
      ? String(activeScheduleSource.rac_available)
      : `${filteredRacEntries.length} in RAC`;

  const passengersAheadDisplay = myPrimaryRac
    ? `${myPrimaryRac.passengers_ahead} ahead (RAC)`
    : myPrimaryWl
      ? `${myPrimaryWl.passengers_ahead} WL${myPrimaryWl.rac_ahead > 0 ? ` + ${myPrimaryWl.rac_ahead} RAC` : ''}`
      : '—';
  const queuePositionDisplay = myPrimaryRac
    ? myPrimaryRac.rac_label || `RAC${myPrimaryRac.rac_position}`
    : myPrimaryWl
      ? myPrimaryWl.wl_label || `WL${myPrimaryWl.waiting_position}`
      : '—';

  const handleResetFilters = () => {
    setSelectedTrainId('');
    setJourneyDate('');
    setTravelClass('all');
    setBoardingStation('');
    setDestinationStation('');
  };

  return (
    <DashboardLayout
      title="Waiting List & RAC Tracker"
      subtitle={
        isAdmin
          ? 'Monitor live FIFO waiting and RAC queues across trains, dates, segments, and classes'
          : 'Live FIFO queue status with anonymized passenger labels, RAC availability, and scheduled boarding details'
      }
    >
      <div className="space-y-6">
        {error && (
          <div className="p-4 text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl">
            {error}
          </div>
        )}

        {/* Filter Bar: Train, Boarding Station, Destination Station, Date, Class */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-extrabold text-[#142B4A]">
                Select Queue to Track
              </h2>
              <p className="text-xs text-[#5B6B7F]">
                Filter by train, boarding and destination stations, journey date, and travel class
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs">
              <span className="inline-flex items-center gap-1.5 text-[#5B6B7F] tabular-nums">
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-[#F28C38]' : ''}`} />
                <span>
                  {lastUpdated
                    ? `Last updated ${lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
                    : 'Loading...'}
                </span>
                <span className="text-[11px] text-slate-400">· Auto 10s</span>
              </span>
              <button
                type="button"
                onClick={() => fetchQueue({ silent: true })}
                className="px-3 py-1.5 font-semibold text-[#142B4A] bg-[#F4F6F9] hover:bg-[#E7ECF3] border border-slate-200 rounded-lg transition-colors"
              >
                Refresh
              </button>
              {(selectedTrainId || journeyDate || travelClass !== 'all') && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="px-3 py-1.5 font-semibold text-[#5B6B7F] hover:text-[#142B4A]"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label htmlFor="wl-train" className="block text-[11px] font-semibold uppercase tracking-wide text-[#5B6B7F] mb-1">
                Train
              </label>
              <select
                id="wl-train"
                value={selectedTrainId}
                onChange={(e) => handleTrainChange(e.target.value)}
                className="w-full px-3 py-2 text-xs font-medium bg-[#F4F6F9] border border-slate-200 rounded-xl text-[#142B4A] focus:outline-none focus:ring-2 focus:ring-[#24476B]"
              >
                <option value="">All Active Queues</option>
                {trains.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.train_number} · {t.train_name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="wl-boarding" className="block text-[11px] font-semibold uppercase tracking-wide text-[#5B6B7F] mb-1">
                Boarding Station
              </label>
              <select
                id="wl-boarding"
                disabled={!routeStops.length}
                value={boardingStation}
                onChange={(e) => handleBoardingChange(e.target.value)}
                className="w-full px-3 py-2 text-xs font-medium bg-[#F4F6F9] border border-slate-200 rounded-xl text-[#142B4A] disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-[#24476B]"
              >
                {!routeStops.length ? (
                  <option value="">Select a train first</option>
                ) : (
                  routeStops.slice(0, -1).map((st) => (
                    <option key={st.station_id || st.station_name} value={st.station_name}>
                      {st.station_name} ({st.station_code})
                    </option>
                  ))
                )}
              </select>
            </div>

            <div>
              <label htmlFor="wl-destination" className="block text-[11px] font-semibold uppercase tracking-wide text-[#5B6B7F] mb-1">
                Destination Station
              </label>
              <select
                id="wl-destination"
                disabled={!routeStops.length}
                value={destinationStation}
                onChange={(e) => setDestinationStation(e.target.value)}
                className="w-full px-3 py-2 text-xs font-medium bg-[#F4F6F9] border border-slate-200 rounded-xl text-[#142B4A] disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-[#24476B]"
              >
                {!routeStops.length ? (
                  <option value="">Select a train first</option>
                ) : (
                  routeStops
                    .filter((_, idx) => {
                      const bIdx = routeStops.findIndex((s) => s.station_name === boardingStation);
                      return bIdx < 0 || idx > bIdx;
                    })
                    .map((st) => (
                      <option key={st.station_id || st.station_name} value={st.station_name}>
                        {st.station_name} ({st.station_code})
                      </option>
                    ))
                )}
              </select>
            </div>

            <div>
              <label htmlFor="wl-date" className="block text-[11px] font-semibold uppercase tracking-wide text-[#5B6B7F] mb-1">
                Journey Date
              </label>
              <input
                id="wl-date"
                type="date"
                min={bounds.minDate}
                max={bounds.maxDate}
                value={journeyDate}
                onChange={(e) => setJourneyDate(e.target.value)}
                className="w-full px-3 py-2 text-xs font-medium bg-[#F4F6F9] border border-slate-200 rounded-xl text-[#142B4A] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#24476B]"
              />
            </div>

            <div>
              <label htmlFor="wl-class" className="block text-[11px] font-semibold uppercase tracking-wide text-[#5B6B7F] mb-1">
                Travel Class
              </label>
              <select
                id="wl-class"
                value={travelClass}
                onChange={(e) => setTravelClass(e.target.value)}
                className="w-full px-3 py-2 text-xs font-medium bg-[#F4F6F9] border border-slate-200 rounded-xl text-[#142B4A] focus:outline-none focus:ring-2 focus:ring-[#24476B]"
              >
                <option value="all">All Classes</option>
                {availableClasses.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>

        {/* Live KPI Strip */}
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#5B6B7F]">
              Total Waiting
            </p>
            <p className="font-display text-2xl font-extrabold text-[#C2410C] tabular-nums mt-1">
              {totalWaitingCount}
            </p>
            <p className="text-[11px] text-[#5B6B7F] mt-0.5">
              {selectedSummary ? `${selectedSummary.train_number} · ${selectedSummary.travel_class}` : 'Across visible queues'}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#5B6B7F]">
              RAC Availability
            </p>
            <p className="font-display text-2xl font-extrabold text-[#142B4A] tabular-nums mt-1">
              {racAvailabilityDisplay}
            </p>
            <p className="text-[11px] text-[#5B6B7F] mt-0.5">
              {selectedSummary ? `Confirmed open: ${selectedSummary.confirmed_available}` : 'Seats promote WL → RAC → Confirmed'}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#5B6B7F]">
              Your Queue Position
            </p>
            <p className="font-display text-xl font-extrabold text-[#142B4A] tabular-nums mt-1">
              {queuePositionDisplay}
            </p>
            <p className="text-[11px] text-[#5B6B7F] mt-0.5 truncate">
              {myPrimary
                ? `PNR ${myPrimary.pnr} · ${passengersAheadDisplay} ahead`
                : 'No personal entry in selection'}
            </p>
          </div>

          <div
            className={`border rounded-2xl p-4 shadow-xs ${
              isCutoffExpired
                ? 'bg-red-50 border-red-200'
                : 'bg-[#142B4A] text-white border-[#142B4A]'
            }`}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide">
              <TrainFront className={`w-3.5 h-3.5 ${isCutoffExpired ? 'text-red-700' : 'text-[#F8B982]'}`} />
              <span className={isCutoffExpired ? 'text-red-800' : 'text-slate-300'}>
                Scheduled Boarding
              </span>
            </div>
            <p
              className={`font-display text-xl font-extrabold tabular-nums mt-1 ${
                isCutoffExpired ? 'text-red-800' : 'text-white'
              }`}
            >
              {scheduledBoardingDate || '—'}
            </p>
            <p className={`text-[11px] mt-0.5 truncate ${isCutoffExpired ? 'text-red-700' : 'text-slate-300'}`}>
              {activeScheduleSource?.boarding_station
                ? `${activeScheduleSource.boarding_station} · ${scheduledDepartureTime || '—'}`
                : scheduledDepartureTime
                  ? `Departs ${scheduledDepartureTime}`
                  : 'Select a queue to track'}
            </p>
          </div>
        </section>

        {/* Cutoff Notice when past departure */}
        {isCutoffExpired && activeScheduleSource && (
          <div className="p-4 bg-red-50 border border-red-200 rounded-2xl flex items-start gap-3 text-sm text-red-900">
            <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">Unconfirmed — Departure Cutoff Passed</p>
              <p className="text-xs text-red-800 mt-0.5">
                No eligible seat became available before the boarding station departure time. Tickets are never auto-confirmed after the departure cutoff passes.
              </p>
            </div>
          </div>
        )}

        {/* Info Banner */}
        <div className="bg-[#142B4A] text-white rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Bell className="w-5 h-5 text-[#F8B982] shrink-0 mt-0.5" />
            <div>
              <p className="font-display text-sm font-bold">Automatic Promotion Order</p>
              <p className="text-xs text-slate-300 mt-0.5">
                When a confirmed seat is cancelled, promotions follow <strong>Waiting List &rarr; RAC &rarr; Confirmed</strong> using segment-checked FIFO queues. Other passengers are anonymized for privacy.
              </p>
            </div>
          </div>
          <Link
            to="/priority-requests"
            className="rc-btn-sheen px-4 py-2 text-xs font-semibold text-white bg-[#F28C38] hover:bg-[#DF7B27] rounded-xl whitespace-nowrap self-start sm:self-auto"
          >
            Priority Requests
          </Link>
        </div>

        {/* Visual FIFO Waiting Queues */}
        <section className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-orange-50 text-[#C2410C] flex items-center justify-center">
                <TrainFront className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display text-base font-extrabold text-[#142B4A]">
                  FIFO Waiting List Queues ({partitions.length})
                </h2>
                <p className="text-xs text-[#5B6B7F]">
                  {isAdmin
                    ? 'Administrator view — full passenger and PNR records'
                    : 'Ordered in FIFO sequence — your entries are highlighted as “You”'}
                </p>
              </div>
            </div>
          </div>

          {loading ? (
            <div className="rc-skeleton h-28 rounded-xl" />
          ) : partitions.length === 0 ? (
            <div className="p-8 bg-[#F4F6F9] border border-dashed border-slate-200 rounded-xl text-center space-y-3">
              <p className="text-sm font-medium text-[#1A2433]">
                {selectedTrain
                  ? `No waiting-list passengers for Train ${selectedTrain.train_number}${travelClass !== 'all' ? ` (${travelClass})` : ''}${journeyDate ? ` on ${journeyDate}` : ''}.`
                  : 'No active waiting-list queues match the selected filters.'}
              </p>
              <Link
                to="/search-trains"
                className="rc-btn-sheen inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-xl transition-colors"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Search Trains</span>
              </Link>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {partitions.map((part) => {
                const members = part.items || [];
                return (
                  <div
                    key={part.key}
                    className="bg-[#F4F6F9] border border-slate-200 rounded-2xl p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <p className="font-mono text-xs font-bold text-[#24476B]">
                          Train #{part.train_number} · {part.journey_date} · Class {part.travel_class}
                        </p>
                        <p className="font-display text-base font-extrabold text-[#142B4A] mt-0.5">
                          {part.train_name}
                        </p>
                        <p className="text-xs text-[#5B6B7F] mt-0.5">
                          {part.boarding_station} &rarr; {part.destination_station} · Departs {part.boarding_departure_time}
                        </p>
                      </div>
                      <div className="flex items-center gap-5 text-right">
                        <div>
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#5B6B7F]">
                            RAC Open
                          </p>
                          <p className="font-display text-lg font-extrabold text-[#142B4A] tabular-nums">
                            {part.rac_available}/{part.rac_capacity}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-[#5B6B7F]">
                            Waiting
                          </p>
                          <p className="font-display text-2xl font-extrabold text-[#C2410C] tabular-nums">
                            {part.total_waiting ?? part.size}
                          </p>
                        </div>
                      </div>
                    </div>

                    {part.cutoff_passed && (
                      <p className="text-xs font-semibold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-1.5 inline-flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>Unconfirmed — Departure cutoff passed</span>
                      </p>
                    )}

                    {/* Horizontal FIFO Queue Chain */}
                    <div className="flex items-center gap-2 overflow-x-auto pb-1">
                      <span className="font-mono text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded bg-emerald-100 text-emerald-800 shrink-0">
                        FRONT
                      </span>
                      {members.map((m, i) => {
                        const isMe = Boolean(m.is_me);
                        return (
                          <div key={`${part.key}-${i}-${m.waiting_position}`} className="flex items-center gap-2 shrink-0">
                            <div
                              className={`px-3.5 py-2.5 rounded-xl border text-xs transition-all ${
                                isMe
                                  ? 'bg-[#142B4A] text-white border-[#F28C38] ring-2 ring-[#F28C38]/50 shadow-sm'
                                  : 'bg-white text-[#1A2433] border-slate-200'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <p className={`font-mono font-bold ${isMe ? 'text-[#F8B982]' : 'text-[#C2410C]'}`}>
                                  {m.wl_label || `WL${m.waiting_position}`}
                                </p>
                                {isMe && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold rounded bg-[#F28C38] text-white">
                                    <UserCheck className="w-2.5 h-2.5" />
                                    You
                                  </span>
                                )}
                              </div>
                              <p className="font-semibold truncate max-w-35 mt-0.5">
                                {isAdmin
                                  ? m.passenger_name
                                  : isMe
                                    ? `You · ${m.passenger_name}`
                                    : m.anonymous_label || `Passenger ${i + 1}`}
                              </p>
                              <p className={`font-mono text-[10px] mt-0.5 ${isMe ? 'text-slate-300' : 'text-[#5B6B7F]'}`}>
                                {isAdmin || isMe
                                  ? m.pnr
                                  : `${m.passengers_ahead} ahead`}
                              </p>
                            </div>
                            {i < members.length - 1 && (
                              <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            )}
                          </div>
                        );
                      })}
                      <span className="font-mono text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded bg-orange-100 text-[#C2410C] shrink-0">
                        REAR
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* RAC Queue Section */}
        <section className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
          <div>
            <h2 className="font-display text-base font-extrabold text-[#142B4A]">
              RAC Queue — Reservation Against Cancellation ({filteredRacEntries.length})
            </h2>
            <p className="text-xs text-[#5B6B7F]">
              Promotion chain: <strong>Waiting List &rarr; RAC &rarr; Confirmed</strong> (FIFO order, segment verified)
            </p>
          </div>

          {filteredRacEntries.length === 0 ? (
            <div className="p-5 bg-[#F4F6F9] border border-dashed border-slate-200 rounded-xl text-center text-xs text-[#5B6B7F]">
              No passengers are currently queued in RAC for the selected filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-[#5B6B7F]">
                    <th className="py-2.5 pr-4">RAC Position</th>
                    <th className="py-2.5 pr-4">Passenger</th>
                    <th className="py-2.5 pr-4">PNR</th>
                    <th className="py-2.5 pr-4">Train</th>
                    <th className="py-2.5 pr-4">Class</th>
                    <th className="py-2.5 pr-4">Journey Date</th>
                    <th className="py-2.5 pr-4">Ahead</th>
                    <th className="py-2.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredRacEntries.map((entry, idx) => {
                    const isMe = Boolean(entry.is_me);
                    return (
                      <tr
                        key={`${entry.train_id}-${entry.journey_date}-${entry.travel_class}-rac-${idx}`}
                        className={isMe ? 'bg-orange-50/70' : 'hover:bg-[#F8FAFC]'}
                      >
                        <td className="py-3 pr-4 font-mono font-bold text-sky-700 tabular-nums">
                          {entry.rac_label || `RAC${entry.rac_position}`}
                        </td>
                        <td className="py-3 pr-4 font-semibold text-[#1A2433]">
                          <div className="flex items-center gap-2">
                            <span>{isAdmin ? entry.passenger_name : isMe ? entry.passenger_name : entry.anonymous_label}</span>
                            {isMe && (
                              <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-[#F28C38] text-white">
                                You
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs font-bold text-[#24476B]">
                          {isAdmin || isMe ? entry.pnr : '—'}
                        </td>
                        <td className="py-3 pr-4 text-[#5B6B7F]">{entry.train_number} · {entry.train_name}</td>
                        <td className="py-3 pr-4 font-mono text-xs font-bold text-[#142B4A]">{entry.travel_class || '3A'}</td>
                        <td className="py-3 pr-4 tabular-nums text-[#5B6B7F]">{entry.journey_date}</td>
                        <td className="py-3 pr-4 text-xs tabular-nums text-[#5B6B7F]">{entry.passengers_ahead}</td>
                        <td className={`py-3 text-right font-bold text-xs ${entry.cutoff_passed ? 'text-red-700' : 'text-sky-700'}`}>
                          {entry.cutoff_passed ? 'Unconfirmed' : 'RAC'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Detailed Registry Table */}
        <section className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
          <h2 className="font-display text-base font-extrabold text-[#142B4A] mb-1">
            Waiting List Order
          </h2>
          <p className="text-xs text-[#5B6B7F] mb-5">
            Ordered strictly by FIFO position. Personal details of other passengers are never exposed.
          </p>

          {loading ? (
            <div className="rc-skeleton h-28 rounded-xl" />
          ) : filteredEntries.length === 0 ? (
            <div className="text-center py-8 text-sm text-[#5B6B7F] space-y-3">
              <Clock className="w-8 h-8 text-slate-300 mx-auto" />
              <p>No waiting-list entries match the selected filters.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-[#5B6B7F]">
                    <th className="py-2.5 pr-4">Position</th>
                    <th className="py-2.5 pr-4">Passenger</th>
                    <th className="py-2.5 pr-4">PNR</th>
                    <th className="py-2.5 pr-4">Train</th>
                    <th className="py-2.5 pr-4">Class</th>
                    <th className="py-2.5 pr-4">Date</th>
                    <th className="py-2.5 pr-4">Ahead</th>
                    <th className="py-2.5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredEntries.map((entry, idx) => {
                    const isMe = Boolean(entry.is_me);
                    const progressPct = Math.max(15, 100 - ((entry.waiting_position || 1) - 1) * 20);
                    return (
                      <tr
                        key={`${entry.train_id}-${entry.journey_date}-${entry.travel_class}-wl-${idx}`}
                        className={isMe ? 'bg-orange-50/70' : 'hover:bg-[#F8FAFC]'}
                      >
                        <td className="py-3 pr-4">
                          <span className="font-mono font-bold text-[#C2410C] tabular-nums">
                            {entry.wl_label || `WL${entry.waiting_position}`}
                          </span>
                          <div className="w-16 h-1.5 bg-slate-200 rounded-full mt-1 overflow-hidden">
                            <div
                              className="h-full bg-[#F28C38] rounded-full"
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                        </td>
                        <td className="py-3 pr-4 font-semibold text-[#1A2433]">
                          <div className="flex items-center gap-2">
                            <span>{isAdmin ? entry.passenger_name : isMe ? entry.passenger_name : entry.anonymous_label}</span>
                            {isMe && (
                              <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-[#F28C38] text-white">
                                You
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs font-bold text-[#24476B]">
                          {isAdmin || isMe ? entry.pnr : '—'}
                        </td>
                        <td className="py-3 pr-4 text-[#5B6B7F]">{entry.train_number} · {entry.train_name}</td>
                        <td className="py-3 pr-4 font-mono text-xs font-bold text-[#142B4A]">{entry.travel_class || '3A'}</td>
                        <td className="py-3 pr-4 tabular-nums text-[#5B6B7F]">{entry.journey_date}</td>
                        <td className="py-3 pr-4 text-xs tabular-nums text-[#5B6B7F]">
                          {entry.passengers_ahead} WL{entry.rac_ahead > 0 ? ` + ${entry.rac_ahead} RAC` : ''}
                        </td>
                        <td className={`py-3 text-right font-bold text-xs ${entry.cutoff_passed ? 'text-red-700' : 'text-[#C2410C]'}`}>
                          {entry.cutoff_passed ? 'Unconfirmed' : entry.status}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </DashboardLayout>
  );
}
