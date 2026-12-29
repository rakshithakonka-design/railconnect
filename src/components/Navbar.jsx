import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Menu, TrainFront, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export default function Navbar() {
  const { user } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const location = useLocation();
  const isHome = location.pathname === '/';

  const navLinks = user
    ? user.role === 'admin'
      ? [
          { label: 'Home', to: '/' },
          { label: 'Search Trains', to: '/search-trains' },
          { label: 'DSA Visualizer', to: '/dsa-visualizer' },
        ]
      : [
          { label: 'Home', to: '/' },
          { label: 'Search Trains', to: '/search-trains' },
          { label: 'My Bookings', to: '/my-bookings' },
        ]
    : [
        { label: 'Home', to: '/' },
        { label: 'Features', to: isHome ? '#features' : '/#features', isHash: isHome },
        { label: 'How It Works', to: isHome ? '#how-it-works' : '/#how-it-works', isHash: isHome },
        { label: 'About', to: isHome ? '#about' : '/#about', isHash: isHome },
      ];

  const dashboardPath = user?.role === 'admin' ? '/admin' : '/dashboard';
  const dashboardLabel = user?.role === 'admin' ? 'Admin Console' : 'Dashboard';

  return (
    <header className="sticky top-0 z-40 bg-white/95 backdrop-blur-md border-b border-slate-200/90">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-[68px] flex items-center justify-between gap-8">
        {/* Zone 1: Brand Wordmark */}
        <Link
          to="/"
          className="flex items-center gap-2.5 text-lg font-extrabold tracking-tight text-[#142B4A] whitespace-nowrap shrink-0"
        >
          <span className="w-9 h-9 rounded-xl bg-[#142B4A] text-white flex items-center justify-center shadow-xs">
            <TrainFront className="w-4 h-4 text-[#F28C38]" />
          </span>
          <span className="font-display">RailConnect</span>
        </Link>

        {/* Zone 2: Concise single-line navigation links */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#5B6B7F]">
          {navLinks.map((item) =>
            item.isHash ? (
              <a
                key={item.label}
                href={item.to}
                className="rc-nav-link hover:text-[#142B4A] transition-colors whitespace-nowrap shrink-0"
              >
                {item.label}
              </a>
            ) : (
              <Link
                key={item.label}
                to={item.to}
                className={`rc-nav-link hover:text-[#142B4A] transition-colors whitespace-nowrap shrink-0 ${
                  location.pathname === item.to ? 'text-[#142B4A] font-semibold' : ''
                }`}
              >
                {item.label}
              </Link>
            )
          )}
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="hidden md:flex items-center gap-3 shrink-0">
          {user ? (
            <Link
              to={dashboardPath}
              className="rc-btn-sheen px-5 py-2.5 text-sm font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-xl whitespace-nowrap shrink-0 shadow-xs"
            >
              {dashboardLabel}
            </Link>
          ) : (
            <Link
              to="/login"
              className="rc-btn-sheen px-5 py-2.5 text-sm font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-xl whitespace-nowrap shrink-0 shadow-xs"
            >
              Login / Register
            </Link>
          )}
        </div>

        {/* Mobile toggle */}
        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          className="md:hidden p-2 rounded-lg text-[#142B4A] hover:bg-[#F4F6F9]"
          aria-label="Toggle navigation menu"
        >
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {/* Mobile Dropdown */}
      {mobileOpen && (
        <div className="md:hidden border-t border-slate-200 bg-white px-4 py-4 space-y-3 shadow-lg">
          <div className="flex flex-col space-y-1">
            {navLinks.map((item) =>
              item.isHash ? (
                <a
                  key={item.label}
                  href={item.to}
                  onClick={() => setMobileOpen(false)}
                  className="py-2 text-sm font-medium text-[#5B6B7F] hover:text-[#142B4A]"
                >
                  {item.label}
                </a>
              ) : (
                <Link
                  key={item.label}
                  to={item.to}
                  onClick={() => setMobileOpen(false)}
                  className="py-2 text-sm font-medium text-[#5B6B7F] hover:text-[#142B4A]"
                >
                  {item.label}
                </Link>
              )
            )}
          </div>
          <div className="pt-3 border-t border-slate-100 flex items-center gap-3">
            {user ? (
              <Link
                to={dashboardPath}
                onClick={() => setMobileOpen(false)}
                className="w-full text-center px-4 py-2.5 text-sm font-semibold text-white bg-[#142B4A] rounded-xl"
              >
                {dashboardLabel}
              </Link>
            ) : (
              <>
                <Link
                  to="/login"
                  onClick={() => setMobileOpen(false)}
                  className="flex-1 text-center px-4 py-2.5 text-sm font-medium text-[#142B4A] border border-slate-300 rounded-xl"
                >
                  Sign In
                </Link>
                <Link
                  to="/register"
                  onClick={() => setMobileOpen(false)}
                  className="flex-1 text-center px-4 py-2.5 text-sm font-semibold text-white bg-[#142B4A] rounded-xl"
                >
                  Register
                </Link>
              </>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
