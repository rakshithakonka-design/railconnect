import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, Download, Ticket } from 'lucide-react';
import DashboardLayout from '../layouts/DashboardLayout';
import { bookingAPI, extractErrorMessage } from '../services/api';
import { downloadGroupTicketPdf } from '../utils/ticketPdf';

export default function ConfirmedTicketsPage() {
  const [bookings, setBookings] = useState([]);
  const [allBookings, setAllBookings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    Promise.all([bookingAPI.list({ status: 'Confirmed' }), bookingAPI.list()])
      .then(([confRes, allRes]) => {
        setBookings(confRes.data?.bookings || []);
        setAllBookings(allRes.data?.bookings || []);
      })
      .catch((err) => setError(extractErrorMessage(err, 'Unable to load confirmed tickets.')))
      .finally(() => setLoading(false));
  }, []);

  const handleDownloadPdf = (booking) => {
    const gpnr = booking.group_pnr || booking.pnr;
    const members = allBookings.filter((item) => (item.group_pnr || item.pnr) === gpnr);
    downloadGroupTicketPdf(members.length > 0 ? members : [booking]);
  };

  return (
    <DashboardLayout
      title="Confirmed Tickets"
      subtitle="View your active confirmed reservations and assigned seat numbers"
    >
      <div className="space-y-6">
        {error && (
          <div className="p-4 text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl">
            {error}
          </div>
        )}

        <section className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
                <CheckCircle2 className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display text-base font-extrabold text-[#142B4A]">
                  Your Confirmed Reservations
                </h2>
                <p className="text-xs text-[#5B6B7F]">
                  Every confirmed ticket holds a unique seat assignment and active PNR
                </p>
              </div>
            </div>
            <Link
              to="/book-ticket"
              className="rc-btn-sheen inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] rounded-xl transition-colors whitespace-nowrap self-start sm:self-auto"
            >
              <Ticket className="w-3.5 h-3.5 text-[#F8B982]" />
              <span>Book Another Ticket</span>
            </Link>
          </div>

          {loading ? (
            <div className="rc-skeleton h-32 rounded-xl" />
          ) : bookings.length === 0 ? (
            <div className="text-center py-10 border border-dashed border-slate-200 rounded-xl">
              <CheckCircle2 className="w-8 h-8 text-slate-300 mx-auto mb-2" />
              <p className="text-sm text-[#5B6B7F] mb-3">
                You do not have any confirmed reservations yet.
              </p>
              <Link
                to="/book-ticket"
                className="inline-flex px-4 py-2 text-xs font-semibold text-white bg-[#142B4A] rounded-xl"
              >
                Book a Seat
              </Link>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-[#5B6B7F]">
                    <th className="py-2.5 pr-4">PNR / Group</th>
                    <th className="py-2.5 pr-4">Passenger</th>
                    <th className="py-2.5 pr-4">Train &amp; Corridor</th>
                    <th className="py-2.5 pr-4">Class</th>
                    <th className="py-2.5 pr-4">Schedule</th>
                    <th className="py-2.5 pr-4">Journey Date</th>
                    <th className="py-2.5 pr-4">Seat</th>
                    <th className="py-2.5 pr-4 text-right">Fare</th>
                    <th className="py-2.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {bookings.map((b) => {
                    const gpnr = b.group_pnr || b.pnr;
                    const isGroup = gpnr !== b.pnr;
                    return (
                      <tr key={b.id} className="hover:bg-[#F8FAFC]">
                        <td className="py-3 pr-4 font-mono text-xs">
                          <div className="font-bold text-[#24476B]">{b.pnr}</div>
                          {isGroup && <div className="text-[11px] text-[#5B6B7F]">Group: {gpnr}</div>}
                        </td>
                        <td className="py-3 pr-4 font-semibold text-[#1A2433]">
                          {b.passenger_name} ({b.passenger_age}y
                          {b.gender ? `/${String(b.gender).charAt(0).toUpperCase()}` : ''})
                        </td>
                        <td className="py-3 pr-4 text-[#5B6B7F]">
                          {b.train_number} · {b.source} &rarr; {b.destination}
                        </td>
                        <td className="py-3 pr-4 font-mono text-xs font-bold text-[#142B4A]">
                          {b.travel_class || '3A'}
                        </td>
                        <td className="py-3 pr-4 tabular-nums text-[#5B6B7F]">
                          {b.departure_time} &ndash; {b.arrival_time}
                        </td>
                        <td className="py-3 pr-4 tabular-nums text-[#5B6B7F]">{b.journey_date}</td>
                        <td className="py-3 pr-4 tabular-nums font-bold text-emerald-700">
                          <div>{b.travel_class || '3A'}-#{b.seat_number}</div>
                          {b.berth_type && (
                            <div className="text-[11px] font-normal text-[#5B6B7F]">{b.berth_type}</div>
                          )}
                        </td>
                        <td className="py-3 pr-4 text-right tabular-nums text-[#1A2433]">
                          &#8377;{b.fare_paid || b.fare || 0}
                        </td>
                        <td className="py-3 text-right whitespace-nowrap space-x-3">
                          <button
                            type="button"
                            onClick={() => handleDownloadPdf(b)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#24476B] hover:text-[#F28C38]"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>{isGroup ? 'Group PDF' : 'PDF'}</span>
                          </button>
                          <Link
                            to={`/cancel-ticket?pnr=${encodeURIComponent(b.pnr)}`}
                            className="text-xs font-semibold text-red-700 hover:underline"
                          >
                            Cancel
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </DashboardLayout>
  );
}
