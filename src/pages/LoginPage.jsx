import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ArrowRight, Eye, EyeOff, Lock, Mail, TrainFront } from 'lucide-react';
import Navbar from '../components/Navbar';
import ResilientImage from '../components/ResilientImage';
import { useAuth } from '../context/AuthContext';
import { extractErrorMessage } from '../services/api';
import concourseImg from '../assets/images/station_concourse_modern_1797437879099.jpg';

const CONCOURSE_IMG = concourseImg;

export default function LoginPage() {
  const { login, sessionNotice } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

  const [email, setEmail] = useState(searchParams.get('email') || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password) {
      setError('Please enter both your email address and password.');
      return;
    }

    setSubmitting(true);
    try {
      const data = await login({ email: email.trim(), password });
      const roleTarget = data?.user?.role === 'admin' ? '/admin' : '/dashboard';
      navigate(location.state?.from || roleTarget, { replace: true });
    } catch (err) {
      setError(extractErrorMessage(err, 'Invalid credentials. Please try again.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F4F6F9]">
      <Navbar />

      <main className="animate-page-enter flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-12 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-[0_24px_55px_-28px_rgba(20,43,74,0.28)]">
          {/* Visual Column */}
          <div className="lg:col-span-5 relative min-h-[260px] bg-[#142B4A] text-white flex flex-col justify-between p-8 sm:p-10">
            <ResilientImage
              src={CONCOURSE_IMG}
              alt="RailConnect railway terminal concourse"
              className="absolute inset-0 w-full h-full object-cover opacity-35"
              fallbackTitle="RailConnect Portal"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#142B4A] via-[#142B4A]/65 to-[#142B4A]/50" />
            <div className="relative z-10 flex items-center gap-2.5 text-lg font-extrabold">
              <TrainFront className="w-5 h-5 text-[#F28C38]" />
              <span className="font-display">RailConnect</span>
            </div>
            <div className="relative z-10 space-y-3 mt-12">
              <h1 className="font-display text-2xl sm:text-3xl font-bold leading-snug">
                Sign in to manage bookings, waiting lists, and priority queues.
              </h1>
              <p className="text-sm text-slate-200/90 leading-relaxed">
                Access real-time train seat availability, track PNR promotions, and download group e-tickets.
              </p>
            </div>
          </div>

          {/* Form Column */}
          <div className="lg:col-span-7 p-8 sm:p-12">
            <div className="max-w-md mx-auto">
              <h2 className="font-display text-2xl font-extrabold text-[#142B4A]">Sign In</h2>
              <p className="text-sm text-[#5B6B7F] mt-1">
                Sign in with your passenger or admin account. New here?{' '}
                <Link to="/register" className="font-semibold text-[#24476B] hover:text-[#F28C38] hover:underline">
                  Create a passenger account
                </Link>
              </p>

              {sessionNotice && !error && (
                <div className="mt-5 p-3.5 text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-xl">
                  {sessionNotice}
                </div>
              )}

              {error && (
                <div className="mt-5 p-3.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl space-y-1.5">
                  <p>{error}</p>
                  <p className="text-xs text-red-700">
                    New here or need a fresh account?{' '}
                    <Link
                      to="/register"
                      className="font-semibold underline hover:text-red-950"
                    >
                      Create a passenger account
                    </Link>
                  </p>
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                <div>
                  <label htmlFor="login-email" className="block text-xs font-semibold text-[#1A2433] mb-1.5">
                    Email Address
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#5B6B7F] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="login-email"
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full pl-10 pr-3 py-3 text-sm bg-[#F4F6F9] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B] focus:bg-white transition-colors"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="login-password" className="block text-xs font-semibold text-[#1A2433] mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#5B6B7F] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full pl-10 pr-10 py-3 text-sm bg-[#F4F6F9] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B] focus:bg-white transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#5B6B7F] hover:text-[#142B4A] rounded-lg"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="rc-btn-sheen w-full inline-flex items-center justify-center gap-2 py-3 px-4 text-sm font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] disabled:opacity-60 rounded-xl transition-colors"
                >
                  <span>{submitting ? 'Signing in...' : 'Sign In'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
