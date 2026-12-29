import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  GitFork,
  Loader2,
  Route,
  Sparkles,
  TrainFront,
} from 'lucide-react';
import { extractErrorMessage, railRescueAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';

function formatDuration(mins) {
  const m = Math.max(0, Number(mins) || 0);
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h > 0 ? `${h}h ${r}m` : `${r}m`;
}

export default function RailRescuePanel({
  source,
  destination,
  journeyDate,
  travelClass = '3A',
  passengers = 1,
  autoRun = false,
}) {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const [mode, setMode] = useState('balanced');
  const [minTransfer, setMinTransfer] = useState('30');
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  // Inline atomic multi-leg reservation modal/panel
  const [selectedJourney, setSelectedJourney] = useState(null);
  const [paxName, setPaxName] = useState(user?.name || '');
  const [paxAge, setPaxAge] = useState('25');
  const [paxGender, setPaxGender] = useState('Male');
  const [booking, setBooking] = useState(false);
  const [bookResult, setBookResult] = useState(null);
  const [bookError, setBookError] = useState('');

  const runRescue = useCallback(async () => {
    if (!source?.trim() || !destination?.trim()) return;
    setLoading(true);
    setError('');
    setBookResult(null);
    setBookError('');
    try {
      const res = await railRescueAPI.search({
        source: source.trim(),
        destination: destination.trim(),
        date: journeyDate,
        class: travelClass === 'all' ? '3A' : travelClass,
        passengers,
        min_transfer: minTransfer,
        mode,
      });
      setData(res.data || null);
    } catch (err) {
      setError(extractErrorMessage(err, 'Unable to compute alternative journeys.'));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [source, destination, journeyDate, travelClass, passengers, minTransfer, mode]);

  useEffect(() => {
    if (autoRun && source?.trim() && destination?.trim()) {
      runRescue();
    }
  }, [autoRun, source, destination, runRescue]);

  const handleReserve = async (e) => {
    e.preventDefault();
    if (!selectedJourney) return;
    setBooking(true);
    setBookError('');
    try {
      const res = await railRescueAPI.book({
        legs: selectedJourney.legs.map((lg) => ({
          train_id: lg.train_id,
          journey_date: lg.journey_date || journeyDate,
          travel_class: lg.travel_class,
          boarding_station: lg.from_station,
          destination_station: lg.to_station,
        })),
        passengers: [
          {
            name: paxName.trim(),
            age: Number(paxAge),
            gender: paxGender,
            berth_preference: 'No Preference',
          },
        ],
      });
      setBookResult(res.data);
      setSelectedJourney(null);
      await runRescue();
    } catch (err) {
      setBookError(extractErrorMessage(err, 'Could not reserve RailRescue journey.'));
    } finally {
      setBooking(false);
    }
  };

  if (!source?.trim() || !destination?.trim()) return null;

  const alternatives = data?.alternatives || [];

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-orange-50 text-[#C2410C] flex items-center justify-center shrink-0">
            <GitFork className="w-5 h-5" />
          </div>
          <div>
            <h2 className="font-display text-lg font-extrabold text-[#142B4A]">
              RailRescue — Intelligent Alternative Journey Generator
            </h2>
            <p className="text-xs text-[#5B6B7F] mt-0.5">
              Automatically finds ranked connecting journeys when direct trains are full or unavailable.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="RailRescue ranking mode"
            value={mode}
            onChange={(e) => setMode(e.target.value)}
            className="px-3 py-2 text-xs font-semibold bg-[#F4F6F9] border border-slate-200 rounded-xl text-[#142B4A]"
          >
            <option value="balanced">Rank: Best Overall</option>
            <option value="fastest">Rank: Fastest Time</option>
            <option value="cheapest">Rank: Lowest Fare</option>
            <option value="min_transfers">Rank: Fewest Transfers</option>
          </select>
          <select
            aria-label="Minimum transfer time"
            value={minTransfer}
            onChange={(e) => setMinTransfer(e.target.value)}
            className="px-3 py-2 text-xs font-semibold bg-[#F4F6F9] border border-slate-200 rounded-xl text-[#142B4A]"
          >
            <option value="30">Min transfer: 30m</option>
            <option value="60">Min transfer: 60m</option>
            <option value="90">Min transfer: 90m</option>
            <option value="120">Min transfer: 120m</option>
          </select>
          <button
            type="button"
            disabled={loading}
            onClick={runRescue}
            className="rc-btn-sheen inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] disabled:opacity-60 rounded-xl whitespace-nowrap"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 text-[#F8B982]" />}
            <span>{loading ? 'Searching Graph...' : 'Run RailRescue'}</span>
          </button>
        </div>
      </div>

      {/* Live algorithm telemetry */}
      {data && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-[#F4F6F9] border border-slate-200 text-[11px] font-mono text-[#5B6B7F]">
          <span>
            Graph: <strong className="text-[#142B4A]">{data.vertices_count}</strong> stations,{' '}
            <strong className="text-[#142B4A]">{data.edges_count}</strong> segment edges
          </span>
          <span>
            Dijkstra: <strong className="text-[#142B4A]">{data.min_heap_pops}</strong> heap pops ·{' '}
            <strong className="text-[#142B4A]">{data.relaxations}</strong> relaxations ·{' '}
            <strong className="text-[#C2410C]">{Number(data.algorithm_time_us || 0).toFixed(1)} µs</strong>
          </span>
          <span className="text-[#24476B] font-semibold">O((V + E) log V)</span>
        </div>
      )}

      {error && (
        <div className="p-3.5 text-xs text-red-800 bg-red-50 border border-red-200 rounded-xl">
          {error}
        </div>
      )}

      {bookResult && (
        <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 space-y-1.5">
          <div className="flex items-center gap-2 font-bold text-sm text-emerald-800">
            <CheckCircle2 className="w-4 h-4" />
            <span>{bookResult.message}</span>
          </div>
          <p>
            Bundle: <strong className="font-mono">{bookResult.rescue_bundle_id}</strong> · Total Fare:{' '}
            <strong>&#8377;{bookResult.total_fare}</strong> · Legs:{' '}
            {(bookResult.legs || []).map((l) => l.group_pnr).join(', ')}
          </p>
        </div>
      )}

      {!loading && data && alternatives.length === 0 && (
        <div className="p-6 bg-[#F4F6F9] border border-dashed border-slate-200 rounded-xl text-center space-y-1.5">
          <AlertTriangle className="w-7 h-7 text-amber-500 mx-auto" />
          <p className="text-sm font-bold text-[#142B4A]">No Feasible Alternative Journeys Found</p>
          <p className="text-xs text-[#5B6B7F] max-w-lg mx-auto">
            {data.message} Try a different journey date, travel class, or shorter minimum transfer buffer.
          </p>
        </div>
      )}

      {alternatives.length > 0 && (
        <div className="grid grid-cols-1 gap-4">
          {alternatives.map((alt, idx) => (
            <div
              key={alt.signature || idx}
              className="border border-slate-200 hover:border-[#24476B]/50 rounded-2xl p-5 bg-[#FAFBFD] space-y-4 transition-colors"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${idx === 0 ? 'bg-[#142B4A] text-white' : 'bg-[#EBF2F8] text-[#142B4A]'}`}>
                      {alt.tag || `Option ${idx + 1}`}
                    </span>
                    <span className="text-xs font-semibold text-[#5B6B7F]">
                      {alt.transfers === 0 ? 'Direct Train' : `${alt.transfers} Transfer${alt.transfers > 1 ? 's' : ''}`}
                    </span>
                    <span className="text-xs font-semibold text-emerald-700">
                      Min {alt.min_available_seats} seat(s) open
                    </span>
                  </div>
                  <p className="text-xs text-[#5B6B7F] flex items-center gap-1.5 tabular-nums">
                    <Route className="w-3.5 h-3.5 text-[#F28C38]" />
                    <span>{alt.stations?.join(' → ')}</span>
                  </p>
                </div>

                <div className="flex items-center gap-4">
                  <div className="text-right">
                    <p className="text-xs text-[#5B6B7F] tabular-nums">
                      Total {formatDuration(alt.total_duration_minutes)}
                      {alt.total_wait_minutes > 0 ? ` (incl. ${formatDuration(alt.total_wait_minutes)} wait)` : ''}
                    </p>
                    <p className="font-display text-xl font-extrabold text-[#142B4A] tabular-nums">
                      &#8377;{alt.total_fare}
                    </p>
                  </div>
                  {!isAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedJourney(alt);
                        setBookError('');
                      }}
                      className="rc-btn-sheen px-4 py-2.5 text-xs font-semibold text-white bg-[#F28C38] hover:bg-[#DF7B27] rounded-xl whitespace-nowrap"
                    >
                      Reserve Route
                    </button>
                  )}
                </div>
              </div>

              {/* Interactive Route Timeline */}
              <div className="flex flex-col md:flex-row md:items-stretch gap-3 overflow-x-auto pb-1">
                {alt.legs.map((lg, lIdx) => (
                  <div key={`${lg.train_id}-${lIdx}`} className="flex items-center gap-2 shrink-0">
                    {lIdx > 0 && lg.transfer_wait_minutes != null && (
                      <div className="px-2.5 py-2 rounded-xl bg-amber-50 border border-amber-200 text-center text-[10px] font-semibold text-amber-900 shrink-0">
                        <Clock className="w-3 h-3 mx-auto mb-0.5 text-amber-600" />
                        Transfer<br />{formatDuration(lg.transfer_wait_minutes)}
                      </div>
                    )}
                    <div className="p-3.5 rounded-xl bg-white border border-slate-200 min-w-[230px] text-xs space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 font-mono font-bold text-[#24476B]">
                          <TrainFront className="w-3.5 h-3.5 text-[#F28C38]" />#{lg.train_number}
                        </span>
                        <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#F4F6F9] text-[#142B4A]">
                          {lg.travel_class}
                        </span>
                      </div>
                      <p className="font-semibold text-[#142B4A] truncate">{lg.train_name}</p>
                      <div className="flex items-center justify-between text-[11px] text-[#5B6B7F] tabular-nums">
                        <span>{lg.from_code} {lg.departure_time}</span>
                        <ArrowRight className="w-3 h-3 text-slate-400" />
                        <span>{lg.to_code} {lg.arrival_time}</span>
                      </div>
                      <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-[11px]">
                        <span className="text-emerald-700 font-semibold tabular-nums">{lg.available_seats} seats open</span>
                        <span className="font-bold text-[#142B4A] tabular-nums">&#8377;{lg.fare} · {formatDuration(lg.duration_minutes)}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Atomic Reservation Drawer */}
      {selectedJourney && (
        <form onSubmit={handleReserve} className="p-5 rounded-2xl bg-[#142B4A] text-white space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs text-[#F8B982] font-semibold">Confirm RailRescue Multi-Leg Reservation</p>
              <p className="text-sm font-bold mt-0.5">
                {selectedJourney.stations?.join(' → ')} · Total &#8377;{selectedJourney.total_fare}
              </p>
              <p className="text-[11px] text-slate-300 mt-0.5">
                Availability for every leg is rechecked atomically before confirmation (simulated academic checkout — no real charge).
              </p>
            </div>
            <button type="button" onClick={() => setSelectedJourney(null)} className="text-xs text-slate-300 hover:text-white underline">
              Cancel
            </button>
          </div>

          {bookError && (
            <div className="p-3 rounded-xl bg-red-500/20 border border-red-300/40 text-xs text-red-100">
              {bookError}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input required value={paxName} onChange={(e) => setPaxName(e.target.value)} placeholder="Passenger Full Name" className="sm:col-span-2 px-3 py-2.5 text-xs rounded-xl bg-white text-[#1A2433]" />
            <input required type="number" min={1} max={120} value={paxAge} onChange={(e) => setPaxAge(e.target.value)} placeholder="Age" className="px-3 py-2.5 text-xs rounded-xl bg-white text-[#1A2433]" />
            <select value={paxGender} onChange={(e) => setPaxGender(e.target.value)} className="px-3 py-2.5 text-xs rounded-xl bg-white text-[#1A2433]">
              <option value="Male">Male</option>
              <option value="Female">Female</option>
              <option value="Other">Other</option>
            </select>
          </div>

          <div className="flex justify-end">
            <button type="submit" disabled={booking} className="px-6 py-2.5 text-xs font-bold text-white bg-[#F28C38] hover:bg-[#DF7B27] disabled:opacity-60 rounded-xl">
              {booking ? 'Verifying & Booking Legs...' : `Recheck & Reserve All ${selectedJourney.legs.length} Leg(s)`}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
