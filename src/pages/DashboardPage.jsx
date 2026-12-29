import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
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
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  Search,
  Ticket,
  TrainFront,
  XCircle,
} from 'lucide-react';
import DashboardLayout from '../layouts/DashboardLayout';
import { dashboardAPI, extractErrorMessage, notificationAPI } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { getOffsetDateISO } from '../utils/bookingDates';

export default function DashboardPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [recentBookings, setRecentBookings] = useState([]);
  const [serverNotifications, setServerNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Quick search state
  const [qFrom, setQFrom] = useState('');
  const [qTo, setQTo] = useState('');
  const [qDate, setQDate] = useState(getOffsetDateISO(1));

  useEffect(() => {
    let active = true;
    Promise.all([
      dashboardAPI.stats(),
      dashboardAPI.recentBookings(),
      notificationAPI.list().catch(() => ({ data: { notifications: [] } })),
    ])
      .then(([statsRes, recentRes, notifRes]) => {
        if (!active) return;
        setData(statsRes.data);
        setRecentBookings(recentRes.data?.bookings || []);
        setServerNotifications(notifRes.data?.notifications || []);
      })
      .catch((err) => {
        if (active) setError(extractErrorMessage(err, 'Unable to load dashboard metrics.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleMarkNotificationRead = async (id) => {
    try {
      await notificationAPI.markRead(id);
      setServerNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, read: true } : n))
      );
    } catch {
      // ignore transient error
    }
  };

  const overview = data?.overview || {
    total_bookings: 0,
    confirmed_tickets: 0,
    rac_tickets: 0,
    waiting_list: 0,
    cancelled_tickets: 0,
    available_seats: 0,
  };

  // Pick earliest upcoming active booking
  const upcomingJourney = useMemo(() => {
    const today = getOffsetDateISO(0);
    const active = recentBookings
      .filter((b) => b.status !== 'Cancelled' && (!b.journey_date || b.journey_date >= today))
      .sort((a, b) => String(a.journey_date).localeCompare(String(b.journey_date)));
    return active[0] || null;
  }, [recentBookings]);

  const waitingBookings = useMemo(
    () => recentBookings.filter((b) => b.status === 'Waiting'),
    [recentBookings]
  );

  const notifications = useMemo(() => {
    if (serverNotifications.length > 0) {
      return serverNotifications.slice(0, 5).map((n) => ({
        id: `notif-${n.id}`,
        rawId: n.id,
        read: n.read,
        title: n.title,
        detail: n.message,
        tone:
          n.type === 'waiting'
            ? 'text-[#C2410C] bg-orange-50'
            : n.type === 'confirmed' || n.type === 'promoted'
              ? 'text-emerald-800 bg-emerald-50'
              : 'text-[#24476B] bg-[#F4F6F9]',
      }));
    }
    const items = [];
    if (waitingBookings.length > 0) {
      const top = waitingBookings[0];
      items.push({
        id: 'wl-active',
        read: true,
        title: `Waiting List · ${top.wl_label || `WL${top.waiting_position}`}`,
        detail: `${top.train_number} (${top.journey_date}) is queued in FIFO order and will auto-promote on cancellation.`,
        tone: 'text-[#C2410C] bg-orange-50',
      });
    }
    (data?.recent_activity || []).slice(0, 3).forEach((act) => {
      items.push({
        id: `act-${act.id}`,
        read: true,
        title: act.structure_used || 'Booking Update',
        detail: act.description,
        tone: 'text-[#24476B] bg-[#F4F6F9]',
      });
    });
    return items.slice(0, 4);
  }, [serverNotifications, waitingBookings, data]);

  const chartData = useMemo(() => {
    const paletteMap = {
      Confirmed: '#142B4A',
      RAC: '#0EA5E9',
      Waiting: '#F28C38',
      'Waiting List': '#F28C38',
      Cancelled: '#94A3B8',
    };
    return (data?.status_distribution || []).map((entry) => ({
      ...entry,
      color: paletteMap[entry.name] || '#24476B',
    }));
  }, [data]);

  const statCards = [
    {
      label: 'Total Bookings',
      value: overview.total_bookings,
      icon: Ticket,
      iconClass: 'bg-[#142B4A] text-white',
    },
    {
      label: 'Confirmed Tickets',
      value: overview.confirmed_tickets,
      icon: CheckCircle2,
      iconClass: 'bg-emerald-50 text-emerald-700',
    },
    {
      label: 'RAC Tickets',
      value: overview.rac_tickets ?? 0,
      icon: Clock,
      iconClass: 'bg-sky-50 text-sky-700',
    },
    {
      label: 'Waiting List',
      value: overview.waiting_list,
      icon: Clock,
      iconClass: 'bg-orange-50 text-[#C2410C]',
    },
    {
      label: 'Cancelled Tickets',
      value: overview.cancelled_tickets ?? 0,
      icon: XCircle,
      iconClass: 'bg-slate-100 text-slate-600',
    },
  ];

  const handleQuickSearch = (e) => {
    e.preventDefault();
    const params = new URLSearchParams();
    if (qFrom.trim()) params.set('source', qFrom.trim());
    if (qTo.trim()) params.set('destination', qTo.trim());
    if (qDate) params.set('date', qDate);
    navigate(`/search-trains?${params.toString()}`);
  };

  return (
    <DashboardLayout
      title={user?.name ? `Welcome back, ${user.name.split(' ')[0]}` : 'Reservation Dashboard'}
      subtitle="Your upcoming journeys, booking summary, waiting-list alerts, and quick search"
    >
      {error && (
        <div className="mb-6 p-4 text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl">
          {error}
        </div>
      )}

      {loading ? (
        <div className="space-y-6">
          <div className="rc-skeleton h-40 w-full rounded-2xl" />
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="rc-skeleton h-28 rounded-2xl" />
            ))}
          </div>
        </div>
      ) : (
        <div className="space-y-7">
          {/* Top Grid: Upcoming Journey + Quick Search */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Upcoming Journey Hero Card */}
            <div className="lg:col-span-7 bg-[#142B4A] text-white rounded-3xl p-6 sm:p-8 shadow-sm flex flex-col justify-between gap-6">
              {upcomingJourney ? (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#F8B982]">
                        Upcoming Journey
                      </p>
                      <h2 className="font-display text-2xl font-extrabold mt-1">
                        {upcomingJourney.train_name}
                      </h2>
                      <p className="font-mono text-xs text-slate-300 mt-0.5">
                        #{upcomingJourney.train_number} · PNR {upcomingJourney.group_pnr || upcomingJourney.pnr}
                      </p>
                    </div>
                    <span
                      className={`text-xs font-bold uppercase tracking-wide ${
                        upcomingJourney.status === 'Confirmed'
                          ? 'text-emerald-300'
                          : upcomingJourney.status === 'RAC'
                            ? 'text-sky-300'
                            : 'text-[#F8B982]'
                      }`}
                    >
                      {upcomingJourney.status}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-4 border-y border-white/12 text-sm">
                    <div>
                      <p className="text-[11px] text-slate-300">Route</p>
                      <p className="font-semibold mt-0.5 truncate">
                        {upcomingJourney.source || 'Origin'} &rarr; {upcomingJourney.destination || 'Dest'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-300">Journey Date</p>
                      <p className="font-semibold tabular-nums mt-0.5">
                        {upcomingJourney.journey_date}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-300">Departure</p>
                      <p className="font-mono font-bold tabular-nums mt-0.5">
                        {upcomingJourney.departure_time || 'Scheduled'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-300">Allocation</p>
                      <p className="font-mono font-bold text-[#F8B982] mt-0.5">
                        {upcomingJourney.status === 'Confirmed' && upcomingJourney.seat_number
                          ? `${upcomingJourney.travel_class || '3A'}-${upcomingJourney.seat_number}`
                          : upcomingJourney.status === 'RAC'
                            ? `RAC${upcomingJourney.rac_position || 1}`
                            : upcomingJourney.wl_label || `WL${upcomingJourney.waiting_position || 1}`}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <Link
                      to="/my-bookings"
                      className="rc-btn-sheen inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#F28C38] hover:bg-[#DF7B27] rounded-xl"
                    >
                      <span>View Ticket</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                    <Link
                      to="/waiting-list"
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold text-white border border-white/25 hover:bg-white/10 rounded-xl"
                    >
                      <span>Track Waiting List</span>
                    </Link>
                  </div>
                </>
              ) : (
                <div className="flex flex-col items-start justify-center py-4 space-y-4">
                  <div className="w-11 h-11 rounded-2xl bg-[#24476B] flex items-center justify-center">
                    <TrainFront className="w-5 h-5 text-[#F28C38]" />
                  </div>
                  <div>
                    <h2 className="font-display text-2xl font-extrabold">No Upcoming Trips Yet</h2>
                    <p className="text-sm text-slate-300 mt-1.5 max-w-md">
                      Search available corridors and reserve 1–6 seats under a single Group PNR.
                    </p>
                  </div>
                  <Link
                    to="/search-trains"
                    className="rc-btn-sheen inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#F28C38] hover:bg-[#DF7B27] rounded-xl"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>Search Trains</span>
                  </Link>
                </div>
              )}
            </div>

            {/* Quick Search Trains Card */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-3xl p-6 shadow-xs flex flex-col justify-between">
              <div>
                <h2 className="font-display text-lg font-extrabold text-[#142B4A]">
                  Quick Search Trains
                </h2>
                <p className="text-xs text-[#5B6B7F] mt-0.5">
                  Jump directly to live availability &amp; fares
                </p>

                <form onSubmit={handleQuickSearch} className="mt-5 space-y-3">
                  <input
                    type="text"
                    value={qFrom}
                    onChange={(e) => setQFrom(e.target.value)}
                    placeholder="From station (e.g. Mumbai Central)"
                    className="w-full px-3.5 py-2.5 text-sm bg-[#F4F6F9] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B] focus:bg-white"
                  />
                  <input
                    type="text"
                    value={qTo}
                    onChange={(e) => setQTo(e.target.value)}
                    placeholder="To station (e.g. New Delhi)"
                    className="w-full px-3.5 py-2.5 text-sm bg-[#F4F6F9] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B] focus:bg-white"
                  />
                  <div className="relative">
                    <Calendar className="w-4 h-4 text-[#24476B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="date"
                      min={getOffsetDateISO(0)}
                      max={getOffsetDateISO(60)}
                      value={qDate}
                      onChange={(e) => setQDate(e.target.value)}
                      className="w-full pl-9 pr-3 py-2.5 text-sm bg-[#F4F6F9] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B] focus:bg-white tabular-nums"
                    />
                  </div>
                  <button
                    type="submit"
                    className="rc-btn-sheen w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-xl"
                  >
                    <Search className="w-4 h-4" />
                    <span>Find Trains</span>
                  </button>
                </form>
              </div>
            </div>
          </section>

          {/* Compact KPI Cards */}
          <section className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
            {statCards.map((card, idx) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.label}
                  className="animate-hero-up rc-card-interactive bg-white border border-slate-200 rounded-2xl p-5 flex items-center justify-between shadow-xs"
                  style={{ animationDelay: `${idx * 55}ms` }}
                >
                  <div>
                    <p className="text-xs font-medium text-[#5B6B7F]">{card.label}</p>
                    <p className="font-display text-3xl font-extrabold text-[#142B4A] tabular-nums mt-1.5">
                      {card.value}
                    </p>
                  </div>
                  <div className={`w-11 h-11 rounded-xl flex items-center justify-center ${card.iconClass}`}>
                    <Icon className="w-5 h-5" />
                  </div>
                </div>
              );
            })}
          </section>

          {/* Chart & Notifications */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h2 className="font-display text-base font-extrabold text-[#142B4A]">
                    Booking Status Distribution
                  </h2>
                  <p className="text-xs text-[#5B6B7F]">
                    Live count of Confirmed, Waiting List, and Cancelled bookings
                  </p>
                </div>
                <Link
                  to="/my-bookings"
                  className="text-xs font-semibold text-[#24476B] hover:text-[#F28C38] whitespace-nowrap"
                >
                  View All
                </Link>
              </div>

              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 10, right: 16, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#5B6B7F' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#5B6B7F' }} />
                    <Tooltip
                      contentStyle={{
                        borderRadius: '10px',
                        border: '1px solid #E2E8F0',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="value" radius={[8, 8, 0, 0]} maxBarSize={64}>
                      {chartData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Notifications & Waitlist Status */}
            <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-display text-base font-extrabold text-[#142B4A] inline-flex items-center gap-2">
                  <Bell className="w-4 h-4 text-[#F28C38]" />
                  <span>Notifications &amp; Activity</span>
                </h2>
                <span className="text-xs font-semibold text-[#5B6B7F] tabular-nums">
                  {overview.available_seats} seats open
                </span>
              </div>

              <div className="space-y-3">
                {notifications.length === 0 ? (
                  <p className="text-sm text-[#5B6B7F] py-8 text-center">
                    No new notifications yet.
                  </p>
                ) : (
                  notifications.map((note) => (
                    <div
                      key={note.id}
                      className={`p-3.5 rounded-xl border space-y-1 ${
                        note.rawId && !note.read
                          ? 'bg-orange-50/40 border-[#F28C38]/40'
                          : 'bg-[#F4F6F9] border-slate-100'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={`font-mono text-[11px] font-bold px-2 py-0.5 rounded-md inline-block ${note.tone}`}>
                          {note.title}
                        </span>
                        {note.rawId && !note.read && (
                          <button
                            type="button"
                            onClick={() => handleMarkNotificationRead(note.rawId)}
                            className="text-[11px] font-semibold text-[#24476B] hover:text-[#F28C38] whitespace-nowrap"
                          >
                            Mark read
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-[#334155] leading-relaxed">{note.detail}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>

          {/* Recent Booking Activity Table */}
          <section className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
            <div className="flex items-center justify-between mb-5">
              <div>
                <h2 className="font-display text-base font-extrabold text-[#142B4A]">
                  Recent Booking Activity
                </h2>
                <p className="text-xs text-[#5B6B7F]">Your latest ticket reservations</p>
              </div>
              <Link to="/my-bookings" className="text-xs font-semibold text-[#24476B] hover:text-[#F28C38]">
                Manage Bookings
              </Link>
            </div>

            {recentBookings.length === 0 ? (
              <div className="text-center py-8 border border-dashed border-slate-200 rounded-xl">
                <p className="text-sm text-[#5B6B7F] mb-3">You have not booked any train tickets yet.</p>
                <Link
                  to="/book-ticket"
                  className="inline-flex items-center px-4 py-2 text-xs font-semibold text-white bg-[#142B4A] rounded-xl hover:bg-[#0F223B]"
                >
                  Book Your First Ticket
                </Link>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs font-semibold text-[#5B6B7F]">
                      <th className="py-2.5 pr-4">PNR</th>
                      <th className="py-2.5 pr-4">Passenger</th>
                      <th className="py-2.5 pr-4">Train</th>
                      <th className="py-2.5 pr-4">Date</th>
                      <th className="py-2.5 pr-4">Seat / Position</th>
                      <th className="py-2.5 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {recentBookings.map((b) => (
                      <tr key={b.id} className="hover:bg-[#F8FAFC]">
                        <td className="py-3 pr-4 font-mono text-xs font-bold text-[#24476B]">{b.pnr}</td>
                        <td className="py-3 pr-4 font-semibold text-[#1A2433]">{b.passenger_name}</td>
                        <td className="py-3 pr-4 text-[#5B6B7F]">{b.train_number} · {b.train_name}</td>
                        <td className="py-3 pr-4 text-[#5B6B7F] tabular-nums">{b.journey_date}</td>
                        <td className="py-3 pr-4 text-[#1A2433] tabular-nums font-medium">
                          {b.status === 'Confirmed' && b.seat_number
                            ? `${b.travel_class || '3A'}-#${b.seat_number}`
                            : b.status === 'Waiting'
                              ? b.wl_label || `WL${b.waiting_position}`
                              : 'Released'}
                        </td>
                        <td className="py-3 text-right font-semibold">
                          <span
                            className={
                              b.status === 'Confirmed'
                                ? 'text-emerald-700'
                                : b.status === 'Waiting'
                                  ? 'text-[#C2410C]'
                                  : 'text-slate-500'
                            }
                          >
                            {b.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </DashboardLayout>
  );
}
