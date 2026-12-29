import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Layers,
  MapPin,
  ShieldCheck,
  Ticket,
  Zap,
} from 'lucide-react';
import Navbar from '../components/Navbar';
import Footer from '../components/Footer';
import AnimatedCounter from '../components/AnimatedCounter';
import AnimatedTrainTrack from '../components/AnimatedTrainTrack';
import ResilientImage from '../components/ResilientImage';
import Reveal from '../components/Reveal';
import ScrollProgressBar from '../components/ScrollProgressBar';
import { useAuth } from '../context/AuthContext';
import { publicAPI } from '../services/api';
import heroImg from '../assets/images/hero_scenic_express_1798282102666.jpg';
import coachImg from '../assets/images/coach_interior_modern_1798282102793.jpg';
import coastalImg from '../assets/images/coastal_rail_sunset_1798282103574.jpg';
import terminalImg from '../assets/images/hero_modern_train_1797437878982.jpg';
import viaductImg from '../assets/images/route_scenic_express_1797437877394.jpg';

const HERO_IMG = heroImg;
const COACH_IMG = coachImg;
const COASTAL_IMG = coastalImg;
const TERMINAL_IMG = terminalImg;
const VIADUCT_IMG = viaductImg;

const ROUTE_IMAGES = [COASTAL_IMG, VIADUCT_IMG, TERMINAL_IMG, HERO_IMG, COACH_IMG];

const MARQUEE_CITIES = [
  'New Delhi',
  'Mumbai Central',
  'Bengaluru',
  'Hyderabad',
  'Chennai Central',
  'Kolkata',
  'Guwahati',
  'Dibrugarh',
  'Varanasi',
  'Lucknow',
  'Katra',
  'Chandigarh',
  'Jodhpur',
  'Jaipur',
  'Ahmedabad',
  'Pune',
  'Madgaon (Goa)',
  'Thiruvananthapuram',
  'Ernakulam',
  'Mysuru',
  'Visakhapatnam',
  'Bhubaneswar',
  'Puri',
  'Patna',
  'Raipur',
];

function getDefaultDate() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.toISOString().split('T')[0];
}

