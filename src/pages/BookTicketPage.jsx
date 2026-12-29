import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Plus,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import DashboardLayout from '../layouts/DashboardLayout';
import DateLimitModal from '../components/DateLimitModal';
import PaymentCheckoutModal from '../components/PaymentCheckoutModal';
import CoachSeatSelector from '../components/CoachSeatSelector';
import { useToast } from '../components/ToastProvider';
import { bookingAPI, extractErrorMessage, paymentAPI, trainAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import {
  formatDisplayDate,
  getBookingBounds,
  getOffsetDateISO,
  getOvernightDayOffset,
  validateBookingDate,
} from '../utils/bookingDates';
import { downloadGroupTicketPdf } from '../utils/ticketPdf';

const MAX_PASSENGERS = 6;
const GENDER_OPTIONS = ['Male', 'Female', 'Other'];
const BERTH_OPTIONS = [
  'No Preference',
  'Lower',
  'Middle',
  'Upper',
  'Side Lower',
  'Side Upper',
];

const STEPS = [
  { id: 1, title: 'Select Train', short: 'Train' },
  { id: 2, title: 'Passenger Details', short: 'Passengers' },
  { id: 3, title: 'Seat Selection', short: 'Seats' },
  { id: 4, title: 'Review & Confirm', short: 'Review' },
];

function createPassengerRow(overrides = {}) {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: '',
    age: '25',
    gender: 'Male',
    berth_preference: 'No Preference',
    ...overrides,
  };
}

