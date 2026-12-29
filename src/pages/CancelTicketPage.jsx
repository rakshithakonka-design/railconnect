import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Search, XCircle } from 'lucide-react';
import DashboardLayout from '../layouts/DashboardLayout';
import { useToast } from '../components/ToastProvider';
import { bookingAPI, extractErrorMessage } from '../services/api';

export default function CancelTicketPage() {
  const { showToast } = useToast();
  const [searchParams] = useSearchParams();
  const [pnrInput, setPnrInput] = useState(searchParams.get('pnr') || '');
  const [activeBookings, setActiveBookings] = useState([]);
  const [booking, setBooking] = useState(null);
  const [groupPassengers, setGroupPassengers] = useState([]);
  const [confirmMode, setConfirmMode] = useState(''); // '' | 'single' | 'group'

  const [searching, setSearching] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  const loadActiveBookings = async () => {
    try {
      const res = await bookingAPI.list();
      const active = (res.data?.bookings || []).filter((b) => b.status !== 'Cancelled');
      setActiveBookings(active);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadActiveBookings();
    const initialPnr = searchParams.get('pnr');
    if (initialPnr) {
      lookupPnr(initialPnr);
    }
  }, []);

  const lookupPnr = async (targetPnr) => {
    const clean = (targetPnr || '').trim().toUpperCase();
    if (!clean) {
      setError('Please enter a valid PNR or Group PNR.');
      return;
    }
    setSearching(true);
    setError('');
    setResult(null);
    setConfirmMode('');
    try {
      const res = await bookingAPI.getByPnr(clean);
      setBooking(res.data.booking);
      setGroupPassengers(res.data.group_passengers || [res.data.booking]);
    } catch (err) {
      setBooking(null);
      setGroupPassengers([]);
      setError(extractErrorMessage(err, `PNR ${clean} could not be found.`));
    } finally {
      setSearching(false);
    }
  };

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    lookupPnr(pnrInput);
  };

  const handleCancelSingle = async (targetPnr) => {
    if (cancelling) return;
    setCancelling(true);
    setError('');
    try {
      const res = await bookingAPI.cancel(targetPnr);
      setResult({
        title: `Ticket ${res.data.cancelled_booking.pnr} Cancelled`,
        message: res.data.message,
        promotedList: res.data.promoted_booking ? [res.data.promoted_booking] : [],
      });
      setBooking(res.data.cancelled_booking);
      setGroupPassengers((prev) =>
        prev.map((p) =>
          p.pnr === res.data.cancelled_booking.pnr ? res.data.cancelled_booking : p
        )
      );
      setConfirmMode('');
      showToast(`Ticket ${res.data.cancelled_booking.pnr} cancelled.`, 'success');
      window.dispatchEvent(new CustomEvent('railconnect:availability-changed'));
      await loadActiveBookings();
    } catch (err) {
      const msg = extractErrorMessage(err, 'Ticket cancellation failed.');
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setCancelling(false);
    }
  };

  const handleCancelGroup = async () => {
    if (!booking || cancelling) return;
    const gpnr = booking.group_pnr || booking.pnr;
    setCancelling(true);
    setError('');
    try {
      const res = await bookingAPI.cancelGroup(gpnr);
      const cancelledMap = new Map(
        (res.data.cancelled_bookings || []).map((c) => [c.pnr, c])
      );
      setResult({
        title: `Group PNR ${gpnr} Cancelled (${res.data.cancelled_count} ticket(s))`,
        message: res.data.message,
        promotedList: res.data.promoted_bookings || [],
      });
      setGroupPassengers((prev) => prev.map((p) => cancelledMap.get(p.pnr) || p));
      if (cancelledMap.has(booking.pnr)) {
        setBooking(cancelledMap.get(booking.pnr));
      }
      setConfirmMode('');
      showToast(`Group PNR ${gpnr} cancelled (${res.data.cancelled_count} ticket(s)).`, 'success');
      window.dispatchEvent(new CustomEvent('railconnect:availability-changed'));
      await loadActiveBookings();
    } catch (err) {
      const msg = extractErrorMessage(err, 'Group cancellation failed.');
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setCancelling(false);
    }
  };

  const activeGroupCount = groupPassengers.filter((p) => p.status !== 'Cancelled').length;
  const isGroup = groupPassengers.length > 1;
  const groupPnr = booking?.group_pnr || booking?.pnr;

  return (
    <DashboardLayout
      title="Cancel Ticket"
      subtitle="Cancel an individual passenger or an entire group booking and release seats for waiting passengers"
    >
      <div className="max-w-3xl space-y-6">
        {/* Search by PNR */}
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
          <h2 className="font-display text-base font-extrabold text-[#142B4A]">
            Find Booking by PNR or Group PNR
          </h2>

          <form onSubmit={handleSearchSubmit} className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-[#5B6B7F] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={pnrInput}
                onChange={(e) => setPnrInput(e.target.value.toUpperCase())}
                placeholder="Enter PNR or Group PNR (e.g. PNR1295101)"
                className="w-full pl-9 pr-3 py-2.5 text-sm font-mono bg-[#F4F6F9] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B] focus:bg-white"
              />
            </div>
            <button
              type="submit"
              disabled={searching}
              className="rc-btn-sheen px-5 py-2.5 text-sm font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] disabled:opacity-60 rounded-xl transition-colors whitespace-nowrap"
            >
              {searching ? 'Searching...' : 'Lookup PNR'}
            </button>
          </form>

          {activeBookings.length > 0 && (
            <div className="pt-2">
              <p className="text-xs text-[#5B6B7F] mb-2">Or select one of your active bookings:</p>
              <div className="flex flex-wrap gap-2">
                {activeBookings.slice(0, 8).map((b) => (
                  <button
                    key={b.pnr}
                    type="button"
                    onClick={() => {
                      setPnrInput(b.pnr);
                      lookupPnr(b.pnr);
                    }}
                    className="px-3 py-1.5 text-xs font-mono font-semibold bg-[#F4F6F9] hover:bg-[#E7ECF3] text-[#142B4A] border border-slate-200 rounded-lg transition-colors"
                  >
                    {b.pnr} ({b.status})
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {error && (
          <div className="p-4 text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl">
            {error}
          </div>
        )}

        {/* Cancellation + Waitlist Promotion Success Notification */}
        {result && (
          <div className="bg-[#EBF2F8] border border-[#24476B]/25 rounded-2xl p-6 space-y-3">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-[#142B4A] shrink-0 mt-0.5" />
              <div>
                <h3 className="font-display text-base font-bold text-[#142B4A]">
                  {result.title}
                </h3>
                <p className="text-sm text-[#1A2433] mt-1">{result.message}</p>
              </div>
            </div>

            {result.promotedList?.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-xl p-4 text-sm space-y-1.5">
                <p className="font-semibold text-[#142B4A]">
                  Automatic FIFO Waiting List Promotion ({result.promotedList.length})
                </p>
                {result.promotedList.map((pr) => (
                  <p key={pr.pnr} className="text-[#5B6B7F] text-xs">
                    <span className="font-mono font-semibold text-[#142B4A]">{pr.pnr}</span> (
                    {pr.passenger_name}) upgraded to{' '}
                    <strong className="text-emerald-700">
                      Confirmed · {pr.travel_class}-#{pr.seat_number}
                      {pr.berth_type ? ` (${pr.berth_type})` : ''}
                    </strong>
                    .
                  </p>
                ))}
              </div>
            )}

            <div className="flex gap-4 pt-1">
              <Link
                to="/confirmed-tickets"
                className="text-xs font-semibold text-[#142B4A] hover:text-[#F28C38] transition-colors"
              >
                View Confirmed Tickets
              </Link>
              <Link
                to="/waiting-list"
                className="text-xs font-semibold text-[#142B4A] hover:text-[#F28C38] transition-colors"
              >
                View Waiting List
              </Link>
            </div>
          </div>
        )}

        {/* Booking Details & Confirmation */}
        {booking && (
          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <p className="font-mono text-xs font-semibold text-[#24476B]">
                  {isGroup ? `Group PNR: ${groupPnr}` : booking.pnr}
                </p>
                <h3 className="font-display text-lg font-extrabold text-[#142B4A] mt-0.5">
                  {booking.passenger_name} ({booking.passenger_age} yrs)
                  {isGroup && (
                    <span className="text-sm font-normal text-[#5B6B7F] ml-2">
                      · {groupPassengers.length} passengers
                    </span>
                  )}
                </h3>
              </div>
              <span
                className={`text-sm font-bold ${
                  booking.status === 'Confirmed'
                    ? 'text-emerald-700'
                    : booking.status === 'Waiting'
                      ? 'text-[#D97706]'
                      : 'text-[#5B6B7F]'
                }`}
              >
                {booking.status}
              </span>
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <dt className="text-xs text-[#5B6B7F]">Train</dt>
                <dd className="font-medium text-[#1A2433] mt-0.5">
                  {booking.train_number} · {booking.train_name}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#5B6B7F]">Corridor</dt>
                <dd className="font-medium text-[#1A2433] mt-0.5">
                  {booking.source} &rarr; {booking.destination}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-[#5B6B7F]">Journey Date</dt>
                <dd className="tabular-nums text-[#1A2433] mt-0.5">{booking.journey_date}</dd>
              </div>
              <div>
                <dt className="text-xs text-[#5B6B7F]">Selected Passenger Allocation</dt>
                <dd className="tabular-nums font-semibold text-[#142B4A] mt-0.5">
                  {booking.status === 'Confirmed' && booking.seat_number
                    ? `${booking.travel_class || '3A'} · Seat #${booking.seat_number}${booking.berth_type ? ` (${booking.berth_type})` : ''}`
                    : booking.status === 'Waiting'
                      ? `${booking.travel_class || '3A'} · ${booking.wl_label || `WL${booking.waiting_position}`}`
                      : 'Cancelled'}
                </dd>
              </div>
            </dl>

            {/* Individual Passenger List for Group Bookings */}
            {isGroup && (
              <div className="pt-4 border-t border-slate-100 space-y-2.5">
                <p className="text-xs font-semibold text-[#142B4A]">
                  Passengers on Group PNR {groupPnr} ({activeGroupCount} active)
                </p>
                <div className="space-y-2">
                  {groupPassengers.map((member) => (
                    <div
                      key={member.pnr}
                      className="p-3.5 rounded-xl bg-[#F4F6F9] border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-[#1A2433]">
                          {member.passenger_name} ({member.passenger_age}y, {member.gender})
                        </p>
                        <p className="font-mono text-[11px] text-[#5B6B7F] mt-0.5">
                          {member.pnr} ·{' '}
                          {member.status === 'Confirmed'
                            ? `Seat #${member.seat_number}${member.berth_type ? ` (${member.berth_type})` : ''}`
                            : member.status === 'Waiting'
                              ? member.wl_label || `WL${member.waiting_position}`
                              : 'Cancelled'}
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span
                          className={`font-semibold ${
                            member.status === 'Confirmed'
                              ? 'text-emerald-700'
                              : member.status === 'Waiting'
                                ? 'text-[#D97706]'
                                : 'text-[#5B6B7F]'
                          }`}
                        >
                          {member.status}
                        </span>
                        {member.status !== 'Cancelled' && (
                          <button
                            type="button"
                            disabled={cancelling}
                            onClick={() => handleCancelSingle(member.pnr)}
                            className="px-2.5 py-1 text-[11px] font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded-lg transition-colors whitespace-nowrap"
                          >
                            Cancel Only
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(booking.status !== 'Cancelled' || activeGroupCount > 0) && (
              <div className="pt-4 border-t border-slate-100">
                {!confirmMode ? (
                  <div className="flex flex-wrap gap-3">
                    {booking.status !== 'Cancelled' && (
                      <button
                        type="button"
                        onClick={() => setConfirmMode('single')}
                        className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-red-700 hover:bg-red-800 rounded-xl transition-colors whitespace-nowrap"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>{isGroup ? `Cancel ${booking.pnr}` : 'Cancel This Ticket'}</span>
                      </button>
                    )}
                    {isGroup && activeGroupCount > 1 && (
                      <button
                        type="button"
                        onClick={() => setConfirmMode('group')}
                        className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-red-800 bg-red-50 border border-red-200 hover:bg-red-100 rounded-xl transition-colors whitespace-nowrap"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>Cancel Entire Group ({activeGroupCount} active)</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="bg-red-50 border border-red-200 rounded-xl p-4 space-y-3">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
                      <p className="text-sm text-red-900">
                        {confirmMode === 'group' ? (
                          <>
                            Cancel all <strong>{activeGroupCount}</strong> active passenger tickets
                            under Group PNR <strong>{groupPnr}</strong>? Every confirmed seat will be
                            released and waiting passengers promoted in FIFO order.
                          </>
                        ) : (
                          <>
                            Are you sure you want to cancel <strong>{booking.pnr}</strong>? This will
                            immediately release the seat and promote the next waiting passenger if
                            applicable.
                          </>
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        disabled={cancelling}
                        onClick={() =>
                          confirmMode === 'group'
                            ? handleCancelGroup()
                            : handleCancelSingle(booking.pnr)
                        }
                        className="px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-xl transition-colors whitespace-nowrap"
                      >
                        {cancelling
                          ? 'Cancelling...'
                          : confirmMode === 'group'
                            ? 'Confirm Group Cancellation'
                            : 'Confirm Cancellation'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmMode('')}
                        className="px-4 py-2 text-xs font-medium text-[#1A2433] bg-white border border-slate-200 hover:bg-[#F4F6F9] rounded-xl transition-colors whitespace-nowrap"
                      >
                        Keep Ticket
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}

