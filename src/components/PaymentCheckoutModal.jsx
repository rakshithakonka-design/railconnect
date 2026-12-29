import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Building2, CheckCircle2, CreditCard, ShieldCheck, Smartphone, X } from 'lucide-react';

const METHODS = [
  { id: 'upi', label: 'UPI', desc: 'Simulated UPI', icon: Smartphone },
  { id: 'card', label: 'Card', desc: 'Simulated Card', icon: CreditCard },
  { id: 'netbanking', label: 'Net Banking', desc: 'Simulated Bank', icon: Building2 },
];

export default function PaymentCheckoutModal({
  session,
  processing,
  error,
  onConfirm,
  onCancel,
}) {
  const [method, setMethod] = useState('upi');

  useEffect(() => {
    if (!session) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !processing) onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [session, processing, onCancel]);

  if (!session || typeof document === 'undefined') return null;

  const order = session.order;
  const expectedRac = Number(session.expected_rac_count || 0);
  const expectedWait = Number(session.expected_waitlisted_count || 0);
  const expectedConf = Number(session.expected_confirmed_count || 0);

  return createPortal(
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-[#142B4A]/70 backdrop-blur-sm overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reservation-modal-title"
      onClick={() => !processing && onCancel()}
    >
      <div
        className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-[#142B4A] text-white px-6 py-5 flex items-start justify-between gap-4">
          <div>
            <p className="text-[11px] font-semibold text-[#F8B982] tracking-wide">
              Simulated Reservation Checkout
            </p>
            <h2 id="reservation-modal-title" className="font-display text-lg font-extrabold mt-1">
              Confirm Reservation
            </h2>
            <p className="text-xs text-slate-300 font-mono mt-0.5">{order.order_id}</p>
          </div>
          <button
            type="button"
            disabled={processing}
            onClick={onCancel}
            aria-label="Cancel confirmation"
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 disabled:opacity-50 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Summary */}
          <div className="rounded-xl bg-[#F4F6F9] border border-slate-200 p-4 space-y-2 text-sm">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#5B6B7F]">Train</span>
              <span className="font-semibold text-[#142B4A] text-right">
                {session.train_number} · {session.train_name}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#5B6B7F]">Route</span>
              <span className="text-[#1A2433]">{session.route}</span>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#5B6B7F]">Passengers &amp; Date</span>
              <span className="text-[#1A2433] tabular-nums text-right">
                {session.passenger_count || order.passenger_count || 1} passenger(s) · {order.journey_date}
              </span>
            </div>
            {Array.isArray(order.passengers) && order.passengers.length > 0 && (
              <div className="pt-1.5 pb-1 border-t border-slate-200/80 space-y-1">
                {order.passengers.map((p, idx) => (
                  <div key={`${p.name}-${idx}`} className="flex items-center justify-between text-xs text-[#5B6B7F]">
                    <span>
                      {idx + 1}. <strong className="text-[#1A2433]">{p.name}</strong> ({p.age}y, {p.gender})
                    </span>
                    <span className="text-[11px]">{p.berth_preference || 'No Preference'}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="flex items-center justify-between gap-3">
              <span className="text-[#5B6B7F]">Class / Allocation</span>
              <span className="font-semibold text-[#1A2433] text-right">
                {order.travel_class} ·{' '}
                {expectedWait === 0 && expectedRac === 0 ? (
                  <span className="text-emerald-700">{expectedConf || 1} Confirmed</span>
                ) : expectedConf > 0 ? (
                  <span className="text-amber-700">
                    {expectedConf} Conf{expectedRac > 0 ? ` · ${expectedRac} RAC` : ''}{expectedWait > 0 ? ` · ${expectedWait} WL` : ''}
                  </span>
                ) : expectedRac > 0 ? (
                  <span className="text-sky-700">
                    {expectedRac} RAC{expectedWait > 0 ? ` · ${expectedWait} WL` : ''}
                  </span>
                ) : (
                  <span className="text-[#C2410C]">
                    {expectedWait > 1
                      ? `WL${session.expected_wl}–WL${session.expected_wl_end}`
                      : `Waitlist WL${session.expected_wl}`}
                  </span>
                )}
              </span>
            </div>
            <div className="pt-2.5 border-t border-slate-200 flex items-center justify-between">
              <div>
                <span className="font-bold text-[#142B4A]">Total Fare</span>
                {(session.passenger_count || 1) > 1 && session.unit_fare > 0 && (
                  <p className="text-[11px] text-[#5B6B7F] tabular-nums">
                    &#8377;{session.unit_fare} &times; {session.passenger_count} passengers
                  </p>
                )}
              </div>
              <span className="font-display text-2xl font-extrabold text-[#142B4A] tabular-nums">
                &#8377;{order.amount_inr}
              </span>
            </div>
          </div>

          {/* Simulated method selection */}
          <div className="space-y-2">
            <p className="text-xs font-semibold text-[#142B4A]">Select Simulated Method</p>
            <div className="grid grid-cols-3 gap-2.5">
              {METHODS.map((item) => {
                const Icon = item.icon;
                const active = method === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={processing}
                    onClick={() => setMethod(item.id)}
                    className={`p-3 rounded-xl border text-left transition-colors ${
                      active
                        ? 'border-[#142B4A] bg-[#EBF2F8] text-[#142B4A]'
                        : 'border-slate-200 bg-white text-[#1A2433] hover:border-[#24476B]/40'
                    }`}
                  >
                    <Icon className={`w-4 h-4 mb-1.5 ${active ? 'text-[#F28C38]' : 'text-[#5B6B7F]'}`} />
                    <p className="text-xs font-bold">{item.label}</p>
                    <p className="text-[10px] text-[#5B6B7F] leading-tight mt-0.5">{item.desc}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-xl bg-[#EBF2F8] border border-[#24476B]/20 p-3 text-xs text-[#1A2433]">
            <ShieldCheck className="w-4 h-4 text-[#142B4A] shrink-0 mt-0.5" />
            <p>
              <strong>Simulated academic checkout:</strong> No real money is charged. Server-side verification completes your reservation and issues a persistent PNR.
            </p>
          </div>

          {error && (
            <div className="p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-xl">
              {error}
            </div>
          )}

          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              disabled={processing}
              onClick={onCancel}
              className="px-4 py-2.5 text-sm font-semibold text-[#1A2433] bg-[#F4F6F9] hover:bg-[#E7ECF3] disabled:opacity-60 rounded-xl transition-colors"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={processing}
              onClick={() => onConfirm(method)}
              className="rc-btn-sheen flex-1 inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-bold text-white bg-[#F28C38] hover:bg-[#DF7B27] disabled:opacity-60 rounded-xl transition-colors"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {processing ? 'Confirming Reservation...' : 'Confirm Reservation'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
