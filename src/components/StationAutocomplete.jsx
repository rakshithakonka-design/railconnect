import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { MapPin, TrainFront, X } from 'lucide-react';
import { trainAPI } from '../services/api';

let cachedStations = null;
let inflightStationsPromise = null;

function fetchAllStationsCached() {
  if (cachedStations) {
    return Promise.resolve(cachedStations);
  }
  if (!inflightStationsPromise) {
    inflightStationsPromise = trainAPI
      .stations('')
      .then((res) => {
        const list = res.data?.stations || [];
        cachedStations = list;
        return list;
      })
      .catch(() => [])
      .finally(() => {
        inflightStationsPromise = null;
      });
  }
  return inflightStationsPromise;
}

function rankAndFilterStations(stations, rawQuery) {
  const q = (rawQuery || '').trim().toLowerCase();
  if (!q) {
    return stations;
  }

  const matched = [];
  for (const st of stations) {
    const name = (st.name || '').toLowerCase();
    const code = (st.code || '').toLowerCase();
    const city = (st.city || '').toLowerCase();
    const state = (st.state || '').toLowerCase();

    if (
      !name.includes(q) &&
      !code.includes(q) &&
      !city.includes(q) &&
      !state.includes(q)
    ) {
      continue;
    }

    const isPrefix =
      name.startsWith(q) || code.startsWith(q) || city.startsWith(q);
    matched.push({ station: st, rank: isPrefix ? 0 : 1 });
  }

  matched.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    const routesDiff = (b.station.active_routes || 0) - (a.station.active_routes || 0);
    if (routesDiff !== 0) return routesDiff;
    return (a.station.name || '').localeCompare(b.station.name || '');
  });

  return matched.map((m) => m.station);
}

function HighlightMatch({ text, query }) {
  const q = (query || '').trim();
  if (!q || !text) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(q.toLowerCase());
  if (idx === -1) return <>{text}</>;

  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + q.length);
  const after = text.slice(idx + q.length);
  return (
    <>
      {before}
      <span className="font-semibold text-blue-900 underline decoration-blue-900/35 underline-offset-2">
        {match}
      </span>
      {after}
    </>
  );
}

