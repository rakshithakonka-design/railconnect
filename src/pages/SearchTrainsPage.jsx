import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeftRight,
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  Filter,
  MapPin,
  Search,
  TrainFront,
} from 'lucide-react';
import DashboardLayout from '../layouts/DashboardLayout';
import DateLimitModal from '../components/DateLimitModal';
import RailRescuePanel from '../components/RailRescuePanel';
import StationAutocomplete from '../components/StationAutocomplete';
import { useAuth } from '../context/AuthContext';
import { extractErrorMessage, trainAPI } from '../services/api';
import {
  getBookingBounds,
  getOffsetDateISO,
  getOvernightDayOffset,
  validateBookingDate,
} from '../utils/bookingDates';

const POPULAR_CORRIDORS = [
  { source: 'Mumbai Central', destination: 'New Delhi' },
  { source: 'New Delhi', destination: 'Varanasi' },
  { source: 'Mumbai Central', destination: 'Madgaon (Goa)' },
  { source: 'New Delhi', destination: 'Dibrugarh' },
  { source: 'Thiruvananthapuram', destination: 'New Delhi' },
  { source: 'Hyderabad', destination: 'Visakhapatnam' },
  { source: 'Chennai Central', destination: 'Mysuru' },
  { source: 'New Delhi', destination: 'Katra' },
];

const TIME_WINDOWS = [
  { id: 'all', label: 'Any Time' },
  { id: 'morning', label: 'Morning (05–12)' },
  { id: 'afternoon', label: 'Afternoon (12–17)' },
  { id: 'evening', label: 'Evening (17–21)' },
  { id: 'night', label: 'Night (21–05)' },
];

function matchesTimeWindow(timeStr, windowId) {
  if (!windowId || windowId === 'all' || !timeStr) return true;
  const hour = Number(String(timeStr).split(':')[0]);
  if (Number.isNaN(hour)) return true;
  if (windowId === 'morning') return hour >= 5 && hour < 12;
  if (windowId === 'afternoon') return hour >= 12 && hour < 17;
  if (windowId === 'evening') return hour >= 17 && hour < 21;
  if (windowId === 'night') return hour >= 21 || hour < 5;
  return true;
}

function getClassAvailability(cls) {
  if (!cls || (cls.capacity || 0) === 0) {
    return {
      status: 'unavailable',
      available: 0,
      capacity: 0,
      rac: 0,
      racCapacity: 0,
      racAvailable: 0,
      waiting: 0,
      label: 'Not Available',
      tileLabel: 'Not Available',
      actionLabel: 'Unavailable',
      tone: 'text-slate-500',
    };
  }
  const avail = Number(cls.available || 0);
  const cap = Number(cls.capacity || 0);
  const rac = Number(cls.rac || 0);
  const racCap = Number(cls.rac_capacity || 0);
  const racAvail = Number(cls.rac_available ?? Math.max(0, racCap - rac));
  const waiting = Number(cls.waiting || 0);

  if (avail >= 5) {
    return {
      status: 'available',
      available: avail,
      capacity: cap,
      rac,
      racCapacity: racCap,
      racAvailable: racAvail,
      waiting,
      label: `Available · ${avail} open`,
      tileLabel: `Available · ${avail}/${cap}`,
      actionLabel: 'Book Now',
      tone: 'text-emerald-700',
    };
  }
  if (avail > 0) {
    return {
      status: 'limited',
      available: avail,
      capacity: cap,
      rac,
      racCapacity: racCap,
      racAvailable: racAvail,
      waiting,
      label: `Limited Seats · ${avail} left`,
      tileLabel: `Limited · ${avail} left`,
      actionLabel: 'Book Now',
      tone: 'text-[#B45309]',
    };
  }
  if (racAvail > 0) {
    return {
      status: 'rac',
      available: 0,
      capacity: cap,
      rac,
      racCapacity: racCap,
      racAvailable: racAvail,
      waiting,
      label: `RAC · RAC${rac + 1}`,
      tileLabel: `RAC${rac + 1} (${rac}/${racCap} RAC)`,
      actionLabel: 'Book RAC',
      tone: 'text-[#B45309]',
    };
  }
  return {
    status: 'waitlist',
    available: 0,
    capacity: cap,
    rac,
    racCapacity: racCap,
    racAvailable: 0,
    waiting,
    label: `Waiting List · WL${waiting + 1}`,
    tileLabel: `WL${waiting + 1} (${waiting} WL${rac > 0 ? ` · ${rac} RAC` : ''})`,
    actionLabel: 'Join WL',
    tone: 'text-[#C2410C]',
  };
}

