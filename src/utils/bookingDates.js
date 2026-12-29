export const BOOKING_WINDOW_DAYS = 60;

export function getOffsetDateISO(offsetDays = 0) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getBookingBounds() {
  return {
    minDate: getOffsetDateISO(0),
    maxDate: getOffsetDateISO(BOOKING_WINDOW_DAYS),
    windowDays: BOOKING_WINDOW_DAYS,
  };
}

export function formatDisplayDate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || '').trim())) return dateStr || '';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

// Compute overnight day offset (+0, +1, +2) from departure/arrival HH:MM and optional duration string
export function getOvernightDayOffset(departureTime, arrivalTime, durationStr = '') {
  const dur = String(durationStr || '');
  const hMatch = dur.match(/(\d+)\s*h/i);
  const mMatch = dur.match(/(\d+)\s*m/i);
  const parseHHMM = (t) => {
    const m = String(t || '').match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
  };
  const depMin = parseHHMM(departureTime);
  const arrMin = parseHHMM(arrivalTime);
  if (hMatch && depMin !== null) {
    const totalMin = Number(hMatch[1]) * 60 + (mMatch ? Number(mMatch[1]) : 0);
    return Math.floor((depMin + totalMin) / 1440);
  }
  if (depMin !== null && arrMin !== null && arrMin < depMin) {
    return 1;
  }
  return 0;
}

export function validateBookingDate(dateStr, bounds = getBookingBounds()) {
  const { minDate, maxDate, windowDays = BOOKING_WINDOW_DAYS } = bounds;
  const clean = String(dateStr || '').trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    return {
      valid: false,
      reason: 'invalid',
      title: 'Invalid Journey Date',
      message: `Please select a valid journey date between ${minDate} and ${maxDate}.`,
      minDate,
      maxDate,
    };
  }

  if (clean < minDate) {
    return {
      valid: false,
      reason: 'past',
      title: 'Past Date Not Allowed',
      message: `Tickets cannot be booked for ${clean} because that date has already passed. Reservations are open from today (${minDate}) through ${maxDate}.`,
      minDate,
      maxDate,
    };
  }

  if (clean > maxDate) {
    return {
      valid: false,
      reason: 'beyond_window',
      title: 'Beyond 60-Day Booking Window',
      message: `Advance reservations are allowed only for the next ${windowDays} days. ${clean} is past the latest bookable date (${maxDate}).`,
      minDate,
      maxDate,
    };
  }

  return { valid: true, minDate, maxDate };
}

export function isCompleteDateInput(dateStr) {
  const clean = String(dateStr || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return false;
  const year = Number(clean.slice(0, 4));
  return Number.isInteger(year) && year >= 1900 && year <= 2100;
}
