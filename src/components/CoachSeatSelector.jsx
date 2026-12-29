import { useMemo } from 'react';
import { Sparkles, Info } from 'lucide-react';

const BERTH_CYCLE = {
  SL: ['Lower', 'Middle', 'Upper', 'Lower', 'Middle', 'Upper', 'Side Lower', 'Side Upper'],
  '3A': ['Lower', 'Middle', 'Upper', 'Lower', 'Middle', 'Upper', 'Side Lower', 'Side Upper'],
  '2A': ['Lower', 'Upper', 'Lower', 'Upper', 'Side Lower', 'Side Upper'],
  '1A': ['Lower', 'Upper'],
};

const COACH_PREFIX = {
  SL: 'S1',
  '3A': 'B1',
  '2A': 'A1',
  '1A': 'H1',
};

function findAdjacentSuggestion(seats, count) {
  const open = seats.filter((s) => !s.occupied);
  if (open.length === 0) return [];
  if (count <= 1) return [open[0].id];

  for (let i = 0; i <= seats.length - count; i++) {
    const slice = seats.slice(i, i + count);
    if (slice.every((s) => !s.occupied)) {
      return slice.map((s) => s.id);
    }
  }
  return open.slice(0, count).map((s) => s.id);
}

export default function CoachSeatSelector({
  travelClass = '3A',
  totalCapacity = 4,
  availableCount = 0,
  seatData = null, // Live payload from GET /api/trains/:id/seats
  passengerCount = 1,
  selectedSeats = [],
  loadingSeats = false,
  onChangeSelectedSeats,
  onSyncBerthPreferences,
}) {
  const coachLabel = seatData?.coach_prefix || COACH_PREFIX[travelClass] || 'B1';

  const seats = useMemo(() => {
    if (Array.isArray(seatData?.seats) && seatData.seats.length > 0) {
      return seatData.seats.map((s) => ({
        id: s.seat_label || `${coachLabel}-${String(s.seat_number).padStart(2, '0')}`,
        number: Number(s.seat_number),
        label: s.seat_label || `${coachLabel}-${String(s.seat_number).padStart(2, '0')}`,
        berth: s.berth_type || 'Lower',
        occupied: !s.available,
        segmentAllocations: Array.isArray(s.segment_allocations) ? s.segment_allocations : [],
      }));
    }
    // No random/fabricated fallback: render placeholder seats clearly marked loading/empty
    const safeTotal = Math.max(0, Number(totalCapacity) || 0);
    const cycle = BERTH_CYCLE[travelClass] || BERTH_CYCLE['3A'];
    const arr = [];
    for (let i = 1; i <= safeTotal; i++) {
      arr.push({
        id: `${coachLabel}-${String(i).padStart(2, '0')}`,
        number: i,
        label: `${coachLabel}-${String(i).padStart(2, '0')}`,
        berth: cycle[(i - 1) % cycle.length],
        occupied: false,
        segmentAllocations: [],
        pending: true,
      });
    }
    return arr;
  }, [seatData, coachLabel, totalCapacity, travelClass]);

  const openSeatsCount = seatData
    ? Number(seatData.available_seats ?? seats.filter((s) => !s.occupied).length)
    : Number(availableCount) || 0;
  const racAvailable = Number(seatData?.rac_available ?? 0);
  const racCapacity = Number(seatData?.rac_capacity ?? 0);
  const waitingCount = Number(seatData?.waiting_count ?? 0);
  const maxSelectable = Math.min(passengerCount, openSeatsCount);

  const emitSelection = (nextIds) => {
    onChangeSelectedSeats?.(nextIds);
    if (onSyncBerthPreferences) {
      const details = nextIds.map((id) => {
        const found = seats.find((s) => s.id === id);
        return found ? { berth: found.berth, seatNumber: found.number, label: found.label } : null;
      });
      onSyncBerthPreferences(
        details.map((d) => d?.berth || 'No Preference'),
        details.map((d) => d?.seatNumber || 0)
      );
    }
  };

  const toggleSeat = (seat) => {
    if (seat.occupied || seat.pending) return;
    let next;
    if (selectedSeats.includes(seat.id)) {
      next = selectedSeats.filter((id) => id !== seat.id);
    } else if (selectedSeats.length < maxSelectable) {
      next = [...selectedSeats, seat.id];
    } else if (maxSelectable > 0) {
      next = [...selectedSeats.slice(1), seat.id];
    } else {
      return;
    }
    emitSelection(next);
  };

  const handleAutoSuggest = () => {
    const suggested = findAdjacentSuggestion(seats, maxSelectable);
    emitSelection(suggested);
  };

  return (
    <div className="space-y-5">
      {/* Header & Legend */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="font-display text-base font-bold text-[#142B4A]">
            Coach {coachLabel} Live Seat Map · {travelClass}
          </h3>
          <p className="text-xs text-[#5B6B7F] mt-0.5 tabular-nums">
            {loadingSeats
              ? 'Loading live availability from backend...'
              : `${openSeatsCount} of ${seats.length} seats available`}
            {seatData?.boarding_station && seatData?.destination_station
              ? ` for ${seatData.boarding_station} → ${seatData.destination_station}`
              : ''}
            {!loadingSeats && racCapacity > 0 ? ` · RAC open: ${racAvailable}/${racCapacity}` : ''}
            {!loadingSeats && waitingCount > 0 ? ` · WL queue: ${waitingCount}` : ''}
          </p>
        </div>

        {openSeatsCount > 0 && !loadingSeats && (
          <button
            type="button"
            onClick={handleAutoSuggest}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#142B4A] bg-[#F4F6F9] hover:bg-[#E7ECF3] border border-slate-200 rounded-lg transition-colors whitespace-nowrap"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#F28C38]" />
            Auto-Pick Adjacent
          </button>
        )}
      </div>

      {/* Color Legend */}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#1A2433] font-medium pb-3 border-b border-slate-100">
        <span className="inline-flex items-center gap-2">
          <span className="w-4 h-4 rounded-md border-2 border-slate-400 bg-white inline-block" />
          Available ({openSeatsCount})
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="w-4 h-4 rounded-md bg-[#142B4A] border-2 border-[#F28C38] inline-block" />
          Selected ({selectedSeats.length})
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="w-4 h-4 rounded-md bg-sky-100 border-2 border-sky-500 inline-block" />
          Reusable Segment
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="w-4 h-4 rounded-md bg-slate-300 border-2 border-slate-400 inline-block" />
          Reserved ({Math.max(0, seats.length - openSeatsCount)})
        </span>
      </div>

      {/* Coach Grid Visualization */}
      <div className="bg-[#EBF0F6] border-2 border-[#142B4A]/20 rounded-2xl p-5">
        <div className="flex items-center justify-between text-[11px] font-mono font-bold text-[#142B4A] uppercase tracking-wider mb-3 pb-2 border-b border-dashed border-slate-300 px-1">
          <span>Engine End</span>
          <span>Coach {coachLabel} ({travelClass})</span>
          <span>Tail End</span>
        </div>
        <div className="hidden sm:grid sm:grid-cols-4 gap-3 text-[10px] font-mono font-semibold uppercase tracking-wide text-[#5B6B7F] mb-2 px-1">
          <span className="col-span-2 text-center bg-white/70 rounded py-0.5 border border-slate-200">Main Cabin</span>
          <span className="col-span-2 text-center bg-white/70 rounded py-0.5 border border-slate-200">Aisle / Side Berths</span>
        </div>

        <div className={`grid grid-cols-2 sm:grid-cols-4 gap-3 ${loadingSeats ? 'opacity-60 pointer-events-none' : ''}`}>
          {seats.map((seat) => {
            const isSelected = selectedSeats.includes(seat.id);
            const hasPartialReuse = !seat.occupied && seat.segmentAllocations.length > 0;
            const seatClass = seat.occupied
              ? 'bg-slate-300/90 border-2 border-slate-400 text-slate-700 cursor-not-allowed'
              : isSelected
                ? 'bg-[#142B4A] border-2 border-[#F28C38] text-white shadow-md ring-2 ring-[#F28C38]/40'
                : hasPartialReuse
                  ? 'bg-sky-50 border-2 border-sky-500 text-[#142B4A] hover:bg-sky-100 cursor-pointer'
                  : 'bg-white border-2 border-slate-300 text-[#142B4A] hover:border-[#142B4A] hover:bg-blue-50 cursor-pointer';

            const tooltip = seat.occupied && seat.segmentAllocations.length > 0
              ? `Reserved on: ${seat.segmentAllocations.map((a) => `${a.boarding_station}→${a.destination_station}`).join(', ')}`
              : hasPartialReuse
                ? `Available for your segment! Occupied only on: ${seat.segmentAllocations.map((a) => `${a.boarding_station}→${a.destination_station}`).join(', ')}`
                : `${seat.label} · ${seat.berth}`;

            return (
              <button
                key={seat.id}
                type="button"
                disabled={seat.occupied || seat.pending}
                onClick={() => toggleSeat(seat)}
                title={tooltip}
                aria-pressed={isSelected}
                aria-label={`${seat.label} ${seat.berth} ${seat.occupied ? 'reserved' : isSelected ? 'selected' : 'available'}`}
                className={`relative flex flex-col items-start justify-between p-3.5 rounded-xl border transition-all text-left min-h-[78px] ${seatClass}`}
              >
                <div className="w-full flex items-center justify-between gap-2">
                  <span className="font-mono text-sm font-bold tabular-nums">{seat.label}</span>
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      seat.occupied
                        ? 'bg-slate-400/60'
                        : isSelected
                          ? 'bg-[#F28C38]'
                          : hasPartialReuse
                            ? 'bg-sky-500'
                            : 'bg-emerald-500'
                    }`}
                  />
                </div>
                <div className="w-full flex items-center justify-between mt-2">
                  <span className={`text-[11px] font-medium ${seat.occupied ? 'text-slate-600' : isSelected ? 'text-slate-100' : 'text-[#5B6B7F]'}`}>
                    {seat.berth}
                  </span>
                  <span className={`text-[10px] font-bold uppercase tracking-wide ${seat.occupied ? 'text-slate-600' : isSelected ? 'text-[#F8B982]' : hasPartialReuse ? 'text-sky-800' : 'text-emerald-700'}`}>
                    {seat.occupied ? 'Full' : isSelected ? 'Picked' : hasPartialReuse ? 'Reusable' : 'Open'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>

        {openSeatsCount === 0 && !loadingSeats && (
          <div className="mt-4 p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
            {racAvailable > 0
              ? `Confirmed seats are full for this segment. New bookings will enter the RAC FIFO Queue (${racAvailable} RAC slot(s) open) and promote automatically when a confirmed ticket cancels.`
              : `Confirmed seats and RAC slots are full for this segment. New bookings will enter the FIFO Waiting List (WL${waitingCount + 1}) and follow Waiting → RAC → Confirmed promotion on cancellations.`}
          </div>
        )}
      </div>

      {/* Transparent allocation note */}
      <div className="flex items-start gap-2.5 p-3.5 rounded-xl bg-[#FFFFFF] border border-slate-200 text-xs text-[#5B6B7F] leading-relaxed">
        <Info className="w-4 h-4 text-[#24476B] shrink-0 mt-0.5" />
        <p>
          Seat availability is loaded live for your selected train, date, class, and journey segment. Selected seats are verified atomically to prevent duplicate or overlapping allocations.
        </p>
      </div>
    </div>
  );
}
