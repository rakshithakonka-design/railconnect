export default function AnimatedTrainTrack({ fromCode = 'MMCT', fromCity = 'Mumbai Central', toCode = 'NDLS', toCity = 'New Delhi' }) {
  return (
    <div className="py-3 px-4 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center gap-4">
      <div className="shrink-0">
        <p className="font-mono text-xs font-semibold text-blue-900">{fromCode}</p>
        <p className="text-[11px] text-slate-500 whitespace-nowrap">{fromCity}</p>
      </div>

      <div className="relative flex-1 min-w-[100px] h-7 flex items-center">
        <svg
          viewBox="0 0 280 28"
          className="w-full h-7 overflow-visible"
          aria-hidden="true"
          preserveAspectRatio="none"
        >
          {/* Base rail line */}
          <line
            x1="4"
            y1="14"
            x2="276"
            y2="14"
            stroke="#cbd5e1"
            strokeWidth="2"
            strokeLinecap="round"
          />
          {/* Subtle animated express pulse */}
          <line
            x1="4"
            y1="14"
            x2="276"
            y2="14"
            stroke="#1e40af"
            strokeWidth="2.5"
            strokeLinecap="round"
            className="animate-train-dash"
          />
          {/* Station nodes */}
          <circle cx="4" cy="14" r="4" fill="#1e3a8a" />
          <circle cx="95" cy="14" r="2.5" fill="#94a3b8" />
          <circle cx="185" cy="14" r="2.5" fill="#94a3b8" />
          <circle cx="276" cy="14" r="4" fill="#0f766e" />
        </svg>
      </div>

      <div className="shrink-0 text-right">
        <p className="font-mono text-xs font-semibold text-teal-700">{toCode}</p>
        <p className="text-[11px] text-slate-500 whitespace-nowrap">{toCity}</p>
      </div>
    </div>
  );
}
