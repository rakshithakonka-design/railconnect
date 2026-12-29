import { Link } from 'react-router-dom';
import { TrainFront } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export default function Footer() {
  const { user } = useAuth();

  return (
    <footer id="about" className="bg-[#142B4A] text-slate-200 border-t border-[#24476B]/60">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-10">
          {/* Brand Summary */}
          <div className="space-y-4">
            <Link to="/" className="inline-flex items-center gap-2.5 text-white font-extrabold text-lg">
              <span className="w-9 h-9 rounded-xl bg-[#24476B] text-white flex items-center justify-center">
                <TrainFront className="w-4 h-4 text-[#F28C38]" />
              </span>
              <span className="font-display">RailConnect</span>
            </Link>
            <p className="text-sm text-slate-300/85 leading-relaxed max-w-xs">
              Modern railway reservation and waiting-list management built for seamless passenger travel and transparent FIFO seat allocation.
            </p>
          </div>

          {/* Platform */}
          <div>
            <h3 className="text-sm font-semibold text-white mb-4">Platform</h3>
            <ul className="space-y-2.5 text-sm text-slate-300/80">
              <li>
                <a href="/#popular-routes" className="hover:text-[#F8B982] transition-colors">
                  Popular Routes
                </a>
              </li>
              <li>
                <a href="/#features" className="hover:text-[#F8B982] transition-colors">
                  Why RailConnect
                </a>
              </li>
              <li>
                <a href="/#how-it-works" className="hover:text-[#F8B982] transition-colors">
                  How It Works
                </a>
              </li>
              {user?.role === 'admin' && (
                <li>
                  <Link to="/dsa-visualizer" className="hover:text-[#F8B982] transition-colors">
                    DSA Visualizer
                  </Link>
                </li>
              )}
            </ul>
          </div>

          {/* Passenger Portal */}
          <div>
            <h3 className="text-sm font-semibold text-white mb-4">Passenger Portal</h3>
            <ul className="space-y-2.5 text-sm text-slate-300/80">
              {user ? (
                <>
                  <li>
                    <Link to="/dashboard" className="hover:text-[#F8B982] transition-colors">
                      Dashboard
                    </Link>
                  </li>
                  <li>
                    <Link to="/search-trains" className="hover:text-[#F8B982] transition-colors">
                      Search Trains
                    </Link>
                  </li>
                  <li>
                    <Link to="/my-bookings" className="hover:text-[#F8B982] transition-colors">
                      My Bookings
                    </Link>
                  </li>
                </>
              ) : (
                <>
                  <li>
                    <Link to="/login" className="hover:text-[#F8B982] transition-colors">
                      Sign In to Account
                    </Link>
                  </li>
                  <li>
                    <Link to="/register" className="hover:text-[#F8B982] transition-colors">
                      Create Account
                    </Link>
                  </li>
                </>
              )}
            </ul>
          </div>

          {/* Contact Info */}
          <div>
            <h3 className="text-sm font-semibold text-white mb-4">Customer Care</h3>
            <ul className="space-y-2.5 text-sm text-slate-300/80">
              <li>support@railconnect.example</li>
              <li className="tabular-nums">+91 1800-000-2026</li>
              <li>24/7 Reservation &amp; PNR Assistance</li>
              <li className="text-slate-400 text-xs pt-1">Independent academic reservation system (not live Indian Railways)</li>
            </ul>
          </div>
        </div>

        <div className="mt-12 pt-8 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-400">
          <p>&copy; {new Date().getFullYear()} RailConnect. All rights reserved.</p>
          <p>Passenger Reservations · Waiting List Tracking · Priority Desk</p>
        </div>
      </div>
    </footer>
  );
}