export default function StationAutocomplete({
  id,
  label,
  value,
  onChange,
  onSelectStation,
  placeholder = 'Enter city or station code',
  className = '',
}) {
  const autoId = useId();
  const inputId = id || `station-input-${autoId}`;
  const listboxId = `${inputId}-listbox`;

  const containerRef = useRef(null);
  const inputRef = useRef(null);

  const [allStations, setAllStations] = useState(cachedStations || []);
  const [liveStations, setLiveStations] = useState(null);
  const [isOpen, setIsOpen] = useState(false);
  const [loading, setLoading] = useState(!cachedStations);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    let active = true;
    fetchAllStationsCached().then((list) => {
      if (active) {
        setAllStations(list);
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Sync live query against backend endpoint for fresh route counts & ranking
  useEffect(() => {
    if (!isOpen) return undefined;
    const trimmed = (value || '').trim();
    if (!trimmed) {
      setLiveStations(null);
      return undefined;
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      trainAPI
        .stations(trimmed)
        .then((res) => {
          if (!cancelled && Array.isArray(res.data?.stations)) {
            setLiveStations(res.data.stations);
          }
        })
        .catch(() => {});
    }, 110);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [value, isOpen]);

  useEffect(() => {
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const suggestions = useMemo(() => {
    const trimmed = (value || '').trim();
    if (trimmed && Array.isArray(liveStations)) {
      return liveStations;
    }
    return rankAndFilterStations(allStations, value);
  }, [allStations, liveStations, value]);

  const matchedStation = useMemo(() => {
    const normalized = (value || '').trim().toLowerCase();
    if (!normalized) return null;
    return (
      allStations.find(
        (st) =>
          st.name.toLowerCase() === normalized ||
          st.code.toLowerCase() === normalized
      ) || null
    );
  }, [allStations, value]);

  useEffect(() => {
    setActiveIndex(0);
  }, [value, isOpen]);

  const selectOption = (station) => {
    onChange(station.name);
    if (onSelectStation) {
      onSelectStation(station);
    }
    setIsOpen(false);
  };

  const handleKeyDown = (e) => {
    if (!isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      setIsOpen(true);
      return;
    }
    if (!isOpen) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) =>
        suggestions.length === 0 ? 0 : (prev + 1) % suggestions.length
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        suggestions.length === 0
          ? 0
          : (prev - 1 + suggestions.length) % suggestions.length
      );
    } else if (e.key === 'Enter') {
      if (suggestions[activeIndex]) {
        e.preventDefault();
        selectOption(suggestions[activeIndex]);
      } else {
        setIsOpen(false);
      }
    } else if (e.key === 'Escape') {
      setIsOpen(false);
    }
  };

  const hasQuery = Boolean((value || '').trim());

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      {label && (
        <label
          htmlFor={inputId}
          className="block text-xs font-medium text-slate-600 mb-1.5"
        >
          {label}
        </label>
      )}

      <div className="relative">
        <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          ref={inputRef}
          id={inputId}
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-activedescendant={
            isOpen && suggestions[activeIndex]
              ? `${listboxId}-opt-${suggestions[activeIndex].code}`
              : undefined
          }
          autoComplete="off"
          value={value}
          onFocus={() => setIsOpen(true)}
          onClick={() => setIsOpen(true)}
          onChange={(e) => {
            onChange(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="w-full pl-9 pr-16 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-900 focus:bg-white transition-colors"
        />

        <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
          {matchedStation && (
            <span className="font-mono text-[11px] font-semibold text-blue-900 tabular-nums select-none">
              {matchedStation.code}
            </span>
          )}
          {value && (
            <button
              type="button"
              aria-label={`Clear ${label || 'station'}`}
              onClick={() => {
                onChange('');
                setLiveStations(null);
                setIsOpen(true);
                inputRef.current?.focus();
              }}
              className="p-1 text-slate-400 hover:text-slate-700 rounded transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {isOpen && (
        <div
          id={listboxId}
          role="listbox"
          aria-label={`${label || 'Station'} suggestions`}
          className="absolute left-0 right-0 mt-1.5 z-40 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden"
        >
          <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px] font-medium text-slate-500">
            <span>
              {hasQuery ? 'Matching Stations' : 'Popular Railway Stations'}
            </span>
            <span className="tabular-nums">
              {loading ? 'Loading...' : `${suggestions.length} stations`}
            </span>
          </div>

          <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
            {loading && suggestions.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-slate-500">
                Loading railway stations...
              </div>
            ) : suggestions.length === 0 ? (
              <div className="px-4 py-6 text-center">
                <p className="text-xs font-medium text-slate-700">
                  No station matches &ldquo;{value}&rdquo;
                </p>
                <p className="text-[11px] text-slate-500 mt-1">
                  Try searching Mumbai Central, New Delhi, Bhopal, Bengaluru, or a code like MMCT.
                </p>
              </div>
            ) : (
              suggestions.map((station, index) => {
                const isActive = index === activeIndex;
                const isSelected =
                  matchedStation?.code && matchedStation.code === station.code;
                return (
                  <button
                    key={station.code || station.name}
                    id={`${listboxId}-opt-${station.code}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIndex(index)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectOption(station);
                    }}
                    className={`w-full text-left px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                      isActive ? 'bg-blue-50/80' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <TrainFront
                        className={`w-4 h-4 shrink-0 ${
                          isActive ? 'text-blue-900' : 'text-slate-400'
                        }`}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 truncate">
                          <HighlightMatch text={station.name} query={value} />
                        </p>
                        <p className="text-xs text-slate-500 truncate">
                          <HighlightMatch text={station.city} query={value} />
                          {station.state ? (
                            <>
                              <span aria-hidden="true"> · </span>
                              <HighlightMatch text={station.state} query={value} />
                            </>
                          ) : null}
                          {station.active_routes > 0 ? (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span className="tabular-nums">
                                {station.active_routes}{' '}
                                {station.active_routes === 1 ? 'route' : 'routes'}
                              </span>
                            </>
                          ) : null}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`font-mono text-xs font-semibold tabular-nums shrink-0 ${
                        isActive || isSelected ? 'text-blue-900' : 'text-slate-600'
                      }`}
                    >
                      <HighlightMatch text={station.code} query={value} />
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