export default function LandingPage() {
  const { user } = useAuth();
  const defaultDate = useMemo(() => getDefaultDate(), []);

  const [stats, setStats] = useState({
    total_trains: 12,
    total_bookings: 10,
    total_passengers: 5,
    available_seats: 168,
  });
  const [popularRoutes, setPopularRoutes] = useState([]);
  const [featuredTrains, setFeaturedTrains] = useState([]);

  useEffect(() => {
    publicAPI
      .overview()
      .then((res) => {
        if (res.data?.stats) setStats(res.data.stats);
        if (res.data?.popular_routes) setPopularRoutes(res.data.popular_routes);
        if (res.data?.featured_trains) setFeaturedTrains(res.data.featured_trains);
      })
      .catch(() => {});
  }, []);

  const dashboardPath = user?.role === 'admin' ? '/admin' : '/dashboard';

  return (
    <div id="top" className="min-h-screen flex flex-col bg-[#F4F6F9] text-[#1A2433]">
      <ScrollProgressBar />
      <Navbar />

      <main className="flex-1">
        {/* HERO SECTION */}
        <section className="relative bg-[#142B4A] text-white overflow-hidden pb-20 lg:pb-24">
          <div className="absolute inset-0">
            <ResilientImage
              src={HERO_IMG}
              alt="Modern passenger express train crossing a scenic viaduct at golden hour"
              className="w-full h-full object-cover animate-ken-burns"
              fallbackTitle="RailConnect Express Network"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#142B4A]/92 via-[#142B4A]/76 to-[#142B4A]/45" />
            <div className="absolute inset-0 bg-gradient-to-t from-[#142B4A] via-transparent to-[#142B4A]/40" />
          </div>

          <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-16 lg:pt-24">
            <div className="max-w-2xl animate-hero-up">
              <p className="text-xs font-semibold tracking-[0.14em] uppercase text-[#F8B982] mb-4">
                RailConnect Reservation Platform
              </p>
              <h1
                className="font-display font-extrabold tracking-tight text-white leading-[1.06]"
                style={{ fontSize: 'clamp(2.6rem, 5.2vw, 4.35rem)' }}
              >
                Your Journey, Our Priority.
              </h1>
              <p className="mt-5 text-base sm:text-lg text-slate-200/95 max-w-xl leading-relaxed">
                Book smarter, travel easier. Experience seamless railway reservations with
                intelligent waiting-list management.
              </p>

              <div className="mt-7 flex flex-wrap items-center gap-3.5">
                {user ? (
                  <Link
                    to={dashboardPath}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white border border-white/30 bg-white/10 hover:bg-white/20 rounded-xl transition-colors whitespace-nowrap"
                  >
                    <span>Open Dashboard</span>
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                ) : (
                  <>
                    <Link
                      to="/register"
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white border border-white/30 bg-white/10 hover:bg-white/20 rounded-xl transition-colors whitespace-nowrap"
                    >
                      <Ticket className="w-4 h-4 text-[#F8B982]" />
                      <span>Create Passenger Account</span>
                    </Link>
                    <Link
                      to="/login"
                      className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-200 hover:text-white transition-colors px-2"
                    >
                      <span>Already a member? Sign in</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </>
                )}
              </div>
            </div>

            {/* LIVE PLATFORM STATISTICS */}
            <div className="mt-14 grid grid-cols-2 lg:grid-cols-4 gap-6 border-t border-white/15 pt-8">
              <div>
                <p className="font-display text-3xl sm:text-4xl font-extrabold text-white tabular-nums">
                  <AnimatedCounter target={stats.total_trains} />
                </p>
                <p className="text-sm text-slate-300 mt-1">Active Express Trains</p>
              </div>
              <div>
                <p className="font-display text-3xl sm:text-4xl font-extrabold text-white tabular-nums">
                  <AnimatedCounter target={stats.total_bookings} />
                </p>
                <p className="text-sm text-slate-300 mt-1">Total Reservations</p>
              </div>
              <div>
                <p className="font-display text-3xl sm:text-4xl font-extrabold text-white tabular-nums">
                  <AnimatedCounter target={stats.total_passengers} />
                </p>
                <p className="text-sm text-slate-300 mt-1">Registered Passengers</p>
              </div>
              <div>
                <p className="font-display text-3xl sm:text-4xl font-extrabold text-[#F8B982] tabular-nums">
                  <AnimatedCounter target={stats.available_seats} />
                </p>
                <p className="text-sm text-slate-300 mt-1">Open Seats Available</p>
              </div>
            </div>
          </div>
        </section>

        {/* CORRIDOR MARQUEE */}
        <section className="bg-white border-b border-slate-200 py-4 overflow-hidden">
          <div className="animate-marquee flex items-center gap-10 whitespace-nowrap text-xs font-semibold text-[#5B6B7F]">
            {[...MARQUEE_CITIES, ...MARQUEE_CITIES].map((city, idx) => (
              <span key={`${city}-${idx}`} className="inline-flex items-center gap-2">
                <MapPin className="w-3.5 h-3.5 text-[#F28C38]" />
                <span>{city}</span>
              </span>
            ))}
          </div>
        </section>

        {/* POPULAR ROUTES */}
        {popularRoutes.length > 0 && (
          <section id="popular-routes" className="py-20 bg-[#F4F6F9]">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
              <Reveal className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-10">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#F28C38] mb-2">
                    Popular Corridors
                  </p>
                  <h2 className="font-display text-3xl sm:text-4xl font-extrabold text-[#142B4A] tracking-tight">
                    Popular Routes
                  </h2>
                </div>
                <Link
                  to={user ? '/search-trains' : '/login'}
                  className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#24476B] hover:text-[#142B4A] whitespace-nowrap"
                >
                  <span>{user ? 'Explore All Trains' : 'Sign In to Search Trains'}</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </Reveal>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {popularRoutes.map((route, idx) => {
                  const target = `/search-trains?source=${encodeURIComponent(route.source)}&destination=${encodeURIComponent(route.destination)}&date=${defaultDate}`;
                  return (
                    <Reveal key={route.corridor} delay={idx * 55}>
                      <Link
                        to={user ? target : '/login'}
                        state={user ? undefined : { from: target }}
                        className="rc-card-interactive group block rounded-2xl overflow-hidden bg-white border border-slate-200/90 shadow-xs"
                      >
                        <div className="relative h-44 bg-[#142B4A] overflow-hidden">
                          <ResilientImage
                            src={ROUTE_IMAGES[idx % ROUTE_IMAGES.length]}
                            alt={`${route.source} to ${route.destination} railway corridor`}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                            fallbackTitle={route.corridor}
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-[#142B4A]/85 via-[#142B4A]/20 to-transparent" />
                          <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-white">
                            <span className="font-mono text-xs font-semibold text-[#F8B982]">
                              {route.corridor}
                            </span>
                            <span className="text-xs text-slate-200 tabular-nums">
                              {route.duration}
                            </span>
                          </div>
                        </div>

                        <div className="p-5">
                          <h3 className="font-display text-lg font-bold text-[#142B4A] group-hover:text-[#24476B] transition-colors">
                            {route.source} &rarr; {route.destination}
                          </h3>
                          <div className="mt-4 pt-3.5 border-t border-slate-100 flex items-center justify-between text-sm">
                            <span className="text-[#5B6B7F]">
                              Starting{' '}
                              <strong className="text-[#142B4A] tabular-nums font-bold">
                                &#8377;{route.starting_fare}
                              </strong>
                            </span>
                            <span className="inline-flex items-center gap-1 font-semibold text-[#F28C38] group-hover:translate-x-1 transition-transform">
                              <span>{user ? 'View Trains' : 'Sign In'}</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </span>
                          </div>
                        </div>
                      </Link>
                    </Reveal>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* FEATURED TRAINS */}
        {featuredTrains.length > 0 && (
          <section className="py-20 bg-white border-y border-slate-200">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
              <Reveal className="mb-10">
                <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#24476B] mb-2">
                  Daily Express Fleet
                </p>
                <h2 className="font-display text-3xl sm:text-4xl font-extrabold text-[#142B4A] tracking-tight">
                  Featured Trains
                </h2>
              </Reveal>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {featuredTrains.map((train, idx) => {
                  const bookTarget = `/book-ticket?trainId=${train.id}&date=${defaultDate}`;
                  return (
                    <Reveal key={train.id} delay={idx * 55}>
                      <div className="rc-card-interactive h-full flex flex-col justify-between p-6 rounded-2xl border border-slate-200 bg-white shadow-xs">
                        <div>
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-mono font-semibold text-[#24476B]">
                              #{train.train_number}
                            </span>
                            <span
                              className={`font-semibold ${
                                train.available_seats > 4
                                  ? 'text-emerald-700'
                                  : train.available_seats > 0
                                    ? 'text-[#D97706]'
                                    : 'text-[#C2410C]'
                              }`}
                            >
                              {train.available_seats > 4
                                ? `${train.available_seats} seats open`
                                : train.available_seats > 0
                                  ? `Limited · ${train.available_seats} left`
                                  : 'Waiting List'}
                            </span>
                          </div>
                          <h3 className="font-display text-lg font-bold text-[#142B4A] mt-2">
                            {train.train_name}
                          </h3>
                          <p className="text-xs text-[#5B6B7F] mt-1">
                            {train.source} · {train.destination} · {train.stop_count} stops
                          </p>

                          <div className="mt-5 flex items-center justify-between text-sm bg-[#F4F6F9] rounded-xl px-4 py-3.5 border border-slate-100">
                            <div>
                              <p className="font-mono font-bold text-[#142B4A] text-base tabular-nums">
                                {train.departure_time}
                              </p>
                              <p className="text-[11px] font-medium text-[#5B6B7F]">{train.source_code}</p>
                            </div>
                            <div className="flex flex-col items-center px-2">
                              <span className="text-[11px] text-[#5B6B7F] font-medium tabular-nums">
                                {train.duration}
                              </span>
                              <span className="w-14 h-px bg-slate-300 mt-1" />
                            </div>
                            <div className="text-right">
                              <p className="font-mono font-bold text-[#142B4A] text-base tabular-nums">
                                {train.arrival_time}
                              </p>
                              <p className="text-[11px] font-medium text-[#5B6B7F]">{train.destination_code}</p>
                            </div>
                          </div>
                        </div>

                        <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between">
                          <span className="text-sm text-[#5B6B7F]">
                            From{' '}
                            <strong className="text-[#142B4A] tabular-nums font-bold">
                              &#8377;{train.fare}
                            </strong>
                          </span>
                          <Link
                            to={user ? (user.role === 'admin' ? '/admin' : bookTarget) : '/login'}
                            state={user ? undefined : { from: bookTarget }}
                            className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#142B4A] hover:text-[#F28C38] transition-colors"
                          >
                            <span>
                              {user ? (user.role === 'admin' ? 'Manage Fleet' : 'Book Now') : 'Sign In to Book'}
                            </span>
                            <ArrowRight className="w-4 h-4" />
                          </Link>
                        </div>
                      </div>
                    </Reveal>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {/* WHY CHOOSE RAILCONNECT */}
        <section id="features" className="py-20 bg-[#F4F6F9]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
            <Reveal className="lg:col-span-6 space-y-6">
              <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#F28C38]">
                Why Choose RailConnect
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-extrabold text-[#142B4A] tracking-tight leading-tight">
                Engineered for dependable journeys and fair seat allocation
              </h2>
              <p className="text-sm sm:text-base text-[#5B6B7F] leading-relaxed">
                Every reservation runs through an atomic booking engine backed by custom linked
                lists, per-date FIFO waiting queues, and binary max-heap priority processing.
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                {[
                  {
                    icon: Layers,
                    title: 'Structured Route Stops',
                    desc: 'Accurate intermediate stops, timings, and corridor distances on every train.',
                  },
                  {
                    icon: Clock,
                    title: 'Strict FIFO Waitlists',
                    desc: 'Separate waiting queues per train, date, and class guarantee fair promotion order.',
                  },
                  {
                    icon: Zap,
                    title: 'Group Bookings (1–6)',
                    desc: 'Reserve multiple passengers under one group PNR with PDF e-ticket generation.',
                  },
                  {
                    icon: ShieldCheck,
                    title: 'Protected Sessions',
                    desc: 'Salted credential hashing and role-based passenger and admin consoles.',
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.title}
                      className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-2"
                    >
                      <div className="w-9 h-9 rounded-xl bg-[#142B4A] text-white flex items-center justify-center">
                        <Icon className="w-4 h-4 text-[#F28C38]" />
                      </div>
                      <h3 className="text-sm font-bold text-[#142B4A]">{item.title}</h3>
                      <p className="text-xs text-[#5B6B7F] leading-relaxed">{item.desc}</p>
                    </div>
                  );
                })}
              </div>

              <div className="pt-2 flex flex-wrap gap-3">
                <Link
                  to={user ? '/search-trains' : '/register'}
                  className="rc-btn-sheen inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-xl transition-colors"
                >
                  <CheckCircle2 className="w-4 h-4 text-[#F28C38]" />
                  <span>{user ? 'Search Trains Now' : 'Create Free Account'}</span>
                </Link>
              </div>
            </Reveal>

            <Reveal className="lg:col-span-6" delay={120}>
              <div className="rounded-3xl overflow-hidden border border-slate-200 shadow-[0_24px_50px_-22px_rgba(20,43,74,0.3)] bg-[#142B4A]">
                <ResilientImage
                  src={COACH_IMG}
                  alt="Modern AC railway coach interior with navy reclining seats"
                  className="w-full h-[420px] object-cover"
                  fallbackTitle="Modern Coach Comfort"
                />
              </div>
            </Reveal>
          </div>
        </section>

        {/* ANIMATED CORRIDOR TRACK */}
        <section className="py-10 bg-white border-y border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <AnimatedTrainTrack />
          </div>
        </section>

        {/* HOW IT WORKS */}
        <section id="how-it-works" className="py-20 bg-[#142B4A] text-white">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <Reveal className="max-w-2xl mb-14">
              <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#F8B982] mb-2">
                How It Works
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight">
                From search to confirmed ticket in four steps
              </h2>
            </Reveal>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              {[
                {
                  num: '01',
                  title: 'Sign In & Search',
                  desc: 'Enter source, destination, date, class, and passenger count to explore matching corridors.',
                },
                {
                  num: '02',
                  title: 'Add Passengers & Coach',
                  desc: 'Add 1–6 travellers in one group PNR and pick berth preferences on the visual coach layout.',
                },
                {
                  num: '03',
                  title: 'Instant or WL Queue',
                  desc: 'Open seats confirm immediately; full classes place you fairly into a FIFO waiting queue.',
                },
                {
                  num: '04',
                  title: 'Auto Promotion & PDF',
                  desc: 'Cancellations promote WL1 automatically. Download crisp group e-tickets anytime.',
                },
              ].map((step, idx) => (
                <Reveal key={step.num} delay={idx * 70}>
                  <div className="p-6 rounded-2xl border border-white/12 bg-[#24476B]/55 h-full">
                    <span className="font-mono text-sm font-bold text-[#F28C38]">{step.num}</span>
                    <h3 className="font-display text-lg font-bold text-white mt-3">{step.title}</h3>
                    <p className="text-sm text-slate-200/85 mt-2 leading-relaxed">{step.desc}</p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
