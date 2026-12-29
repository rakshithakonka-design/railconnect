import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Check,
  CheckCircle2,
  Layers,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  X,
} from 'lucide-react';
import DashboardLayout from '../layouts/DashboardLayout';
import MaxHeapTree from '../components/MaxHeapTree';
import { useToast } from '../components/ToastProvider';
import { extractErrorMessage, priorityAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';

export default function PriorityRequestsPage() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const toast = useToast();

  const [queueData, setQueueData] = useState({
    active_queue: [],
    heap_tree: [],
    next_request: null,
    queue_size: 0,
    processed_history: [],
    eligible_bookings: [],
    updated_at: null,
  });

  const [selectedPnr, setSelectedPnr] = useState('');
  const [reason, setReason] = useState('');
  const [adminPriorityEdits, setAdminPriorityEdits] = useState({});

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState(null);

  const loadData = useCallback(async ({ silent = false } = {}) => {
    if (silent) setRefreshing(true);
    try {
      const pqRes = await priorityAPI.list();
      const payload = pqRes.data || {};
      setQueueData({
        active_queue: payload.active_queue || [],
        heap_tree: payload.heap_tree || [],
        next_request: payload.next_request || null,
        queue_size: payload.queue_size || 0,
        processed_history: payload.processed_history || [],
        eligible_bookings: payload.eligible_bookings || [],
        updated_at: payload.updated_at || null,
      });
      setLastUpdated(new Date());
      setError('');
    } catch (err) {
      setError(extractErrorMessage(err, 'Unable to load priority requests.'));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData();
    const interval = setInterval(() => loadData({ silent: true }), 10000);
    const onAvail = () => loadData({ silent: true });
    window.addEventListener('railconnect:availability-changed', onAvail);
    return () => {
      clearInterval(interval);
      window.removeEventListener('railconnect:availability-changed', onAvail);
    };
  }, [loadData]);

  const eligibleBookings = queueData.eligible_bookings || [];
  const availableToSubmit = useMemo(
    () => eligibleBookings.filter((b) => !b.has_pending_priority),
    [eligibleBookings]
  );

  const selectedBooking = useMemo(
    () => eligibleBookings.find((b) => b.pnr === selectedPnr) || null,
    [eligibleBookings, selectedPnr]
  );

  // Auto-select first eligible reservation without a pending request
  useEffect(() => {
    if (!isAdmin && !selectedPnr && availableToSubmit.length > 0) {
      setSelectedPnr(availableToSubmit[0].pnr);
    }
  }, [isAdmin, selectedPnr, availableToSubmit]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setMessage('');

    if (isAdmin) {
      setError('Administrator accounts verify requests and assign priority levels.');
      return;
    }
    if (!selectedBooking) {
      setError('Please select one of your eligible RAC or Waiting List reservations.');
      return;
    }
    if (selectedBooking.has_pending_priority) {
      setError('A pending priority request already exists for this reservation.');
      return;
    }
    if (reason.trim().length < 3) {
      setError('Please provide a brief reason (at least 3 characters).');
      return;
    }

    setSubmitting(true);
    try {
      const res = await priorityAPI.create({
        pnr: selectedBooking.pnr,
        reason: reason.trim(),
      });
      setReason('');
      setSelectedPnr('');
      const ok = res.data?.message || 'Priority request submitted for administrator review.';
      setMessage(ok);
      toast.success(ok, 'Request Submitted');
      await loadData({ silent: true });
    } catch (err) {
      const msg = extractErrorMessage(err, 'Could not submit priority request.');
      setError(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminAssignPriority = async (reqId, currentPriority) => {
    setError('');
    setMessage('');
    const nextPriority = Number(adminPriorityEdits[reqId] ?? currentPriority);
    try {
      const res = await priorityAPI.updatePriority(reqId, {
        priority: nextPriority,
        verified: true,
      });
      const msg = res.data?.message || `Updated PRQ-${reqId} priority.`;
      setMessage(msg);
      toast.success(msg, 'Priority Updated');
      await loadData({ silent: true });
    } catch (err) {
      const msg = extractErrorMessage(err, 'Failed to update priority level.');
      setError(msg);
      toast.error(msg);
    }
  };

  const handleAdminDecision = async (reqId, decision) => {
    setError('');
    setMessage('');
    try {
      const res = await priorityAPI.decide(reqId, decision);
      const msg = res.data?.message || `PRQ-${reqId} marked ${decision}d.`;
      setMessage(msg);
      toast.success(msg, decision === 'approve' ? 'Request Approved' : 'Request Rejected');
      await loadData({ silent: true });
    } catch (err) {
      const msg = extractErrorMessage(err, 'Could not update priority request.');
      setError(msg);
      toast.error(msg);
    }
  };

  const handleProcessNext = async () => {
    setError('');
    setMessage('');
    setProcessing(true);
    try {
      const res = await priorityAPI.processNext();
      const proc = res.data.processed;
      const msg = `Extracted highest-priority request: ${proc.priority_label} (${proc.request_id || `PRQ-${proc.id}`}).`;
      setMessage(msg);
      toast.success(msg, 'Extract Max');
      await loadData({ silent: true });
    } catch (err) {
      const msg = extractErrorMessage(err, 'Unable to extract next priority request.');
      setError(msg);
      toast.error(msg);
    } finally {
      setProcessing(false);
    }
  };

  const priorityStyle = (p) => {
    if (p >= 3) return 'text-[#C2410C]';
    if (p === 2) return 'text-[#24476B]';
    return 'text-emerald-700';
  };

  const heapNodes = (queueData.heap_tree || []).map((n) => ({
    ...n,
    priority_score: n.priority_score ?? n.priority ?? 1,
  }));

  return (
    <DashboardLayout
      title="Priority Requests"
      subtitle="Verified Binary Max-Heap priority queue linked to eligible RAC and Waiting List reservations"
    >
      <div className="space-y-6">
        <div className="bg-[#142B4A] text-white rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-[#F8B982] shrink-0 mt-0.5" />
            <p className="text-slate-200 leading-relaxed">
              Submit requests only for your own active <strong>RAC</strong> or <strong>Waiting List</strong> bookings. Administrators verify each request and assign its priority level (<strong>High=3</strong>, <strong>Medium=2</strong>, <strong>Normal=1</strong>) without bypassing normal FIFO seat capacity.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 text-slate-300 tabular-nums shrink-0">
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-[#F8B982]' : ''}`} />
            {lastUpdated
              ? `Updated ${lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`
              : 'Loading...'}
          </span>
        </div>

        {message && (
          <div className="p-4 text-sm text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{message}</span>
          </div>
        )}
        {error && (
          <div className="p-4 text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl">
            {error}
          </div>
        )}

        {/* Live Binary Max-Heap Tree Card */}
        <section className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-extrabold text-[#142B4A]">
                Binary Max-Heap Order ({heapNodes.length} active)
              </h2>
              <p className="text-xs text-[#5B6B7F]">
                {isAdmin
                  ? 'Assign priority levels below to re-heapify requests live (High=3, Medium=2, Normal=1)'
                  : 'Other passengers are anonymized. Your own requests are highlighted.'}
              </p>
            </div>
            {isAdmin && (
              <button
                type="button"
                disabled={processing || queueData.queue_size === 0}
                onClick={handleProcessNext}
                className="rc-btn-sheen inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#F28C38] hover:bg-[#DF7B27] disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{processing ? 'Extracting...' : 'Extract Max (Root)'}</span>
              </button>
            )}
          </div>
          {loading ? (
            <div className="rc-skeleton h-48 rounded-xl" />
          ) : (
            <MaxHeapTree nodes={heapNodes} compact emptyMessage="No pending priority requests in the heap." />
          )}
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {!isAdmin && (
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
              <h2 className="font-display text-base font-extrabold text-[#142B4A] mb-1">
                Submit Priority Request
              </h2>
              <p className="text-xs text-[#5B6B7F] mb-5">
                Journey details are retrieved automatically from your selected RAC or Waiting List booking. Priority level is verified and assigned by an administrator.
              </p>

              {eligibleBookings.length === 0 ? (
                <div className="p-6 bg-[#F4F6F9] border border-dashed border-slate-200 rounded-xl text-center space-y-3">
                  <p className="text-sm font-medium text-[#1A2433]">
                    No eligible RAC or Waiting List reservations found on your account.
                  </p>
                  <p className="text-xs text-[#5B6B7F]">
                    Priority requests can only be submitted for active RAC or Waiting List bookings.
                  </p>
                  <Link
                    to="/my-bookings"
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-xl"
                  >
                    View My Bookings
                  </Link>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label htmlFor="pq-booking" className="block text-xs font-semibold text-[#1A2433] mb-1.5">
                      Eligible Reservation (RAC / Waiting List)
                    </label>
                    <select
                      id="pq-booking"
                      value={selectedPnr}
                      onChange={(e) => setSelectedPnr(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm bg-[#F4F6F9] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B] focus:bg-white"
                    >
                      <option value="">Select a reservation...</option>
                      {eligibleBookings.map((b) => (
                        <option key={b.pnr} value={b.pnr} disabled={b.has_pending_priority}>
                          {b.pnr} · {b.position_label} · {b.train_number} ({b.travel_class})
                          {b.has_pending_priority ? ' — Request Pending' : ''}
                        </option>
                      ))}
                    </select>
                  </div>

                  {selectedBooking && (
                    <div className="p-3.5 bg-[#F4F6F9] border border-slate-200 rounded-xl text-xs space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold text-[#142B4A]">{selectedBooking.pnr}</span>
                        <span className="font-mono font-bold text-[#C2410C]">{selectedBooking.position_label}</span>
                      </div>
                      <p className="font-semibold text-[#1A2433]">
                        {selectedBooking.train_number} · {selectedBooking.train_name}
                      </p>
                      <p className="text-[#5B6B7F]">
                        {selectedBooking.boarding_station} &rarr; {selectedBooking.destination_station}
                      </p>
                      <p className="text-[#5B6B7F] tabular-nums">
                        Date: <strong className="text-[#142B4A]">{selectedBooking.journey_date}</strong> · Class:{' '}
                        <strong className="text-[#142B4A]">{selectedBooking.travel_class}</strong>
                      </p>
                    </div>
                  )}

                  <div>
                    <label htmlFor="pq-reason" className="block text-xs font-semibold text-[#1A2433] mb-1.5">
                      Reason / Justification
                    </label>
                    <textarea
                      id="pq-reason"
                      rows={3}
                      required
                      minLength={3}
                      maxLength={300}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="Briefly explain why this reservation needs priority review..."
                      className="w-full px-3.5 py-2.5 text-sm bg-[#F4F6F9] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B] focus:bg-white"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={submitting || !selectedBooking || selectedBooking.has_pending_priority}
                    className="rc-btn-sheen w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] disabled:opacity-60 rounded-xl transition-colors"
                  >
                    <Plus className="w-4 h-4 text-[#F8B982]" />
                    <span>{submitting ? 'Submitting...' : 'Submit for Admin Review'}</span>
                  </button>
                </form>
              )}
            </div>
          )}

          <div
            className={`${isAdmin ? 'lg:col-span-12' : 'lg:col-span-7'} bg-white border border-slate-200 rounded-2xl p-6 shadow-xs space-y-5`}
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-orange-50 text-[#C2410C] flex items-center justify-center">
                <Layers className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display text-base font-extrabold text-[#142B4A]">
                  Priority Queue Order ({queueData.queue_size})
                </h2>
                <p className="text-xs text-[#5B6B7F]">
                  Sorted by priority DESC, submission time ASC (FIFO tie-break)
                </p>
              </div>
            </div>

            {loading ? (
              <div className="rc-skeleton h-32 rounded-xl" />
            ) : queueData.active_queue.length === 0 ? (
              <div className="text-center py-10 border border-dashed border-slate-200 rounded-xl text-sm text-[#5B6B7F]">
                No pending priority requests right now.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-[#5B6B7F]">
                      <th className="py-2.5 pr-3">Rank</th>
                      <th className="py-2.5 pr-3">Passenger</th>
                      <th className="py-2.5 pr-3">PNR / Journey</th>
                      <th className="py-2.5 pr-3">Priority</th>
                      <th className="py-2.5 pr-3">Verified</th>
                      {isAdmin && <th className="py-2.5 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {queueData.active_queue.map((req) => {
                      const isMe = Boolean(req.is_me);
                      const editVal = adminPriorityEdits[req.id] ?? String(req.priority);
                      return (
                        <tr
                          key={`${req.id}-${req.seq}`}
                          className={
                            isMe
                              ? 'bg-orange-50/70'
                              : req.order_rank === 1
                                ? 'bg-slate-50/70'
                                : 'hover:bg-[#F8FAFC]'
                          }
                        >
                          <td className="py-3 pr-3 font-mono text-xs font-bold text-[#24476B] tabular-nums">
                            #{req.order_rank}
                            {req.order_rank === 1 ? ' (Root)' : ''}
                          </td>
                          <td className="py-3 pr-3 font-semibold text-[#1A2433]">
                            <div className="flex items-center gap-1.5">
                              <span>{req.passenger_name}</span>
                              {isMe && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-bold rounded bg-[#F28C38] text-white">
                                  <UserCheck className="w-2.5 h-2.5" />
                                  You
                                </span>
                              )}
                            </div>
                            {(isAdmin || isMe) && (
                              <p className="text-[11px] font-normal text-[#5B6B7F] mt-0.5 max-w-[240px] truncate">
                                {req.reason}
                              </p>
                            )}
                          </td>
                          <td className="py-3 pr-3 text-xs text-[#5B6B7F]">
                            {isAdmin || isMe ? (
                              <>
                                <p className="font-mono font-bold text-[#24476B]">{req.pnr || '—'}</p>
                                <p>
                                  {req.train_number || '—'} · {req.travel_class || '—'} · {req.journey_date}
                                </p>
                              </>
                            ) : (
                              <span>
                                {req.train_number || '—'} · {req.travel_class || '—'} · {req.journey_date}
                              </span>
                            )}
                          </td>
                          <td className={`py-3 pr-3 text-xs font-bold ${priorityStyle(req.priority)}`}>
                            {isAdmin ? (
                              <select
                                aria-label={`Priority level for PRQ-${req.id}`}
                                value={editVal}
                                onChange={(e) =>
                                  setAdminPriorityEdits((prev) => ({
                                    ...prev,
                                    [req.id]: e.target.value,
                                  }))
                                }
                                className="px-2 py-1 text-xs font-semibold bg-[#F4F6F9] border border-slate-200 rounded-lg text-[#142B4A]"
                              >
                                <option value="3">P3 · High</option>
                                <option value="2">P2 · Medium</option>
                                <option value="1">P1 · Normal</option>
                              </select>
                            ) : (
                              <span>
                                P{req.priority} · {req.priority_label}
                              </span>
                            )}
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
                          {isAdmin && (
                            <td className="py-3 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleAdminAssignPriority(req.id, req.priority)}
                                  className="px-2.5 py-1.5 text-xs font-semibold text-[#142B4A] bg-[#EBF2F8] hover:bg-[#DCE7F2] rounded-lg whitespace-nowrap"
                                >
                                  Verify &amp; Set
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleAdminDecision(req.id, 'approve')}
                                  title="Approve"
                                  className="p-1.5 text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-lg"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleAdminDecision(req.id, 'reject')}
                                  title="Reject"
                                  className="p-1.5 text-red-700 bg-red-50 hover:bg-red-100 rounded-lg"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {queueData.processed_history?.length > 0 && (
              <div className="pt-4 border-t border-slate-200">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#5B6B7F] mb-2">
                  Recent Decisions
                </h3>
                <div className="space-y-1.5 text-xs text-[#5B6B7F]">
                  {queueData.processed_history.slice(0, 6).map((p) => (
                    <div key={p.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">
                        <strong className="text-[#142B4A]">{p.pnr || `PRQ-${p.id}`}</strong> ·{' '}
                        {p.priority_label} ({p.reason})
                      </span>
                      <span className="font-mono font-semibold text-emerald-700 shrink-0">{p.status}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}