export default function BookTicketPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const tomorrowDate = getOffsetDateISO(1);
  const initialPaxCount = Math.min(
    MAX_PASSENGERS,
    Math.max(1, Number(searchParams.get('passengers')) || 1)
  );

  const [step, setStep] = useState(searchParams.get('trainId') ? 2 : 1);
  const [bounds, setBounds] = useState(getBookingBounds());
  const [paymentMode, setPaymentMode] = useState('simulated');
  const [dateAlert, setDateAlert] = useState(null);

  const [trains, setTrains] = useState([]);
  const [trainId, setTrainId] = useState(searchParams.get('trainId') || '');
  const [travelClass, setTravelClass] = useState(searchParams.get('class') || '3A');
  const [journeyDate, setJourneyDate] = useState(searchParams.get('date') || tomorrowDate);
  const [boardingStation, setBoardingStation] = useState(searchParams.get('boarding') || '');
  const [destinationStation, setDestinationStation] = useState(searchParams.get('destination') || '');
  const [seatData, setSeatData] = useState(null);
  const [loadingSeats, setLoadingSeats] = useState(false);
  const [selectedSeatNumbers, setSelectedSeatNumbers] = useState([]);
  const [bookingPreference, setBookingPreference] = useState('partial');
  const [selectedSeats, setSelectedSeats] = useState([]);
  const [passengers, setPassengers] = useState(() => {
    const rows = [createPassengerRow({ name: user?.name || '', age: '25', gender: 'Male' })];
    for (let i = 1; i < initialPaxCount; i += 1) rows.push(createPassengerRow());
    return rows;
  });

  const [loadingTrains, setLoadingTrains] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState('');
  const [paymentError, setPaymentError] = useState('');
  const [checkoutSession, setCheckoutSession] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [receiptPassengers, setReceiptPassengers] = useState([]);
  const [receiptSummary, setReceiptSummary] = useState(null);
  const [receiptMessage, setReceiptMessage] = useState('');

  const fetchTrains = async (dateValue) => {
    try {
      const res = await trainAPI.list(dateValue || journeyDate);
      const list = res.data?.trains || [];
      setTrains(list);
      if (!trainId && list.length > 0) {
        setTrainId(String(list[0].id));
      }
    } catch (err) {
      setError(extractErrorMessage(err, 'Unable to load trains.'));
    } finally {
      setLoadingTrains(false);
    }
  };

  useEffect(() => {
    paymentAPI
      .config()
      .then((res) => {
        if (res.data?.min_date && res.data?.max_date) {
          setBounds({
            minDate: res.data.min_date,
            maxDate: res.data.max_date,
            windowDays: res.data.booking_window_days || 60,
          });
        }
        if (res.data?.mode) setPaymentMode(res.data.mode);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const check = validateBookingDate(journeyDate, bounds);
    fetchTrains(check.valid ? journeyDate : tomorrowDate);
  }, [journeyDate]);

  useEffect(() => {
    setSelectedSeats([]);
    setSelectedSeatNumbers([]);
  }, [trainId, travelClass, journeyDate, boardingStation, destinationStation]);

  // Reset segment stations when train changes (preserving valid boarding/destination query params when present)
  useEffect(() => {
    const tr = trains.find((t) => String(t.id) === String(trainId));
    if (!tr) return;
    const qBoard = searchParams.get('boarding');
    const qDest = searchParams.get('destination');
    if (tr?.stops?.length >= 2) {
      const bIdx = qBoard ? tr.stops.findIndex((s) => s.station_name === qBoard) : -1;
      const dIdx = qDest ? tr.stops.findIndex((s) => s.station_name === qDest) : -1;
      if (bIdx >= 0 && dIdx > bIdx) {
        setBoardingStation(tr.stops[bIdx].station_name);
        setDestinationStation(tr.stops[dIdx].station_name);
      } else {
        setBoardingStation(tr.stops[0].station_name);
        setDestinationStation(tr.stops[tr.stops.length - 1].station_name);
      }
    } else {
      setBoardingStation(tr.source);
      setDestinationStation(tr.destination);
    }
  }, [trainId, trains]);

  // Fetch live per-seat coach allocation from backend (zero random/mock seats)
  useEffect(() => {
    if (!trainId || !journeyDate || !travelClass) return;
    if (!validateBookingDate(journeyDate, bounds).valid) return;
    let active = true;
    setLoadingSeats(true);
    trainAPI
      .getSeats(trainId, {
        date: journeyDate,
        class: travelClass,
        ...(boardingStation ? { boarding: boardingStation } : {}),
        ...(destinationStation ? { destination: destinationStation } : {}),
      })
      .then((res) => {
        if (active) setSeatData(res.data || null);
      })
      .catch(() => {
        if (active) setSeatData(null);
      })
      .finally(() => {
        if (active) setLoadingSeats(false);
      });
    return () => {
      active = false;
    };
  }, [trainId, travelClass, journeyDate, boardingStation, destinationStation, bounds]);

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

  const updatePassenger = (rowId, field, value) => {
    setPassengers((prev) => prev.map((p) => (p.id === rowId ? { ...p, [field]: value } : p)));
  };

  const addPassenger = () => {
    if (passengers.length >= MAX_PASSENGERS) return;
    setPassengers((prev) => [...prev, createPassengerRow()]);
  };

  const removePassenger = (rowId) => {
    if (passengers.length <= 1) return;
    setPassengers((prev) => prev.filter((p) => p.id !== rowId));
    setSelectedSeats((prev) => prev.slice(0, Math.max(0, passengers.length - 1)));
  };

  const handleSyncBerthPreferences = (berths, seatNums = []) => {
    setSelectedSeatNumbers(seatNums);
    setPassengers((prev) =>
      prev.map((p, idx) =>
        berths[idx] ? { ...p, berth_preference: berths[idx] } : p
      )
    );
  };

  const selectedTrain = trains.find((t) => String(t.id) === String(trainId));
  const selectedClass = selectedTrain?.classes?.find((c) => c.code === travelClass);
  const classAvailable = seatData ? Number(seatData.available_seats ?? 0) : (selectedClass ? selectedClass.available : selectedTrain?.available_seats ?? 0);
  const classCapacity = seatData ? Number(seatData.total_capacity ?? 4) : (selectedClass ? selectedClass.capacity : selectedTrain?.total_seats ?? 4);
  const classRacAvailable = seatData ? Number(seatData.rac_available ?? 0) : (selectedClass ? selectedClass.rac_available ?? 0 : 0);
  const classWaiting = seatData ? Number(seatData.waiting_count ?? 0) : (selectedClass ? selectedClass.waiting : selectedTrain?.waiting_count ?? 0);
  const classFare = seatData?.segment_fare ? Number(seatData.segment_fare) : (selectedClass ? selectedClass.fare : selectedTrain?.fare ?? 0);
  const passengerCount = passengers.length;
  const totalFare = classFare * passengerCount;

  const expectedConfirmed =
    bookingPreference === 'all_or_waitlist' && classAvailable < passengerCount
      ? 0
      : Math.min(classAvailable, passengerCount);
  const expectedRac = Math.min(classRacAvailable, passengerCount - expectedConfirmed);
  const expectedWaitlisted = passengerCount - expectedConfirmed - expectedRac;

  const validateStepOne = () => {
    const check = validateBookingDate(journeyDate, bounds);
    if (!check.valid) {
      setDateAlert(check);
      return false;
    }
    if (!trainId) {
      setError('Please select a train to continue.');
      return false;
    }
    setError('');
    return true;
  };

  const validatePassengers = () => {
    const seen = new Set();
    for (let i = 0; i < passengers.length; i += 1) {
      const p = passengers[i];
      const name = (p.name || '').trim();
      const ageNum = Number(p.age);
      if (name.length < 2) {
        setError(`Passenger #${i + 1}: Name must be at least 2 characters.`);
        return false;
      }
      if (!Number.isInteger(ageNum) || ageNum < 1 || ageNum > 120) {
        setError(`Passenger #${i + 1}: Age must be between 1 and 120.`);
        return false;
      }
      if (!GENDER_OPTIONS.includes(p.gender)) {
        setError(`Passenger #${i + 1}: Please select a gender.`);
        return false;
      }
      const key = `${name.toLowerCase()}|${ageNum}`;
      if (seen.has(key)) {
        setError(`Duplicate passenger entry for ${name} (age ${ageNum}).`);
        return false;
      }
      seen.add(key);
    }
    setError('');
    return true;
  };

  const goToStep = (next) => {
    if (next <= step) {
      setError('');
      setStep(next);
      return;
    }
    if (step === 1 && !validateStepOne()) return;
    if (next >= 3 && !validatePassengers()) return;
    setError('');
    setStep(next);
  };

  const verifyPaymentOrder = async ({ order_id, payment_id, signature }) => {
    setVerifying(true);
    setPaymentError('');
    setError('');
    try {
      const res = await paymentAPI.verify({ order_id, payment_id, signature });
      const list = res.data?.passengers || (res.data?.booking ? [res.data.booking] : []);
      setReceipt(res.data.booking);
      setReceiptPassengers(list);
      setReceiptSummary(res.data.summary || null);
      setReceiptMessage(res.data.message || '');
      setCheckoutSession(null);
      toast.success(
        `Group PNR ${res.data?.booking?.group_pnr || res.data?.booking?.pnr} confirmed!`,
        'Reservation Complete'
      );
      window.dispatchEvent(new CustomEvent('railconnect:availability-changed'));
      await fetchTrains(journeyDate);
    } catch (err) {
      const msg = extractErrorMessage(err, 'Reservation confirmation failed.');
      setPaymentError(msg);
      setError(msg);
      toast.error(msg, 'Confirmation Failed');
    } finally {
      setVerifying(false);
    }
  };

  const handleConfirmBooking = async () => {
    if (submitting || verifying) return;
    if (!validateStepOne() || !validatePassengers()) return;

    const cleanedPassengers = passengers.map((p, idx) => ({
      name: p.name.trim(),
      age: Number(p.age),
      gender: p.gender,
      berth_preference: p.berth_preference || 'No Preference',
      ...(selectedSeatNumbers[idx] > 0 ? { preferred_seat_number: selectedSeatNumbers[idx] } : {}),
    }));

    setSubmitting(true);
    setError('');
    setPaymentError('');
    try {
      if (paymentMode === 'direct') {
        const res = await bookingAPI.create({
          train_id: Number(trainId),
          journey_date: journeyDate,
          travel_class: travelClass,
          booking_preference: bookingPreference,
          ...(boardingStation ? { boarding_station: boardingStation } : {}),
          ...(destinationStation ? { destination_station: destinationStation } : {}),
          passengers: cleanedPassengers,
        });
        const list = res.data?.passengers || (res.data?.booking ? [res.data.booking] : []);
        setReceipt(res.data.booking);
        setReceiptPassengers(list);
        setReceiptSummary(res.data.summary || null);
        setReceiptMessage(res.data.message || '');
        toast.success(
          `Group PNR ${res.data?.booking?.group_pnr || res.data?.booking?.pnr} confirmed!`,
          'Reservation Complete'
        );
        window.dispatchEvent(new CustomEvent('railconnect:availability-changed'));
        await fetchTrains(journeyDate);
        return;
      }

      const res = await paymentAPI.createOrder({
        train_id: Number(trainId),
        journey_date: journeyDate,
        travel_class: travelClass,
        booking_preference: bookingPreference,
        ...(boardingStation ? { boarding_station: boardingStation } : {}),
        ...(destinationStation ? { destination_station: destinationStation } : {}),
        passengers: cleanedPassengers,
      });

      setCheckoutSession(res.data);
    } catch (err) {
      const msg = extractErrorMessage(err, 'Unable to initialize payment checkout.');
      if (msg.toLowerCase().includes('past date') || msg.toLowerCase().includes('60 days')) {
        setDateAlert({
          valid: false,
          reason: msg.toLowerCase().includes('past') ? 'past' : 'beyond_window',
          title: msg.toLowerCase().includes('past')
            ? 'Past Date Not Allowed'
            : 'Beyond 60-Day Booking Window',
          message: msg,
          minDate: bounds.minDate,
          maxDate: bounds.maxDate,
        });
      } else {
        setError(msg);
        toast.error(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const groupStatus = receiptSummary?.group_status || receipt?.status || 'Confirmed';

  return (
    <DashboardLayout
      title="Book Ticket"
      subtitle="Reserve 1–6 passengers under one Group PNR with interactive coach preferences"
      backTo="/search-trains"
    >
      {/* Confirmation Receipt Screen */}
      {receipt ? (
        <div className="max-w-3xl mx-auto bg-white border border-slate-200 rounded-3xl p-6 sm:p-10 shadow-sm space-y-6">
          <div className="flex items-start gap-4 pb-5 border-b border-slate-100">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 ${
                groupStatus === 'Confirmed'
                  ? 'bg-emerald-50 text-emerald-700'
                  : 'bg-orange-50 text-[#C2410C]'
              }`}
            >
              {groupStatus === 'Confirmed' ? (
                <CheckCircle2 className="w-6 h-6" />
              ) : (
                <Clock className="w-6 h-6" />
              )}
            </div>
            <div>
              <h2 className="font-display text-2xl font-extrabold text-[#142B4A]">
                Booking {groupStatus}
              </h2>
              <p className="text-sm text-[#5B6B7F] mt-1">
                {receiptMessage || 'Payment verified, records persisted, and Group PNR issued.'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 bg-[#F4F6F9] border border-slate-100 rounded-2xl p-5">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#5B6B7F]">Group PNR</p>
              <p className="font-mono text-base font-bold text-[#142B4A] mt-1">
                {receipt.group_pnr || receipt.pnr}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#5B6B7F]">Train</p>
              <p className="text-sm font-bold text-[#142B4A] mt-1 truncate">
                {receipt.train_number} · {receipt.train_name}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#5B6B7F]">Class / Date</p>
              <p className="text-sm font-bold text-[#142B4A] tabular-nums mt-1">
                {receipt.travel_class} · {receipt.journey_date}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#5B6B7F]">Total Fare</p>
              <p className="text-lg font-extrabold text-[#142B4A] tabular-nums mt-0.5">
                &#8377;{receiptSummary?.total_fare || receipt.fare_paid || receipt.fare}
              </p>
            </div>
          </div>

          <div className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#5B6B7F]">
              Allocated Passengers ({receiptPassengers.length})
            </h3>
            {receiptPassengers.map((p, idx) => (
              <div
                key={p.pnr}
                className="p-4 rounded-xl bg-white border border-slate-200 flex items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold text-[#142B4A] truncate">
                    {idx + 1}. {p.passenger_name}{' '}
                    <span className="font-normal text-[#5B6B7F] text-xs">
                      ({p.passenger_age}y, {p.gender})
                    </span>
                  </p>
                  <p className="font-mono text-xs text-[#5B6B7F] mt-0.5">
                    {p.pnr}
                    {p.berth_preference && p.berth_preference !== 'No Preference'
                      ? ` · Pref: ${p.berth_preference}`
                      : ''}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p
                    className={`font-mono text-sm font-bold tabular-nums ${
                      p.status === 'Confirmed' ? 'text-emerald-700' : 'text-[#C2410C]'
                    }`}
                  >
                    {p.status === 'Confirmed'
                      ? `${p.travel_class}-${p.seat_number}${p.berth_type ? ` (${p.berth_type})` : ''}`
                      : p.wl_label || `WL${p.waiting_position}`}
                  </p>
                  <p className="text-xs text-[#5B6B7F]">{p.status}</p>
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-3 pt-2">
            <button
              type="button"
              onClick={() =>
                downloadGroupTicketPdf(receiptPassengers, {
                  groupPnr: receipt.group_pnr || receipt.pnr,
                })
              }
              className="rc-btn-sheen flex-1 inline-flex items-center justify-center gap-2 py-3 px-5 text-sm font-semibold text-white bg-[#F28C38] hover:bg-[#DF7B27] rounded-xl"
            >
              <Download className="w-4 h-4" />
              <span>Download Group Ticket PDF</span>
            </button>
            <Link
              to="/my-bookings"
              className="inline-flex items-center justify-center px-5 py-3 text-sm font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-xl"
            >
              View My Bookings
            </Link>
            <button
              type="button"
              onClick={() => {
                setReceipt(null);
                setReceiptPassengers([]);
                setStep(1);
              }}
              className="inline-flex items-center justify-center px-5 py-3 text-sm font-semibold text-[#142B4A] border border-slate-300 hover:bg-[#F4F6F9] rounded-xl"
            >
              Book Another
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* 4-Step Horizontal Progress Indicator */}
          <nav
            aria-label="Booking progress"
            className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs"
          >
            <ol className="grid grid-cols-4 gap-2 sm:gap-4">
              {STEPS.map((s) => {
                const isDone = s.id < step;
                const isCurrent = s.id === step;
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      onClick={() => goToStep(s.id)}
                      className="w-full flex items-center gap-2.5 text-left group"
                    >
                      <span
                        className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold shrink-0 transition-colors ${
                          isDone
                            ? 'bg-emerald-600 text-white'
                            : isCurrent
                              ? 'bg-[#142B4A] text-white ring-4 ring-[#142B4A]/15'
                              : 'bg-[#F4F6F9] text-[#5B6B7F] border border-slate-200'
                        }`}
                      >
                        {isDone ? <Check className="w-4 h-4" /> : s.id}
                      </span>
                      <div className="min-w-0 hidden sm:block">
                        <p className={`text-xs font-bold truncate ${isCurrent ? 'text-[#142B4A]' : isDone ? 'text-emerald-700' : 'text-[#5B6B7F]'}`}>
                          {s.title}
                        </p>
                      </div>
                      <span className={`text-[11px] font-semibold sm:hidden truncate ${isCurrent ? 'text-[#142B4A]' : 'text-[#5B6B7F]'}`}>
                        {s.short}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          {error && (
            <div className="p-4 text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Main Step Content */}
            <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs">
              {/* STEP 1: SELECT TRAIN */}
              {step === 1 && (
                <div className="space-y-6">
                  <div>
                    <h2 className="font-display text-xl font-extrabold text-[#142B4A]">
                      1. Select Train, Date &amp; Class
                    </h2>
                    <p className="text-xs text-[#5B6B7F] mt-1">
                      Internal RailConnect catalogue schedules open for the next {bounds.windowDays} days ({bounds.minDate} to {bounds.maxDate}).
                    </p>
                  </div>

                  <div>
                    <label htmlFor="book-train" className="block text-xs font-semibold text-[#1A2433] mb-1.5">
                      Train Route
                    </label>
                    <select
                      id="book-train"
                      disabled={loadingTrains}
                      value={trainId}
                      onChange={(e) => setTrainId(e.target.value)}
                      className="w-full px-3.5 py-3 text-sm bg-[#F4F6F9] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B] focus:bg-white"
                    >
                      {trains.map((t) => (
                        <option key={t.id} value={t.id}>
                          #{t.train_number} · {t.train_name} ({t.source} → {t.destination})
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label htmlFor="book-date" className="block text-xs font-semibold text-[#1A2433]">
                        Journey Date
                      </label>
                      {journeyDate && (
                        <span className="text-[11px] font-semibold text-[#24476B] tabular-nums">
                          {formatDisplayDate(journeyDate)}
                        </span>
                      )}
                    </div>
                    <input
                      id="book-date"
                      type="date"
                      min={bounds.minDate}
                      max={bounds.maxDate}
                      required
                      value={journeyDate}
                      onChange={(e) => handleDateChange(e.target.value)}
                      onBlur={handleDateBlur}
                      className="w-full px-3.5 py-3 text-sm bg-[#F4F6F9] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B] focus:bg-white tabular-nums"
                    />
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      {[
                        { label: 'Today', offset: 0 },
                        { label: 'Tomorrow', offset: 1 },
                        { label: '+2 Days', offset: 2 },
                        { label: '+7 Days', offset: 7 },
                        { label: '+30 Days', offset: 30 },
                      ].map((opt) => {
                        const dVal = getOffsetDateISO(opt.offset);
                        const active = journeyDate === dVal;
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() => handleDateChange(dVal)}
                            className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border transition-colors ${
                              active
                                ? 'bg-[#142B4A] text-white border-[#142B4A]'
                                : 'bg-[#F4F6F9] text-[#1A2433] border-slate-200 hover:border-[#24476B] hover:bg-white'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                    {selectedTrain && (() => {
                      const dayOffset = getOvernightDayOffset(selectedTrain.departure_time, selectedTrain.arrival_time, selectedTrain.duration);
                      if (dayOffset <= 0) return null;
                      return (
                        <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
                          <Clock className="w-3.5 h-3.5" />
                          Overnight journey: arrives +{dayOffset} {dayOffset === 1 ? 'day' : 'days'} ({selectedTrain.arrival_time})
                        </p>
                      );
                    })()}
                  </div>

                  {/* Segment-based Boarding & Destination selectors from RouteLinkedList */}
                  {selectedTrain?.stops?.length >= 2 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="book-boarding" className="block text-xs font-semibold text-[#1A2433] mb-1.5">
                          Boarding Station (Route Segment)
                        </label>
                        <select
                          id="book-boarding"
                          value={boardingStation}
                          onChange={(e) => setBoardingStation(e.target.value)}
                          className="w-full px-3.5 py-3 text-sm bg-[#F4F6F9] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B] focus:bg-white"
                        >
                          {selectedTrain.stops.slice(0, -1).map((st) => (
                            <option key={st.station_id} value={st.station_name}>
                              {st.station_name} ({st.station_code}) · {st.distance_km} km
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="book-dest" className="block text-xs font-semibold text-[#1A2433] mb-1.5">
                          Destination Station (Route Segment)
                        </label>
                        <select
                          id="book-dest"
                          value={destinationStation}
                          onChange={(e) => setDestinationStation(e.target.value)}
                          className="w-full px-3.5 py-3 text-sm bg-[#F4F6F9] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B] focus:bg-white"
                        >
                          {selectedTrain.stops
                            .filter((st, idx) => {
                              const bIdx = selectedTrain.stops.findIndex((s) => s.station_name === boardingStation);
                              return idx > (bIdx >= 0 ? bIdx : 0);
                            })
                            .map((st) => (
                              <option key={st.station_id} value={st.station_name}>
                                {st.station_name} ({st.station_code}) · {st.distance_km} km
                              </option>
                            ))}
                        </select>
                      </div>
                    </div>
                  )}

                  {selectedTrain?.classes?.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-[#1A2433] mb-2.5">Travel Class</p>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        {selectedTrain.classes.map((cls) => {
                          const active = cls.code === travelClass;
                          return (
                            <button
                              key={cls.code}
                              type="button"
                              onClick={() => setTravelClass(cls.code)}
                              className={`text-left p-4 rounded-xl border transition-all ${
                                active
                                  ? 'bg-[#142B4A] text-white border-[#142B4A] shadow-sm ring-2 ring-[#F28C38]/50'
                                  : 'bg-[#F4F6F9] text-[#1A2433] border-slate-200 hover:border-[#24476B] hover:bg-white'
                              }`}
                            >
                              <div className="flex items-center justify-between text-xs font-bold">
                                <span className="font-mono">{cls.code}</span>
                                <span className="tabular-nums">&#8377;{cls.fare}</span>
                              </div>
                              <p className={`text-[11px] mt-1 truncate ${active ? 'text-slate-200' : 'text-[#5B6B7F]'}`}>
                                {cls.label}
                              </p>
                              <p className={`text-[11px] font-semibold mt-2 tabular-nums ${active ? 'text-[#F8B982]' : cls.available > 0 ? 'text-emerald-700' : 'text-[#C2410C]'}`}>
                                {cls.available > 0 ? `${cls.available} open` : `WL (${cls.waiting})`}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="pt-4 border-t border-slate-100 flex justify-end">
                    <button
                      type="button"
                      onClick={() => goToStep(2)}
                      className="rc-btn-sheen inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-xl"
                    >
                      <span>Continue to Passengers</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 2: PASSENGER DETAILS */}
              {step === 2 && (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display text-xl font-extrabold text-[#142B4A]">
                        2. Passenger Details
                      </h2>
                      <p className="text-xs text-[#5B6B7F] mt-1">
                        Add 1 to {MAX_PASSENGERS} passengers under one Group PNR.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={passengers.length >= MAX_PASSENGERS}
                      onClick={addPassenger}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#142B4A] bg-[#F4F6F9] hover:bg-[#E7ECF3] border border-slate-200 disabled:opacity-45 rounded-xl transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5 text-[#F28C38]" />
                      <span>Add Passenger ({passengers.length}/{MAX_PASSENGERS})</span>
                    </button>
                  </div>

                  <div className="space-y-3.5">
                    {passengers.map((p, idx) => (
                      <div
                        key={p.id}
                        className="p-4 sm:p-5 rounded-2xl bg-[#F4F6F9] border border-slate-200 space-y-3"
                      >
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-2 text-xs font-bold text-[#142B4A]">
                            <Users className="w-3.5 h-3.5 text-[#24476B]" />
                            Passenger {idx + 1}
                          </span>
                          {passengers.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removePassenger(p.id)}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 hover:underline"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Remove</span>
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                          <div className="sm:col-span-5">
                            <label htmlFor={`pax-name-${p.id}`} className="block text-[11px] font-semibold text-[#5B6B7F] mb-1">
                              Full Name
                            </label>
                            <input
                              id={`pax-name-${p.id}`}
                              type="text"
                              required
                              placeholder="Enter full name"
                              value={p.name}
                              onChange={(e) => updatePassenger(p.id, 'name', e.target.value)}
                              className="w-full px-3 py-2.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B]"
                            />
                          </div>

                          <div className="sm:col-span-2">
                            <label htmlFor={`pax-age-${p.id}`} className="block text-[11px] font-semibold text-[#5B6B7F] mb-1">
                              Age
                            </label>
                            <input
                              id={`pax-age-${p.id}`}
                              type="number"
                              min={1}
                              max={120}
                              required
                              value={p.age}
                              onChange={(e) => updatePassenger(p.id, 'age', e.target.value)}
                              className="w-full px-2.5 py-2.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B] tabular-nums"
                            />
                          </div>

                          <div className="sm:col-span-2">
                            <label htmlFor={`pax-gender-${p.id}`} className="block text-[11px] font-semibold text-[#5B6B7F] mb-1">
                              Gender
                            </label>
                            <select
                              id={`pax-gender-${p.id}`}
                              value={p.gender}
                              onChange={(e) => updatePassenger(p.id, 'gender', e.target.value)}
                              className="w-full px-2 py-2.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B]"
                            >
                              {GENDER_OPTIONS.map((g) => (
                                <option key={g} value={g}>{g}</option>
                              ))}
                            </select>
                          </div>

                          <div className="sm:col-span-3">
                            <label htmlFor={`pax-berth-${p.id}`} className="block text-[11px] font-semibold text-[#5B6B7F] mb-1">
                              Berth Preference
                            </label>
                            <select
                              id={`pax-berth-${p.id}`}
                              value={p.berth_preference}
                              onChange={(e) => updatePassenger(p.id, 'berth_preference', e.target.value)}
                              className="w-full px-2 py-2.5 text-sm bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B]"
                            >
                              {BERTH_OPTIONS.map((b) => (
                                <option key={b} value={b}>{b}</option>
                              ))}
                            </select>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => goToStep(1)}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-[#5B6B7F] hover:text-[#142B4A] hover:bg-[#F4F6F9] rounded-xl"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>Back</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => goToStep(3)}
                      className="rc-btn-sheen inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-xl"
                    >
                      <span>Select Preferred Seats</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 3: SEAT SELECTION */}
              {step === 3 && (
                <div className="space-y-6">
                  <div>
                    <h2 className="font-display text-xl font-extrabold text-[#142B4A]">
                      3. Coach &amp; Seat Selection
                    </h2>
                    <p className="text-xs text-[#5B6B7F] mt-1">
                      Preview live occupancy and pick preferred seats/berths for your group.
                    </p>
                  </div>

                  <CoachSeatSelector
                    travelClass={travelClass}
                    totalCapacity={classCapacity}
                    availableCount={classAvailable}
                    seatData={seatData}
                    loadingSeats={loadingSeats}
                    passengerCount={passengerCount}
                    selectedSeats={selectedSeats}
                    onChangeSelectedSeats={setSelectedSeats}
                    onSyncBerthPreferences={handleSyncBerthPreferences}
                  />

                  {passengers.length > 1 && (
                    <div className="p-4 rounded-2xl bg-[#F4F6F9] border border-slate-200 space-y-2.5">
                      <p className="text-xs font-bold text-[#142B4A]">
                        Group Allocation Preference (if fewer than {passengers.length} seats open)
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <button
                          type="button"
                          onClick={() => setBookingPreference('partial')}
                          className={`text-left p-3.5 rounded-xl border text-xs transition-all ${
                            bookingPreference === 'partial'
                              ? 'bg-[#142B4A] text-white border-[#142B4A]'
                              : 'bg-white text-[#1A2433] border-slate-200 hover:border-[#24476B]'
                          }`}
                        >
                          <p className="font-bold">Allow Partial Confirmation</p>
                          <p className={`mt-1 text-[11px] ${bookingPreference === 'partial' ? 'text-slate-200' : 'text-[#5B6B7F]'}`}>
                            Confirm available seats immediately; queue remaining passengers in FIFO waitlist.
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => setBookingPreference('all_or_waitlist')}
                          className={`text-left p-3.5 rounded-xl border text-xs transition-all ${
                            bookingPreference === 'all_or_waitlist'
                              ? 'bg-[#142B4A] text-white border-[#142B4A]'
                              : 'bg-white text-[#1A2433] border-slate-200 hover:border-[#24476B]'
                          }`}
                        >
                          <p className="font-bold">Group Waitlist Together</p>
                          <p className={`mt-1 text-[11px] ${bookingPreference === 'all_or_waitlist' ? 'text-slate-200' : 'text-[#5B6B7F]'}`}>
                            Confirm all passengers together, otherwise place the full group on waitlist.
                          </p>
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => goToStep(2)}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-[#5B6B7F] hover:text-[#142B4A] hover:bg-[#F4F6F9] rounded-xl"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>Back</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => goToStep(4)}
                      className="rc-btn-sheen inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-xl"
                    >
                      <span>Review &amp; Confirm</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}

              {/* STEP 4: REVIEW & CONFIRM */}
              {step === 4 && (
                <div className="space-y-6">
                  <div>
                    <h2 className="font-display text-xl font-extrabold text-[#142B4A]">
                      4. Review &amp; Confirm Booking
                    </h2>
                    <p className="text-xs text-[#5B6B7F] mt-1">
                      Verify journey and passenger details before completing payment.
                    </p>
                  </div>

                  {selectedTrain && (
                    <div className="p-5 rounded-2xl bg-[#F4F6F9] border border-slate-200 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <p className="font-mono text-xs font-bold text-[#24476B]">
                          #{selectedTrain.train_number} · Class {travelClass}
                        </p>
                        <p className="font-display text-lg font-extrabold text-[#142B4A] mt-0.5">
                          {selectedTrain.train_name}
                        </p>
                        <p className="text-xs text-[#5B6B7F] mt-1 tabular-nums">
                          {selectedTrain.source} ({selectedTrain.departure_time}) &rarr;{' '}
                          {selectedTrain.destination} ({selectedTrain.arrival_time}) · {journeyDate}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-[#5B6B7F]">Expected Outcome</p>
                        <p className={`text-sm font-bold mt-0.5 ${expectedWaitlisted === 0 ? 'text-emerald-700' : expectedConfirmed > 0 ? 'text-[#B45309]' : 'text-[#C2410C]'}`}>
                          {expectedWaitlisted === 0
                            ? `${expectedConfirmed} Confirmed`
                            : expectedConfirmed > 0
                              ? `${expectedConfirmed} Confirmed · ${expectedWaitlisted} WL`
                              : `All ${expectedWaitlisted} WL (from WL${classWaiting + 1})`}
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2.5">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#5B6B7F]">
                      Passengers ({passengers.length})
                    </h3>
                    {passengers.map((p, idx) => (
                      <div
                        key={p.id}
                        className="p-3.5 rounded-xl border border-slate-200 flex items-center justify-between gap-3 text-sm"
                      >
                        <div>
                          <p className="font-semibold text-[#142B4A]">
                            {idx + 1}. {p.name}
                          </p>
                          <p className="text-xs text-[#5B6B7F]">
                            {p.age} yrs · {p.gender} · Pref: {p.berth_preference}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="font-mono text-xs font-bold text-[#24476B]">
                            {selectedSeats[idx] ? `Pref ${selectedSeats[idx]}` : 'Auto-assign'}
                          </p>
                          <p className="text-[11px] text-[#5B6B7F] tabular-nums">&#8377;{classFare}</p>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="p-4 rounded-2xl bg-[#142B4A] text-white flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <p className="text-xs text-slate-300">Total Fare ({passengerCount} pax × &#8377;{classFare})</p>
                      <p className="font-display text-2xl font-extrabold tabular-nums mt-0.5">
                        &#8377;{totalFare}
                      </p>
                    </div>
                    <div className="text-right text-xs text-slate-300 flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-[#F8B982]" />
                      <span>Simulated Checkout · Academic System</span>
                    </div>
                  </div>

                  <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => goToStep(3)}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-[#5B6B7F] hover:text-[#142B4A] hover:bg-[#F4F6F9] rounded-xl"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>Back</span>
                    </button>
                    <button
                      type="button"
                      disabled={submitting || verifying}
                      onClick={handleConfirmBooking}
                      className="rc-btn-sheen inline-flex items-center justify-center gap-2 px-7 py-3.5 text-sm font-bold text-white bg-[#F28C38] hover:bg-[#DF7B27] disabled:opacity-60 rounded-xl shadow-sm"
                    >
                      <CreditCard className="w-4 h-4" />
                      <span>
                        {submitting ? 'Preparing Reservation...' : 'Confirm Reservation'}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Sticky Group Booking Summary Sidebar */}
            <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-6 shadow-xs lg:sticky lg:top-24 space-y-5">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#F28C38]">
                  Booking Summary
                </p>
                <h3 className="font-display text-lg font-extrabold text-[#142B4A] mt-1">
                  {selectedTrain ? selectedTrain.train_name : 'Select a train'}
                </h3>
                {selectedTrain && (
                  <p className="text-xs text-[#5B6B7F] mt-0.5 tabular-nums">
                    #{selectedTrain.train_number} · {selectedTrain.source_code} &rarr; {selectedTrain.destination_code}
                  </p>
                )}
              </div>

              <dl className="divide-y divide-slate-100 text-xs">
                <div className="py-2.5 flex justify-between gap-2">
                  <dt className="text-[#5B6B7F]">Journey Date</dt>
                  <dd className="font-semibold text-[#142B4A] tabular-nums">{journeyDate}</dd>
                </div>
                <div className="py-2.5 flex justify-between gap-2">
                  <dt className="text-[#5B6B7F]">Travel Class</dt>
                  <dd className="font-mono font-bold text-[#142B4A]">{travelClass}</dd>
                </div>
                <div className="py-2.5 flex justify-between gap-2">
                  <dt className="text-[#5B6B7F]">Passengers</dt>
                  <dd className="font-semibold text-[#142B4A] tabular-nums">
                    {passengerCount} / {MAX_PASSENGERS}
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between gap-2">
                  <dt className="text-[#5B6B7F]">Availability</dt>
                  <dd className={`font-semibold tabular-nums ${classAvailable > 0 ? 'text-emerald-700' : 'text-[#C2410C]'}`}>
                    {classAvailable > 0 ? `${classAvailable} open` : `WL (${classWaiting} queued)`}
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between gap-2">
                  <dt className="text-[#5B6B7F]">Selected Prefs</dt>
                  <dd className="font-mono text-[#24476B] text-right">
                    {selectedSeats.length > 0 ? selectedSeats.join(', ') : 'Auto-assign'}
                  </dd>
                </div>
                <div className="py-3 flex justify-between items-baseline gap-2">
                  <dt className="text-sm font-bold text-[#142B4A]">Total Fare</dt>
                  <dd className="font-display text-xl font-extrabold text-[#142B4A] tabular-nums">
                    &#8377;{totalFare}
                  </dd>
                </div>
              </dl>

              <div className="p-3.5 rounded-xl bg-[#F4F6F9] text-[11px] text-[#5B6B7F] leading-relaxed">
                Group tickets share one PNR with individual seat numbers. Cancel any single passenger or the full group anytime from My Bookings.
              </div>
            </aside>
          </div>
        </div>
      )}

      <DateLimitModal
        alertInfo={dateAlert}
        onClose={() => setDateAlert(null)}
        onUseValidDate={() => {
          setJourneyDate(tomorrowDate);
          setDateAlert(null);
        }}
      />

      <PaymentCheckoutModal
        session={checkoutSession}
        processing={verifying}
        error={paymentError}
        onCancel={() => {
          setCheckoutSession(null);
          setPaymentError('');
        }}
        onConfirm={() => {
          if (!checkoutSession) return;
          verifyPaymentOrder({
            order_id: checkoutSession.order.order_id,
            payment_id: checkoutSession.simulated_payment_id,
            signature: checkoutSession.simulated_signature,
          });
        }}
      />
    </DashboardLayout>
  );
}
