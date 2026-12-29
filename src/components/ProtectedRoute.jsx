import { Link, Navigate, useLocation } from 'react-router-dom';
import { ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export default function ProtectedRoute({
  children,
  requireAdmin = false,
  requirePassenger = false,
  showDenied = false,
}) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F6F9]">
        <div className="text-sm font-medium text-[#5B6B7F]">Checking session...</div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname + location.search }} replace />;
  }

  if (requirePassenger && user.role === 'admin') {
    if (showDenied) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F4F6F9] p-4">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-8 text-center shadow-sm space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-[#FEF1E4] text-[#C2410C] flex items-center justify-center mx-auto">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h1 className="font-display text-xl font-extrabold text-[#142B4A]">
                Passenger Account Only
              </h1>
              <p className="text-sm text-[#5B6B7F] leading-relaxed">
                Admin accounts manage trains, waiting lists, and operations and cannot book passenger tickets. Please sign in with a passenger account to make a reservation.
              </p>
            </div>
            <div className="pt-2 flex items-center justify-center gap-3">
              <Link
                to="/admin"
                className="rc-btn-sheen px-5 py-2.5 text-sm font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-xl transition-colors"
              >
                Admin Console
              </Link>
              <Link
                to="/dsa-visualizer"
                className="px-4 py-2.5 text-sm font-semibold text-[#142B4A] bg-[#F4F6F9] hover:bg-[#E7ECF3] rounded-xl transition-colors"
              >
                DSA Visualizer
              </Link>
            </div>
          </div>
        </div>
      );
    }
    return <Navigate to="/admin" replace />;
  }

  if (requireAdmin && user.role !== 'admin') {
    if (showDenied) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F4F6F9] p-4">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-2xl p-8 text-center shadow-sm space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-red-50 text-red-700 flex items-center justify-center mx-auto">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h1 className="font-display text-xl font-extrabold text-[#142B4A]">
                Admin Access Required
              </h1>
              <p className="text-sm text-[#5B6B7F] leading-relaxed">
                The DSA Visualizer is restricted to authenticated Admin accounts only. Passenger accounts cannot access this section.
              </p>
            </div>
            <div className="pt-2 flex items-center justify-center gap-3">
              <Link
                to="/dashboard"
                className="rc-btn-sheen px-5 py-2.5 text-sm font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-xl transition-colors"
              >
                Back to Dashboard
              </Link>
              <Link
                to="/search-trains"
                className="px-4 py-2.5 text-sm font-semibold text-[#142B4A] bg-[#F4F6F9] hover:bg-[#E7ECF3] rounded-xl transition-colors"
              >
                Search Trains
              </Link>
            </div>
          </div>
        </div>
      );
    }
    return <Navigate to="/dashboard" replace />;
  }

  return children;
}
