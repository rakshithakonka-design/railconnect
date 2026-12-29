import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  LayoutGrid,
  List,
  Search,
  Ticket,
  X,
  XCircle,
} from 'lucide-react';
import DashboardLayout from '../layouts/DashboardLayout';
import { useToast } from '../components/ToastProvider';
import { bookingAPI, extractErrorMessage } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { downloadGroupTicketPdf } from '../utils/ticketPdf';

function getGroupStatus(members) {
  const active = members.filter((m) => m.status !== 'Cancelled');
  if (active.length === 0) return 'Cancelled';
  const confirmed = active.filter((m) => m.status === 'Confirmed').length;
  const rac = active.filter((m) => m.status === 'RAC').length;
  const waiting = active.filter((m) => m.status === 'Waiting').length;
  if (confirmed === active.length) return 'Confirmed';
  if (rac === active.length) return 'RAC';
  if (waiting === active.length) return 'Waiting';
  return 'Partial';
}

function statusTextClass(status) {
  if (status === 'Confirmed') return 'text-emerald-700';
  if (status === 'RAC') return 'text-sky-700';
  if (status === 'Waiting') return 'text-[#C2410C]';
  if (status === 'Partial') return 'text-[#B45309]';
  return 'text-slate-500';
}

export default function MyBookingsPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [allBookings, setAllBookings] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [statusFilter, setStatusFilter] = useState('All');
  const [scope, setScope] = useState(user?.role === 'admin' ? 'all' : 'mine');
  const [pnrQuery, setPnrQuery] = useState('');
  const [viewMode, setViewMode] = useState('cards'); // 'cards' | 'table'
  const [expandedGroups, setExpandedGroups] = useState({});
  const [ticketModalGroup, setTicketModalGroup] = useState(null);
  const [cancellingKey, setCancellingKey] = useState('');
  const [confirmCancel, setConfirmCancel] = useState(null); // { type: 'single'|'group', pnr, label }
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadBookings = async () => {
    setLoading(true);
    setError('');
    try {
      const [allRes, filteredRes] = await Promise.all([
        bookingAPI.list({ scope }),
        statusFilter !== 'All'
          ? bookingAPI.list({ scope, status: statusFilter })
          : Promise.resolve(null),
      ]);
      const fullList = allRes.data?.bookings || [];
      setAllBookings(fullList);
      setBookings(filteredRes ? filteredRes.data?.bookings || [] : fullList);
    } catch (err) {
      setError(extractErrorMessage(err, 'Unable to load bookings.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadBookings();
  }, [statusFilter, scope]);

  const groupMembersMap = useMemo(() => {
    return allBookings.reduce((acc, b) => {
      const gp = b.group_pnr || b.pnr;
      if (!acc[gp]) acc[gp] = [];
      acc[gp].push(b);
      return acc;
    }, {});
  }, [allBookings]);

  const filtered = useMemo(() => {
    if (!pnrQuery.trim()) return bookings;
    const q = pnrQuery.trim().toLowerCase();
    return bookings.filter(
      (b) =>
        b.pnr.toLowerCase().includes(q) ||
        (b.group_pnr || '').toLowerCase().includes(q) ||
        b.passenger_name.toLowerCase().includes(q) ||
        b.train_number.toLowerCase().includes(q)
    );
  }, [bookings, pnrQuery]);

  // Group filtered records by group_pnr for card view
  const groupedBookings = useMemo(() => {
    const map = new Map();
    filtered.forEach((b) => {
      const gp = b.group_pnr || b.pnr;
      if (!map.has(gp)) {
        map.set(gp, groupMembersMap[gp] || [b]);
      }
    });
    return Array.from(map.entries()).map(([groupPnr, members]) => ({
      groupPnr,
      primary: members[0],
      members,
      status: getGroupStatus(members),
      totalFare: members.reduce((sum, m) => sum + Number(m.fare_paid || m.fare || 0), 0),
      activeCount: members.filter((m) => m.status !== 'Cancelled').length,
    }));
  }, [filtered, groupMembersMap]);

  const toggleGroup = (gp) => {
    setExpandedGroups((prev) => ({ ...prev, [gp]: !prev[gp] }));
  };

  const executeCancel = async () => {
    if (!confirmCancel) return;
    const { type, pnr } = confirmCancel;
    setCancellingKey(pnr);
    try {
      if (type === 'group') {
        const res = await bookingAPI.cancelGroup(pnr);
        toast.success(
          res.data?.message || `Group ${pnr} cancelled successfully.`,
          'Group Cancelled'
        );
      } else {
        const res = await bookingAPI.cancel(pnr);
        toast.success(
          res.data?.message || `Ticket ${pnr} cancelled.`,
          res.data?.promoted_booking ? 'Cancelled & WL Promoted' : 'Ticket Cancelled'
        );
      }
      setConfirmCancel(null);
      window.dispatchEvent(new CustomEvent('railconnect:availability-changed'));
      await loadBookings();
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Cancellation failed.'));
    } finally {
      setCancellingKey('');
    }
  };

  return (
    <DashboardLayout
      title="My Bookings"
      subtitle="Expandable group ticket cards, e-ticket PDF downloads, and individual or group cancellations"
    >
      <div className="space-y-6">
        {/* Controls Bar */}
        <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 p-1 bg-[#F4F6F9] rounded-xl">
              {['All', 'Confirmed', 'RAC', 'Waiting', 'Cancelled'].map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    statusFilter === tab
                      ? 'bg-[#142B4A] text-white shadow-xs'
                      : 'text-[#5B6B7F] hover:text-[#142B4A]'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            {user?.role === 'admin' && (
              <div className="flex items-center gap-1 p-1 bg-[#F4F6F9] rounded-xl">
                <button
                  type="button"
                  onClick={() => setScope('all')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
                    scope === 'all' ? 'bg-white text-[#142B4A] shadow-xs' : 'text-[#5B6B7F]'
                  }`}
                >
                  All System
                </button>
                <button
                  type="button"
                  onClick={() => setScope('mine')}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
                    scope === 'mine' ? 'bg-white text-[#142B4A] shadow-xs' : 'text-[#5B6B7F]'
                  }`}
                >
                  My Bookings
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            <div className="relative flex-1 lg:w-64">
              <Search className="w-4 h-4 text-[#5B6B7F] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={pnrQuery}
                onChange={(e) => setPnrQuery(e.target.value)}
                placeholder="Search PNR, Group, name..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-[#F4F6F9] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B] focus:bg-white"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-[#F4F6F9] rounded-xl shrink-0">
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                aria-label="Card view"
                className={`p-1.5 rounded-lg ${viewMode === 'cards' ? 'bg-white text-[#142B4A] shadow-xs' : 'text-[#5B6B7F]'}`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                aria-label="Table view"
                className={`p-1.5 rounded-lg ${viewMode === 'table' ? 'bg-white text-[#142B4A] shadow-xs' : 'text-[#5B6B7F]'}`}
              >
                <List className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {error && (
          <div className="p-4 text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl">
            {error}
          </div>
        )}

        {loading ? (
          <div className="space-y-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="rc-skeleton h-32 rounded-2xl" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-12 text-center shadow-xs">
            <Ticket className="w-10 h-10 text-slate-300 mx-auto mb-3" />
            <p className="text-base font-bold text-[#142B4A]">No bookings match your selection</p>
            <p className="text-xs text-[#5B6B7F] mt-1">
              Reserve your next railway journey to view group PNRs and e-tickets here.
            </p>
            <Link
              to="/book-ticket"
              className="inline-flex items-center mt-5 px-5 py-2.5 text-xs font-semibold text-white bg-[#142B4A] rounded-xl hover:bg-[#0F223B]"
            >
              Book a Train Ticket
            </Link>
          </div>
        ) : viewMode === 'cards' ? (
          /* MODERN EXPANDABLE GROUP TICKET CARDS */
          <div className="space-y-4">
            {groupedBookings.map((group) => {
              const isExpanded = Boolean(expandedGroups[group.groupPnr]);
              const isGroup = group.members.length > 1;
              const p = group.primary;

              return (
                <article
                  key={group.groupPnr}
                  className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden transition-all"
                >
                  <div className="p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
                    <div className="space-y-2 flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                        <span className="font-mono font-bold text-[#24476B]">
                          {isGroup ? `Group PNR ${group.groupPnr}` : `PNR ${group.groupPnr}`}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className="font-semibold text-[#5B6B7F] tabular-nums">
                          {group.members.length} {group.members.length === 1 ? 'Passenger' : 'Passengers'}
                        </span>
                        <span className="text-slate-300">·</span>
                        <span className={`font-bold ${statusTextClass(group.status)}`}>
                          {group.status}
                        </span>
                      </div>

                      <h3 className="font-display text-lg font-extrabold text-[#142B4A] truncate">
                        #{p.train_number} · {p.train_name}
                      </h3>
                      <p className="text-xs text-[#5B6B7F] tabular-nums">
                        {p.source} &rarr; {p.destination} · {p.journey_date} · Class {p.travel_class || '3A'} ·{' '}
                        <strong className="text-[#142B4A]">&#8377;{group.totalFare}</strong>
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setTicketModalGroup(group)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#142B4A] bg-[#F4F6F9] hover:bg-[#E7ECF3] border border-slate-200 rounded-xl"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>View Ticket</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadGroupTicketPdf(group.members, { groupPnr: group.groupPnr })}
                        className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-xl"
                      >
                        <Download className="w-3.5 h-3.5 text-[#F8B982]" />
                        <span>{isGroup ? 'Group PDF' : 'PDF'}</span>
                      </button>
                      {group.activeCount > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmCancel({
                              type: isGroup ? 'group' : 'single',
                              pnr: isGroup ? group.groupPnr : p.pnr,
                              label: isGroup
                                ? `all ${group.activeCount} active tickets in Group ${group.groupPnr}`
                                : `ticket ${p.pnr}`,
                            })
                          }
                          className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 rounded-xl"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>{isGroup ? 'Cancel Group' : 'Cancel'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.groupPnr)}
                        className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-semibold text-[#5B6B7F] hover:text-[#142B4A]"
                      >
                        <span>{isExpanded ? 'Hide' : 'Details'}</span>
                        {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-slate-100 bg-[#F8FAFC] px-5 sm:px-6 py-4 space-y-2.5">
                      <p className="text-[11px] font-bold uppercase tracking-wider text-[#5B6B7F]">
                        Passenger Allocations
                      </p>
                      {group.members.map((m, idx) => (
                        <div
                          key={m.pnr}
                          className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                        >
                          <div>
                            <p className="font-bold text-[#142B4A]">
                              {idx + 1}. {m.passenger_name}{' '}
                              <span className="font-normal text-[#5B6B7F]">
                                ({m.passenger_age}y{m.gender && m.gender !== 'Not Specified' ? `, ${m.gender}` : ''})
                              </span>
                            </p>
                            <p className="font-mono text-[11px] text-[#5B6B7F] mt-0.5">
                              PNR {m.pnr}
                            </p>
                          </div>

                          <div className="flex items-center gap-4">
                            <span className="font-mono font-bold text-[#142B4A] tabular-nums">
                              {m.status === 'Confirmed' && m.seat_number
                                ? `${m.travel_class || '3A'}-#${m.seat_number}${m.berth_type ? ` (${m.berth_type})` : ''}`
                                : m.status === 'Waiting'
                                  ? m.wl_label || `WL${m.waiting_position}`
                                  : 'Released'}
                            </span>
                            <span className={`font-bold ${statusTextClass(m.status)}`}>
                              {m.status}
                            </span>
                            {m.status !== 'Cancelled' && isGroup && (
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmCancel({
                                    type: 'single',
                                    pnr: m.pnr,
                                    label: `${m.passenger_name} (${m.pnr})`,
                                  })
                                }
                                className="font-semibold text-red-700 hover:underline"
                              >
                                Cancel Pax
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        ) : (
          /* TABLE VIEW */
          <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs font-semibold text-[#5B6B7F]">
                  <th className="py-2.5 pr-4">PNR / Group</th>
                  <th className="py-2.5 pr-4">Passenger</th>
                  <th className="py-2.5 pr-4">Train &amp; Route</th>
                  <th className="py-2.5 pr-4">Class</th>
                  <th className="py-2.5 pr-4">Date</th>
                  <th className="py-2.5 pr-4">Seat / WL</th>
                  <th className="py-2.5 pr-4 text-right">Fare</th>
                  <th className="py-2.5 pr-4">Status</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((b) => {
                  const gp = b.group_pnr || b.pnr;
                  const members = groupMembersMap[gp] || [b];
                  const isGroup = members.length > 1;
                  return (
                    <tr key={b.id} className="hover:bg-[#F8FAFC]">
                      <td className="py-3 pr-4">
                        <p className="font-mono text-xs font-bold text-[#24476B]">{b.pnr}</p>
                        {isGroup && <p className="font-mono text-[10px] text-[#5B6B7F]">Grp: {gp}</p>}
                      </td>
                      <td className="py-3 pr-4 font-semibold text-[#1A2433]">{b.passenger_name}</td>
                      <td className="py-3 pr-4 text-[#5B6B7F]">{b.train_number} · {b.source} &rarr; {b.destination}</td>
                      <td className="py-3 pr-4 font-mono text-xs font-bold text-[#142B4A]">{b.travel_class || '3A'}</td>
                      <td className="py-3 pr-4 tabular-nums text-[#5B6B7F]">{b.journey_date}</td>
                      <td className="py-3 pr-4 tabular-nums font-medium text-[#142B4A]">
                        {b.status === 'Confirmed' && b.seat_number
                          ? `${b.travel_class || '3A'}-#${b.seat_number}`
                          : b.status === 'Waiting'
                            ? b.wl_label || `WL${b.waiting_position}`
                            : '—'}
                      </td>
                      <td className="py-3 pr-4 text-right tabular-nums text-[#1A2433]">&#8377;{b.fare_paid || b.fare || 0}</td>
                      <td className={`py-3 pr-4 font-bold ${statusTextClass(b.status)}`}>{b.status}</td>
                      <td className="py-3 text-right whitespace-nowrap space-x-3">
                        <button
                          type="button"
                          onClick={() => downloadGroupTicketPdf(members, { groupPnr: gp })}
                          className="text-xs font-semibold text-[#24476B] hover:underline"
                        >
                          PDF
                        </button>
                        {b.status !== 'Cancelled' && (
                          <Link to={`/cancel-ticket?pnr=${encodeURIComponent(b.pnr)}`} className="text-xs font-semibold text-red-700 hover:underline">
                            Cancel
                          </Link>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* View Ticket Preview Modal */}
      {ticketModalGroup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#142B4A]/55 backdrop-blur-[2px]">
          <div className="w-full max-w-lg bg-white rounded-3xl border border-slate-200 shadow-2xl overflow-hidden">
            <div className="bg-[#142B4A] text-white px-6 py-5 flex items-center justify-between">
              <div>
                <p className="font-mono text-[11px] font-bold text-[#F8B982] uppercase tracking-wider">
                  RailConnect E-Ticket
                </p>
                <h3 className="font-display text-lg font-extrabold mt-0.5">
                  Group PNR {ticketModalGroup.groupPnr}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setTicketModalGroup(null)}
                className="p-1.5 rounded-lg text-slate-300 hover:bg-white/10 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div className="bg-[#F4F6F9] rounded-xl p-4 text-xs space-y-1">
                <p className="font-bold text-[#142B4A] text-sm">
                  #{ticketModalGroup.primary.train_number} · {ticketModalGroup.primary.train_name}
                </p>
                <p className="text-[#5B6B7F]">
                  {ticketModalGroup.primary.source} &rarr; {ticketModalGroup.primary.destination}
                </p>
                <p className="text-[#5B6B7F] tabular-nums">
                  Date: {ticketModalGroup.primary.journey_date} · Class: {ticketModalGroup.primary.travel_class || '3A'} · Total Fare: &#8377;{ticketModalGroup.totalFare}
                </p>
              </div>
              <div className="space-y-2 max-h-56 overflow-y-auto">
                {ticketModalGroup.members.map((m, idx) => (
                  <div key={m.pnr} className="flex items-center justify-between p-3 rounded-xl border border-slate-200 text-xs">
                    <div>
                      <p className="font-bold text-[#142B4A]">{idx + 1}. {m.passenger_name}</p>
                      <p className="font-mono text-[11px] text-[#5B6B7F]">{m.pnr}</p>
                    </div>
                    <div className="text-right">
                      <p className="font-mono font-bold text-[#142B4A]">
                        {m.status === 'Confirmed' && m.seat_number
                          ? `${m.travel_class || '3A'}-#${m.seat_number}`
                          : m.status === 'Waiting'
                            ? m.wl_label || `WL${m.waiting_position}`
                            : 'Cancelled'}
                      </p>
                      <p className={`font-semibold ${statusTextClass(m.status)}`}>{m.status}</p>
                    </div>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => downloadGroupTicketPdf(ticketModalGroup.members, { groupPnr: ticketModalGroup.groupPnr })}
                className="rc-btn-sheen w-full inline-flex items-center justify-center gap-2 py-3 text-sm font-semibold text-white bg-[#F28C38] hover:bg-[#DF7B27] rounded-xl"
              >
                <Download className="w-4 h-4" />
                <span>Download PDF E-Ticket</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Dialog for Cancellation */}
      {confirmCancel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#142B4A]/55 backdrop-blur-[2px]">
          <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-2xl p-6 space-y-4">
            <h3 className="font-display text-lg font-extrabold text-[#142B4A]">Confirm Cancellation</h3>
            <p className="text-sm text-[#5B6B7F] leading-relaxed">
              Cancel <strong>{confirmCancel.label}</strong>? Any released confirmed seats will automatically promote eligible FIFO waiting-list passengers.
            </p>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmCancel(null)}
                className="px-4 py-2 text-xs font-semibold text-[#5B6B7F] border border-slate-200 hover:bg-[#F4F6F9] rounded-xl"
              >
                Keep Ticket
              </button>
              <button
                type="button"
                disabled={Boolean(cancellingKey)}
                onClick={executeCancel}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-700 hover:bg-red-800 disabled:opacity-60 rounded-xl"
              >
                {cancellingKey ? 'Cancelling...' : 'Confirm Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