function getTrainStatusFlags(train, classCode) {
  const classes = train.classes || [];
  if (classCode && classCode !== 'all') {
    const cls = classes.find((c) => c.code === classCode);
    if (!cls) {
      return { hasAvailable: false, hasRac: false, hasWaitlist: false, openSeats: 0 };
    }
    const info = getClassAvailability(cls);
    return {
      hasAvailable: info.available > 0,
      hasRac: info.rac > 0 || (info.available === 0 && info.racAvailable > 0),
      hasWaitlist: info.waiting > 0 || (info.available === 0 && info.racAvailable === 0 && info.capacity > 0),
      openSeats: info.available,
    };
  }
  const hasAvailable = classes.length
    ? classes.some((c) => Number(c.available || 0) > 0)
    : Number(train.available_seats || 0) > 0;
  const hasRac =
    Number(train.rac_count || 0) > 0 ||
    classes.some(
      (c) =>
        Number(c.capacity || 0) > 0 &&
        Number(c.available || 0) === 0 &&
        Number(c.rac_available || 0) > 0
    );
  const hasWaitlist =
    Number(train.waiting_count || 0) > 0 ||
    classes.some(
      (c) =>
        Number(c.capacity || 0) > 0 &&
        Number(c.available || 0) === 0 &&
        Number(c.rac_available || 0) === 0
    );
  return {
    hasAvailable,
    hasRac,
    hasWaitlist,
    openSeats: Number(train.available_seats || 0),
  };
}

function getAvailabilityBadge(train, classCode) {
  const classes = train.classes || [];
  if (classCode && classCode !== 'all') {
    const cls = classes.find((c) => c.code === classCode);
    return getClassAvailability(cls);
  }
  const avail = Number(train.available_seats || 0);
  const rac = Number(train.rac_count || 0);
  const racAvail = Number(train.rac_available || 0);
  const waiting = Number(train.waiting_count || 0);
  const capacity = Number(train.total_seats || 0);

  if (capacity === 0) {
    return { label: 'Not Available', tone: 'text-slate-500', status: 'unavailable' };
  }
  if (avail >= 5) {
    return { label: `Available · ${avail} open`, tone: 'text-emerald-700', status: 'available' };
  }
  if (avail > 0) {
    return { label: `Limited Seats · ${avail} left`, tone: 'text-[#B45309]', status: 'limited' };
  }
  if (racAvail > 0) {
    return { label: `RAC · RAC${rac + 1}`, tone: 'text-[#B45309]', status: 'rac' };
  }
  return { label: `Waiting List · WL${waiting + 1}`, tone: 'text-[#C2410C]', status: 'waitlist' };
}

