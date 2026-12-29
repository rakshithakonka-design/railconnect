import { useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowLeft,
  CheckCircle2,
  Clock,
  GitBranch,
  LayoutDashboard,
  ListChecks,
  LogOut,
  MapPin,
  Menu,
  Search,
  Settings,
  Ticket,
  TrainFront,
  User,
  Users,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const PASSENGER_NAV_ITEMS = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/search-trains', label: 'Search Trains', icon: Search },
  { to: '/book-ticket', label: 'Book Ticket', icon: Ticket },
  { to: '/my-bookings', label: 'My Bookings', icon: ListChecks },
  { to: '/confirmed-tickets', label: 'Confirmed Tickets', icon: CheckCircle2 },
  { to: '/waiting-list', label: 'Waiting List', icon: Clock },
  { to: '/priority-requests', label: 'Priority Requests', icon: Zap },
  { to: '/cancel-ticket', label: 'Cancel Ticket', icon: XCircle },
  { to: '/profile', label: 'Profile', icon: User },
];

const ADMIN_NAV_ITEMS = [
  { to: '/admin?section=dashboard', section: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/admin?section=trains', section: 'trains', label: 'Train Management', icon: TrainFront },
  { to: '/admin?section=routes', section: 'routes', label: 'Route Management', icon: MapPin },
  { to: '/admin?section=bookings', section: 'bookings', label: 'Reservations', icon: ListChecks },
  { to: '/admin?section=waitlist', section: 'waitlist', label: 'Waiting List & RAC', icon: Clock },
  { to: '/admin?section=priority', section: 'priority', label: 'Priority Requests', icon: Zap },
  { to: '/admin?section=passengers', section: 'passengers', label: 'Passengers', icon: Users },
  { to: '/ads-visualizer', label: 'ADS Visualizer', icon: GitBranch },
  { to: '/admin?section=activity', section: 'activity', label: 'Activity Logs', icon: Activity },
  { to: '/admin?section=settings', section: 'settings', label: 'Settings', icon: Settings },
];

export default function DashboardLayout({ title, subtitle, backTo, backLabel, children }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const isAdmin = user?.role === 'admin';
  const defaultHome = isAdmin ? '/admin' : '/dashboard';
  const showBack = location.pathname !== defaultHome && location.pathname !== '/dashboard';

  const handleBack = () => {
    const historyIdx = window.history.state?.idx;
    if (typeof historyIdx === 'number' && historyIdx > 0) {
      navigate(-1);
      return;
    }
    navigate(backTo || defaultHome);
  };

  const NAV_ITEMS = isAdmin ? ADMIN_NAV_ITEMS : PASSENGER_NAV_ITEMS;
  const activeAdminSection = new URLSearchParams(location.search).get('section') || 'dashboard';
  const isNavItemActive = (item, routerIsActive) => {
    if (item.section) {
      return location.pathname === '/admin' && activeAdminSection === item.section;
    }
    return routerIsActive || (item.to === '/ads-visualizer' && location.pathname === '/dsa-visualizer');
  };

  const handleLogout = async () => {
    await logout();
    navigate('/');
  };

  return (
    <div className="min-h-screen bg-[#F4F6F9] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-[260px] lg:flex-col lg:fixed lg:inset-y-0 bg-[#142B4A] text-slate-200 z-30 shadow-[4px_0_24px_-16px_rgba(20,43,74,0.35)]">
        <div className="h-[68px] px-5 flex items-center border-b border-white/10">
          <Link to="/" className="flex items-center gap-2.5 text-lg font-extrabold text-white">
            <span className="w-9 h-9 rounded-xl bg-[#24476B] text-white flex items-center justify-center">
              <TrainFront className="w-4 h-4 text-[#F28C38]" />
            </span>
            <span className="font-display">RailConnect</span>
          </Link>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => {
                  const active = isNavItemActive(item, isActive);
                  return `flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all whitespace-nowrap ${
                    active
                      ? 'bg-[#24476B] text-white shadow-xs'
                      : 'text-slate-300/80 hover:text-white hover:bg-white/8'
                  }`;
                }}
              >
                {({ isActive }) => {
                  const active = isNavItemActive(item, isActive);
                  return (
                    <>
                      <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#F28C38]' : ''}`} />
                      <span className="truncate">{item.label}</span>
                    </>
                  );
                }}
              </NavLink>
            );
          })}
        </nav>

        <div className="p-3 border-t border-white/10">
          <div className="px-3.5 py-2.5 mb-2 rounded-xl bg-white/5">
            <p className="text-xs font-semibold text-white truncate">{user?.name}</p>
            <p className="text-[11px] text-slate-300/75 truncate capitalize">{user?.role || 'Passenger'} Account</p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium text-slate-300 hover:text-red-200 hover:bg-white/8 transition-colors"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#142B4A]/55 backdrop-blur-[2px]"
            onClick={() => setSidebarOpen(false)}
          />
          <aside className="relative w-64 max-w-[82vw] bg-[#142B4A] text-slate-200 h-full flex flex-col border-r border-white/10 z-10">
            <div className="h-[68px] px-5 flex items-center justify-between border-b border-white/10">
              <Link to="/" className="flex items-center gap-2.5 text-lg font-extrabold text-white">
                <span className="w-9 h-9 rounded-xl bg-[#24476B] text-white flex items-center justify-center">
                  <TrainFront className="w-4 h-4 text-[#F28C38]" />
                </span>
                <span className="font-display">RailConnect</span>
              </Link>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                className="p-1.5 rounded-lg text-slate-300 hover:bg-white/10 hover:text-white"
                aria-label="Close sidebar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    onClick={() => setSidebarOpen(false)}
                    className={({ isActive }) => {
                      const active = isNavItemActive(item, isActive);
                      return `flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#24476B] text-white'
                          : 'text-slate-300/80 hover:text-white hover:bg-white/8'
                      }`;
                    }}
                  >
                    {({ isActive }) => {
                      const active = isNavItemActive(item, isActive);
                      return (
                        <>
                          <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-[#F28C38]' : ''}`} />
                          <span className="truncate">{item.label}</span>
                        </>
                      );
                    }}
                  </NavLink>
                );
              })}
            </nav>
            <div className="p-3 border-t border-white/10">
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium text-slate-300 hover:text-red-200 hover:bg-white/8"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-[260px] flex flex-col min-w-0">
        <header className="sticky top-0 z-20 h-[68px] bg-white/95 backdrop-blur-md border-b border-slate-200/90 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 rounded-lg text-[#142B4A] hover:bg-[#F4F6F9]"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            {showBack && (
              <button
                type="button"
                onClick={handleBack}
                aria-label={backLabel || 'Go back'}
                title={backLabel || 'Go back'}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-[#142B4A] bg-[#F4F6F9] hover:bg-[#E7ECF3] border border-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{backLabel || 'Back'}</span>
              </button>
            )}
            <div className="min-w-0">
              <h1 className="font-display text-lg font-bold text-[#142B4A] truncate">{title}</h1>
              {subtitle && <p className="text-xs text-[#5B6B7F] truncate hidden sm:block">{subtitle}</p>}
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <div className="text-right hidden sm:block">
              <p className="text-sm font-semibold text-[#1A2433] leading-tight">{user?.name}</p>
              <p className="text-xs text-[#5B6B7F]">
                <span className="capitalize">{user?.role}</span> · {user?.email}
              </p>
            </div>
            {isAdmin ? (
              <Link
                to="/dsa-visualizer"
                className="rc-btn-sheen inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-xl whitespace-nowrap shadow-xs"
              >
                <GitBranch className="w-3.5 h-3.5 text-[#F28C38]" />
                <span>DSA Visualizer</span>
              </Link>
            ) : (
              <Link
                to="/book-ticket"
                className="rc-btn-sheen px-4 py-2 text-xs font-semibold text-white bg-[#F28C38] hover:bg-[#DF7B27] rounded-xl whitespace-nowrap shadow-xs"
              >
                New Booking
              </Link>
            )}
          </div>
        </header>

        <main className="animate-page-enter flex-1 px-4 sm:px-6 lg:px-8 py-8 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