export default function SearchTrainsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const bounds = getBookingBounds();
  const todayDate = getOffsetDateISO(0);
  const tomorrowDate = getOffsetDateISO(1);
  const dayAfterDate = getOffsetDateISO(2);

  const initialSource = searchParams.get('source') || '';
  const initialDest = searchParams.get('destination') || '';
  const initialDate = searchParams.get('date') || tomorrowDate;
  const initialClass = searchParams.get('class') || 'all';
  const initialPax = Number(searchParams.get('passengers')) || 1;

  const [source, setSource] = useState(initialSource);
  const [destination, setDestination] = useState(initialDest);
  const [journeyDate, setJourneyDate] = useState(initialDate);
  const [passengerCount, setPassengerCount] = useState(Math.min(6, Math.max(1, initialPax)));
  const [dateAlert, setDateAlert] = useState(null);
  const [trains, setTrains] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [expandedRoutes, setExpandedRoutes] = useState({});

  // Filters
  const [availabilityFilter, setAvailabilityFilter] = useState('all');
  const [classFilter, setClassFilter] = useState(initialClass);
  const [depWindow, setDepWindow] = useState('all');
  const [arrWindow, setArrWindow] = useState('all');
  const [maxPrice, setMaxPrice] = useState(5000);
  const [sortBy, setSortBy] = useState('departure');
  const [showFilters, setShowFilters] = useState(true);

  const runSearch = async (srcVal, dstVal, dateVal) => {
    setLoading(true);
    setError('');
    try {
      const hasFilter = Boolean(srcVal?.trim() || dstVal?.trim());
      const res = hasFilter
        ? await trainAPI.search(srcVal.trim(), dstVal.trim(), dateVal)
        : await trainAPI.list(dateVal);
      setTrains(res.data?.trains || []);
    } catch (err) {
      setError(extractErrorMessage(err, 'Train search failed.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const qSrc = searchParams.get('source') || '';
    const qDst = searchParams.get('destination') || '';
    const qDate = searchParams.get('date') || tomorrowDate;
    const qClass = searchParams.get('class') || 'all';
    const qPax = Number(searchParams.get('passengers')) || 1;
    setSource(qSrc);
    setDestination(qDst);
    setJourneyDate(qDate);
    setClassFilter(qClass);
    setPassengerCount(Math.min(6, Math.max(1, qPax)));
    runSearch(qSrc, qDst, qDate);
  }, [searchParams, tomorrowDate]);

  // Keep inventory fresh after bookings, cancellations, or returning to this tab
  useEffect(() => {
    const refresh = () => {
      const qSrc = searchParams.get('source') || '';
      const qDst = searchParams.get('destination') || '';
      const qDate = searchParams.get('date') || tomorrowDate;
      runSearch(qSrc, qDst, qDate);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener('railconnect:availability-changed', refresh);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('railconnect:availability-changed', refresh);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [searchParams, tomorrowDate]);

  const maxFareInResults = useMemo(() => {
    let highest = 1000;
    trains.forEach((t) => {
      if (t.fare > highest) highest = t.fare;
      (t.classes || []).forEach((c) => {
        if (c.fare > highest) highest = c.fare;
      });
    });
    return Math.ceil(highest / 500) * 500;
  }, [trains]);

  useEffect(() => {
    setMaxPrice(maxFareInResults);
  }, [maxFareInResults]);

  const handleDateChange = (nextDate) => {
    setJourneyDate(nextDate);
    if (dateAlert && nextDate && validateBookingDate(nextDate, bounds).valid) {
      setDateAlert(null);
    }
  };

  const handleDateBlur = () => {
    if (!journeyDate) return;
    const check = validateBookingDate(journeyDate, bounds);
    if (!check.valid) setDateAlert(check);
  };

  const handleSearch = async (e) => {
    e.preventDefault();
    const check = validateBookingDate(journeyDate, bounds);
    if (!check.valid) {
      setDateAlert(check);
      return;
    }
    const next = {};
    if (source.trim()) next.source = source.trim();
    if (destination.trim()) next.destination = destination.trim();
    if (journeyDate) next.date = journeyDate;
    if (classFilter && classFilter !== 'all') next.class = classFilter;
    if (passengerCount > 1) next.passengers = String(passengerCount);
    setSearchParams(next, { replace: true });
    await runSearch(source, destination, journeyDate);
  };

  const handleReset = () => {
    setSource('');
    setDestination('');
    setJourneyDate(tomorrowDate);
    setAvailabilityFilter('all');
    setClassFilter('all');
    setDepWindow('all');
    setArrWindow('all');
    setMaxPrice(maxFareInResults);
    setSearchParams({}, { replace: true });
  };

  const handleSwap = () => {
    setSource(destination);
    setDestination(source);
  };

  const handleSelectCorridor = (corridor) => {
    setSource(corridor.source);
    setDestination(corridor.destination);
    setSearchParams(
      { source: corridor.source, destination: corridor.destination, date: journeyDate },
      { replace: true }
    );
  };

  const toggleRoute = (trainId) => {
    setExpandedRoutes((prev) => ({ ...prev, [trainId]: !prev[trainId] }));
  };

  const handleBookClass = (train, classCode) => {
    const params = new URLSearchParams({
      trainId: String(train.id),
      date: journeyDate,
      passengers: String(passengerCount),
    });
    if (classCode && classCode !== 'all') params.set('class', classCode);
    if (train.is_segment_query && train.boarding_station && train.destination_station) {
      params.set('boarding', train.boarding_station);
      params.set('destination', train.destination_station);
    }
    navigate(`/book-ticket?${params.toString()}`);
  };

  // Scope tab counts to the active travel class + time/price filters so counts match visible cards
  const scopedTrainsForCounts = useMemo(() => {
    let list = [...trains];
    if (classFilter !== 'all') {
      list = list.filter((t) => (t.classes || []).some((c) => c.code === classFilter));
    }
    list = list.filter((t) => matchesTimeWindow(t.departure_time, depWindow));
    list = list.filter((t) => matchesTimeWindow(t.arrival_time, arrWindow));
    list = list.filter((t) => {
      if (classFilter !== 'all') {
        const c = (t.classes || []).find((x) => x.code === classFilter);
        return (c ? c.fare : t.fare) <= maxPrice;
      }
      const minFare = (t.classes || []).length
        ? Math.min(...t.classes.map((c) => c.fare))
        : t.fare;
      return minFare <= maxPrice;
    });
    return list;
  }, [trains, classFilter, depWindow, arrWindow, maxPrice]);

  const availabilityCounts = useMemo(() => {
    let available = 0;
    let rac = 0;
    let waitlist = 0;
    let overlaps = false;
    for (const t of scopedTrainsForCounts) {
      const f = getTrainStatusFlags(t, classFilter);
      if (f.hasAvailable) available++;
      if (f.hasRac) rac++;
      if (f.hasWaitlist) waitlist++;
      if (f.hasAvailable && (f.hasRac || f.hasWaitlist)) overlaps = true;
    }
    return { all: scopedTrainsForCounts.length, available, rac, waitlist, overlaps };
  }, [scopedTrainsForCounts, classFilter]);

  const filteredAndSortedTrains = useMemo(() => {
    let list = [...scopedTrainsForCounts];

    if (availabilityFilter === 'available') {
      list = list.filter((t) => getTrainStatusFlags(t, classFilter).hasAvailable);
    } else if (availabilityFilter === 'rac') {
      list = list.filter((t) => getTrainStatusFlags(t, classFilter).hasRac);
    } else if (availabilityFilter === 'waitlist') {
      list = list.filter((t) => getTrainStatusFlags(t, classFilter).hasWaitlist);
    }

    list.sort((a, b) => {
      if (sortBy === 'fare') {
        const aFare =
          classFilter !== 'all'
            ? (a.classes || []).find((c) => c.code === classFilter)?.fare ?? a.fare
            : (a.classes || []).length
              ? Math.min(...a.classes.map((c) => c.fare))
              : a.fare;
        const bFare =
          classFilter !== 'all'
            ? (b.classes || []).find((c) => c.code === classFilter)?.fare ?? b.fare
            : (b.classes || []).length
              ? Math.min(...b.classes.map((c) => c.fare))
              : b.fare;
        return aFare - bFare;
      }
      if (sortBy === 'seats') {
        const aOpen = getTrainStatusFlags(a, classFilter).openSeats;
        const bOpen = getTrainStatusFlags(b, classFilter).openSeats;
        return bOpen - aOpen;
      }
      return String(a.departure_time).localeCompare(String(b.departure_time));
    });
    return list;
  }, [scopedTrainsForCounts, availabilityFilter, classFilter, sortBy]);

  return (
    <DashboardLayout
      title="Search Trains"
      subtitle="Compare internal schedules, class availability, fares, and routes · Independent academic reservation system"
    >
      <div className="space-y-6">
        {/* Search Header Bar */}
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
          <form onSubmit={handleSearch} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
            <div className="lg:col-span-3">
              <StationAutocomplete
                id="src-input"
                label="From Station"
                value={source}
                onChange={setSource}
                placeholder="City, station, or code..."
              />
            </div>

            <div className="lg:col-span-1 flex items-end justify-center">
              <button
                type="button"
                onClick={handleSwap}
                aria-label="Swap source and destination stations"
                title="Swap stations"
                className="w-full sm:w-10 h-[42px] inline-flex items-center justify-center rounded-xl border border-slate-200 bg-[#F4F6F9] text-[#142B4A] hover:bg-[#142B4A] hover:text-white hover:border-[#142B4A] transition-colors"
              >
                <ArrowLeftRight className="w-4 h-4" />
              </button>
            </div>

            <div className="lg:col-span-3">
              <StationAutocomplete
                id="dst-input"
                label="To Station"
                value={destination}
                onChange={setDestination}
                placeholder="City, station, or code..."
              />
            </div>

            <div className="lg:col-span-3">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label htmlFor="date-input" className="block text-xs font-semibold text-[#5B6B7F]">
                  Journey Date
                </label>
                <div className="flex items-center gap-2 text-[11px]">
                  {[
                    { label: 'Today', value: todayDate },
                    { label: 'Tomorrow', value: tomorrowDate },
                    { label: 'Day After', value: dayAfterDate },
                  ].map((opt) => (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => {
                        setJourneyDate(opt.value);
                        setDateAlert(null);
                      }}
                      className={`whitespace-nowrap transition-colors ${
                        journeyDate === opt.value
                          ? 'font-semibold text-[#142B4A] underline underline-offset-2'
                          : 'text-[#5B6B7F] hover:text-[#142B4A]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="relative">
                <Calendar className="w-4 h-4 text-[#24476B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="date-input"
                  type="date"
                  min={bounds.minDate}
                  max={bounds.maxDate}
                  value={journeyDate}
                  onChange={(e) => handleDateChange(e.target.value)}
                  onBlur={handleDateBlur}
                  className="w-full pl-9 pr-3 py-2.5 text-sm bg-[#F4F6F9] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B] focus:bg-white tabular-nums"
                />
              </div>
            </div>

            <div className="lg:col-span-2 flex gap-2">
              <button
                type="submit"
                className="rc-btn-sheen flex-1 h-[42px] inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-[#F28C38] hover:bg-[#DF7B27] rounded-xl transition-colors whitespace-nowrap shrink-0"
              >
                <Search className="w-4 h-4" />
                <span>Search</span>
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="h-[42px] px-3 py-2.5 text-xs font-semibold text-[#5B6B7F] border border-slate-200 hover:bg-[#F4F6F9] rounded-xl whitespace-nowrap shrink-0"
              >
                Reset
              </button>
            </div>
          </form>

          <div className="mt-4 pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <span className="font-semibold text-[#5B6B7F]">Popular:</span>
              {POPULAR_CORRIDORS.map((corridor) => (
                <button
                  key={`${corridor.source}-${corridor.destination}`}
                  type="button"
                  onClick={() => handleSelectCorridor(corridor)}
                  className="text-[#24476B] hover:text-[#F28C38] hover:underline font-medium whitespace-nowrap transition-colors"
                >
                  {corridor.source} &rarr; {corridor.destination}
                </button>
              ))}
            </div>
            <span className="text-[11px] text-[#5B6B7F] tabular-nums">
              Booking window: {bounds.minDate} to {bounds.maxDate}
            </span>
          </div>
        </div>

        {/* Multi-Dimensional Filter Panel */}
        <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F4F6F9] rounded-xl">
              {[
                { id: 'all', label: `All (${availabilityCounts.all})` },
                { id: 'available', label: `Available (${availabilityCounts.available})` },
                { id: 'rac', label: `RAC (${availabilityCounts.rac})` },
                { id: 'waitlist', label: `Waiting List (${availabilityCounts.waitlist})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setAvailabilityFilter(tab.id)}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    availabilityFilter === tab.id
                      ? 'bg-[#142B4A] text-white shadow-xs'
                      : 'text-[#5B6B7F] hover:text-[#142B4A]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setShowFilters((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#142B4A] bg-[#F4F6F9] hover:bg-[#E7ECF3] rounded-lg transition-colors"
              >
                <Filter className="w-3.5 h-3.5" />
                <span>{showFilters ? 'Hide Filters' : 'More Filters'}</span>
              </button>

              <div className="flex items-center gap-2 text-xs">
                <label htmlFor="sort-trains" className="text-[#5B6B7F] font-medium whitespace-nowrap">
                  Sort:
                </label>
                <select
                  id="sort-trains"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  className="bg-[#F4F6F9] border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-semibold text-[#142B4A] focus:outline-none focus:ring-2 focus:ring-[#24476B]"
                >
                  <option value="departure">Earliest Departure</option>
                  <option value="fare">Lowest Fare</option>
                  <option value="seats">Most Open Seats</option>
                </select>
              </div>
            </div>
          </div>

          {classFilter === 'all' && availabilityCounts.overlaps && (
            <p className="text-[11px] text-[#5B6B7F]">
              Counts reflect per-class status for {journeyDate}. A train with open seats in one class may also have RAC or Waiting List entries in another.
            </p>
          )}

          {showFilters && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-slate-100">
              <div>
                <label htmlFor="filter-class" className="block text-[11px] font-semibold uppercase tracking-wide text-[#5B6B7F] mb-1.5">
                  Travel Class
                </label>
                <select
                  id="filter-class"
                  value={classFilter}
                  onChange={(e) => setClassFilter(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-medium bg-[#F4F6F9] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B]"
                >
                  <option value="all">All Classes</option>
                  <option value="SL">Sleeper (SL)</option>
                  <option value="3A">AC 3 Tier (3A)</option>
                  <option value="2A">AC 2 Tier (2A)</option>
                  <option value="1A">AC First Class (1A)</option>
                </select>
              </div>

              <div>
                <label htmlFor="filter-dep" className="block text-[11px] font-semibold uppercase tracking-wide text-[#5B6B7F] mb-1.5">
                  Departure Time
                </label>
                <select
                  id="filter-dep"
                  value={depWindow}
                  onChange={(e) => setDepWindow(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-medium bg-[#F4F6F9] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B]"
                >
                  {TIME_WINDOWS.map((w) => (
                    <option key={w.id} value={w.id}>{w.label}</option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="filter-arr" className="block text-[11px] font-semibold uppercase tracking-wide text-[#5B6B7F] mb-1.5">
                  Arrival Time
                </label>
                <select
                  id="filter-arr"
                  value={arrWindow}
                  onChange={(e) => setArrWindow(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-medium bg-[#F4F6F9] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B]"
                >
                  {TIME_WINDOWS.map((w) => (
                    <option key={w.id} value={w.id}>{w.label}</option>
                  ))}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between text-[11px] mb-1.5">
                  <label htmlFor="filter-price" className="font-semibold uppercase tracking-wide text-[#5B6B7F]">
                    Max Fare
                  </label>
                  <span className="font-mono font-bold text-[#142B4A] tabular-nums">
                    &#8377;{maxPrice}
                  </span>
                </div>
                <input
                  id="filter-price"
                  type="range"
                  min={500}
                  max={maxFareInResults}
                  step={100}
                  value={maxPrice}
                  onChange={(e) => setMaxPrice(Number(e.target.value))}
                  className="w-full accent-[#F28C38] mt-1.5 cursor-pointer"
                />
              </div>
            </div>
          )}
        </div>

        {error && (
          <div className="p-4 text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl">
            {error}
          </div>
        )}

        {/* Horizontal Train Result Cards */}
        {loading ? (
          <div className="space-y-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-48 bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
                <div className="rc-skeleton h-5 w-48" />
                <div className="rc-skeleton h-8 w-full max-w-md" />
                <div className="grid grid-cols-4 gap-3 pt-2">
                  <div className="rc-skeleton h-16" />
                  <div className="rc-skeleton h-16" />
                  <div className="rc-skeleton h-16" />
                  <div className="rc-skeleton h-16" />
                </div>
              </div>
            ))}
          </div>
        ) : filteredAndSortedTrains.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center shadow-xs">
            <TrainFront className="w-10 h-10 text-slate-300 mx-auto mb-3" />
            <p className="text-base font-bold text-[#142B4A]">No matching trains found</p>
            <p className="text-sm text-[#5B6B7F] mt-1 max-w-md mx-auto">
              Try widening your departure time, max fare slider, or availability filter to view more trains.
            </p>
            <button
              type="button"
              onClick={handleReset}
              className="mt-5 px-4 py-2 text-xs font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-xl"
            >
              Reset All Filters
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredAndSortedTrains.map((train, idx) => {
              const stops = train.stops || [];
              const isExpanded = Boolean(expandedRoutes[train.id]);
              const classList = train.classes || [];
              const defaultClassObj =
                (classFilter !== 'all' && classList.find((c) => c.code === classFilter)) ||
                classList.find((c) => c.code === '3A') ||
                classList[0] ||
                null;
              const defaultClass = defaultClassObj?.code || '3A';
              const targetAvail = defaultClassObj ? getClassAvailability(defaultClassObj) : null;
              const actionStatus =
                classFilter !== 'all'
                  ? targetAvail?.status || 'unavailable'
                  : (train.available_seats || 0) > 0
                    ? 'available'
                    : (train.rac_available || 0) > 0
                      ? 'rac'
                      : 'waitlist';
              const actionLabel =
                actionStatus === 'rac'
                  ? 'Book RAC'
                  : actionStatus === 'waitlist'
                    ? 'Join WL'
                    : 'Book Now';
              const minFare = classList.length
                ? Math.min(...classList.map((c) => c.fare))
                : train.fare;
              const badge = getAvailabilityBadge(train, classFilter);
              const trainRacCount = Number(train.rac_count || 0);
              const trainWaitCount = Number(train.waiting_count || 0);

              return (
                <article
                  key={train.id}
                  className="animate-hero-up rc-card-interactive bg-white border border-slate-200 hover:border-[#24476B]/45 rounded-2xl p-6 shadow-xs"
                  style={{ animationDelay: `${Math.min(idx * 45, 280)}ms` }}
                >
                  <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-6">
                    {/* Left: Train Identity */}
                    <div className="xl:w-64 shrink-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#5B6B7F]">
                        <span className="font-mono font-bold text-[#24476B]">
                          #{train.train_number}
                        </span>
                        <span>·</span>
                        <span className={`font-semibold ${badge.tone}`}>{badge.label}</span>
                      </div>
                      {classFilter === 'all' && (trainRacCount > 0 || trainWaitCount > 0) && (
                        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                          {trainRacCount > 0 && (
                            <span className="inline-flex items-center px-2 py-0.5 text-[10px] font-bold rounded-md bg-amber-50 text-[#B45309] border border-amber-200 tabular-nums">
                              {trainRacCount} RAC
                            </span>
                          )}
                          {trainWaitCount > 0 && (
                            <span className="inline-flex items-center px-2 py-0.5 text-[10px] font-bold rounded-md bg-orange-50 text-[#C2410C] border border-orange-200 tabular-nums">
                              {trainWaitCount} WL
                            </span>
                          )}
                        </div>
                      )}
                      <h3 className="font-display text-lg font-extrabold text-[#142B4A] mt-1 leading-snug">
                        {train.train_name}
                      </h3>
                      <p className="text-xs text-[#5B6B7F] mt-1 tabular-nums">
                        {train.is_segment_query
                          ? `${train.boarding_station} → ${train.destination_station}${train.segment_distance_km > 0 ? ` · ${train.segment_distance_km} km` : ''}`
                          : `${stops.length > 0 ? `${stops.length} stops` : 'Direct service'}${train.total_distance_km > 0 ? ` · ${train.total_distance_km} km` : ''}`}
                      </p>
                    </div>

                    {/* Center: Prominent Departure → Duration → Arrival */}
                    <div className="flex-1 flex items-center gap-4 sm:gap-6 bg-[#F4F6F9] border border-slate-100 rounded-2xl px-5 py-4">
                      <div className="min-w-0">
                        <p className="font-display text-2xl font-extrabold text-[#142B4A] tabular-nums leading-none">
                          {train.departure_time}
                        </p>
                        <p className="text-xs font-semibold text-[#1A2433] mt-1.5 truncate">
                          {train.source}
                        </p>
                        <p className="font-mono text-[11px] text-[#5B6B7F]">{train.source_code}</p>
                      </div>

                      <div className="flex-1 flex flex-col items-center px-1 min-w-[90px]">
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#5B6B7F] tabular-nums">
                          <Clock className="w-3 h-3 text-[#F28C38]" />
                          {train.duration || 'Express'}
                        </span>
                        <div className="w-full flex items-center gap-1.5 my-1.5">
                          <span className="w-2 h-2 rounded-full bg-[#142B4A] shrink-0" />
                          <span className="h-[2px] flex-1 bg-gradient-to-r from-[#142B4A] via-[#24476B] to-[#F28C38]" />
                          <span className="w-2 h-2 rounded-full bg-[#F28C38] shrink-0" />
                        </div>
                        <span className="text-[11px] text-[#5B6B7F] truncate max-w-[160px]">
                          {stops.length > 2 ? `${stops.length - 2} intermediate` : 'Non-stop'}
                        </span>
                      </div>

                      <div className="text-right min-w-0">
                        <div className="inline-flex items-baseline justify-end gap-1.5">
                          <p className="font-display text-2xl font-extrabold text-[#142B4A] tabular-nums leading-none">
                            {train.arrival_time}
                          </p>
                          {(() => {
                            const dayOffset = getOvernightDayOffset(train.departure_time, train.arrival_time, train.duration);
                            if (dayOffset <= 0) return null;
                            return (
                              <span className="text-[10px] font-bold text-[#C2410C] bg-orange-50 border border-orange-200 px-1.5 py-0.5 rounded-md tabular-nums">
                                +{dayOffset}d
                              </span>
                            );
                          })()}
                        </div>
                        <p className="text-xs font-semibold text-[#1A2433] mt-1.5 truncate">
                          {train.destination}
                        </p>
                        <p className="font-mono text-[11px] text-[#5B6B7F]">{train.destination_code}</p>
                      </div>
                    </div>

                    {/* Right: Fare + Primary Actions */}
                    <div className="flex flex-row xl:flex-col items-center xl:items-end justify-between gap-3 xl:w-44 shrink-0">
                      <div className="xl:text-right">
                        <p className="text-[11px] font-medium text-[#5B6B7F]">Starts from</p>
                        <p className="font-display text-2xl font-extrabold text-[#142B4A] tabular-nums">
                          &#8377;{minFare}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 xl:w-full">
                        {stops.length > 0 && (
                          <button
                            type="button"
                            onClick={() => toggleRoute(train.id)}
                            className="inline-flex items-center gap-1 px-3 py-2.5 text-xs font-semibold text-[#142B4A] bg-[#F4F6F9] hover:bg-[#E7ECF3] border border-slate-200 rounded-xl whitespace-nowrap"
                          >
                            <span>Route</span>
                            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          </button>
                        )}
                        {isAdmin ? (
                          <button
                            type="button"
                            onClick={() => navigate('/admin')}
                            className="flex-1 px-4 py-2.5 text-xs font-semibold text-[#142B4A] bg-[#EBF2F8] hover:bg-[#DCE7F2] border border-[#24476B]/20 rounded-xl whitespace-nowrap transition-colors"
                          >
                            Manage Fleet
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleBookClass(train, defaultClass)}
                            className={`rc-btn-sheen flex-1 px-4 py-2.5 text-xs font-semibold text-white rounded-xl whitespace-nowrap transition-colors ${
                              actionStatus === 'available' || actionStatus === 'limited'
                                ? 'bg-[#142B4A] hover:bg-[#0F223B]'
                                : 'bg-[#F28C38] hover:bg-[#DF7B27]'
                            }`}
                          >
                            {actionLabel}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Class-wise availability tiles */}
                  {classList.length > 0 && (
                    <div className="mt-5 pt-4 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {classList.map((cls) => {
                        const info = getClassAvailability(cls);
                        const isOpen = info.available > 0;
                        const isHighlighted = classFilter === cls.code;
                        return (
                          <button
                            key={cls.code}
                            type="button"
                            disabled={isAdmin}
                            onClick={() => !isAdmin && handleBookClass(train, cls.code)}
                            className={`text-left p-3.5 rounded-xl border transition-all disabled:cursor-default ${
                              isHighlighted
                                ? 'border-[#142B4A] bg-[#142B4A]/5 ring-1 ring-[#142B4A]'
                                : isOpen
                                  ? 'border-slate-200 bg-[#F8FAFC] hover:border-[#24476B] hover:bg-white'
                                  : info.status === 'rac'
                                    ? 'border-amber-200 bg-amber-50/40 hover:border-amber-400'
                                    : 'border-orange-200 bg-orange-50/40 hover:border-[#F28C38]'
                            }`}
                          >
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="font-mono text-xs font-bold text-[#142B4A]">
                                {cls.code}
                              </span>
                              <span className="text-sm font-bold text-[#142B4A] tabular-nums">
                                &#8377;{cls.fare}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#5B6B7F] truncate mt-0.5">{cls.label}</p>
                            <p className={`text-xs font-semibold tabular-nums mt-2 ${info.tone}`}>
                              {info.tileLabel}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Expandable route timetable */}
                  {isExpanded && stops.length > 0 && (
                    <div className="mt-5 pt-4 border-t border-slate-100">
                      <p className="text-xs font-semibold text-[#142B4A] inline-flex items-center gap-1.5 mb-3">
                        <MapPin className="w-3.5 h-3.5 text-[#F28C38]" />
                        <span>Complete Route Timetable</span>
                      </p>
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 text-[#5B6B7F] font-semibold">
                              <th className="py-2 pr-4">Stop</th>
                              <th className="py-2 pr-4">Station</th>
                              <th className="py-2 pr-4">Code</th>
                              <th className="py-2 pr-4">Arrival</th>
                              <th className="py-2 pr-4">Departure</th>
                              <th className="py-2 text-right">Distance</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {stops.map((st, sIdx) => (
                              <tr key={st.station_id || `${st.station_code}-${sIdx}`} className="hover:bg-[#F8FAFC]">
                                <td className="py-2.5 pr-4 tabular-nums text-[#5B6B7F]">{sIdx + 1}</td>
                                <td className="py-2.5 pr-4 font-semibold text-[#1A2433]">{st.station_name}</td>
                                <td className="py-2.5 pr-4 font-mono font-semibold text-[#24476B]">{st.station_code}</td>
                                <td className="py-2.5 pr-4 tabular-nums text-[#5B6B7F]">{st.arrival_time}</td>
                                <td className="py-2.5 pr-4 tabular-nums text-[#5B6B7F]">{st.departure_time}</td>
                                <td className="py-2.5 text-right tabular-nums text-[#5B6B7F]">{st.distance_km} km</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}

        {/* RailRescue Intelligent Alternative Journey Generator (auto-runs when direct trains full or unavailable) */}
        {source.trim() && destination.trim() && (
          <RailRescuePanel
            source={source}
            destination={destination}
            journeyDate={journeyDate}
            travelClass={classFilter}
            passengers={passengerCount}
            autoRun={
              !loading &&
              (filteredAndSortedTrains.length === 0 ||
                filteredAndSortedTrains.every((t) => !getTrainStatusFlags(t, classFilter).hasAvailable))
            }
          />
        )}
      </div>

      <DateLimitModal
        alertInfo={dateAlert}
        onClose={() => setDateAlert(null)}
        onUseValidDate={() => {
          setJourneyDate(tomorrowDate);
          setDateAlert(null);
        }}
      />
    </DashboardLayout>
  );
}
