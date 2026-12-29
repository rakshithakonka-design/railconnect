import { jsPDF } from 'jspdf';

/**
 * Generates and downloads a complete RailConnect group e-ticket PDF
 * for one or more passenger records sharing a Group PNR.
 *
 * @param {Array<Object>} bookings - One or more booking records sharing the same group PNR.
 * @param {Object} [options] - Optional overrides ({ groupPnr }).
 */
export function downloadGroupTicketPdf(bookings, options = {}) {
  const list = Array.isArray(bookings) ? bookings.filter(Boolean) : [bookings].filter(Boolean);
  if (list.length === 0) return;

  const sorted = [...list].sort(
    (a, b) => (a.passenger_index || 1) - (b.passenger_index || 1) || (a.id || 0) - (b.id || 0)
  );
  const first = sorted[0];
  const groupPnr = options.groupPnr || first.group_pnr || first.pnr || 'TICKET';
  const confirmedCount = sorted.filter((b) => b.status === 'Confirmed').length;
  const waitingCount = sorted.filter((b) => b.status === 'Waiting').length;
  const cancelledCount = sorted.filter((b) => b.status === 'Cancelled').length;
  const totalFare = sorted.reduce((sum, b) => sum + Number(b.fare_paid || b.fare || 0), 0);

  let groupStatus = 'Confirmed';
  if (cancelledCount === sorted.length) groupStatus = 'Cancelled';
  else if (waitingCount > 0 && confirmedCount > 0) groupStatus = 'Partially Confirmed';
  else if (waitingCount > 0) groupStatus = 'Waiting List';

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;

  // Navy header banner + subtle orange accent strip
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 34, 'F');
  doc.setFillColor(234, 88, 12);
  doc.rect(0, 34, pageWidth, 2.2, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(20);
  doc.text('RailConnect', margin, 16);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(203, 213, 225);
  doc.text('Electronic Reservation Slip · Group Ticket Summary', margin, 24);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(253, 186, 116);
  doc.text(`GROUP PNR: ${groupPnr}`, pageWidth - margin, 16, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(255, 255, 255);
  doc.text(`Status: ${groupStatus}`, pageWidth - margin, 24, { align: 'right' });

  // Train & Journey summary box
  let y = 46;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, contentWidth, 34, 2.5, 2.5, 'FD');

  doc.setTextColor(30, 58, 138);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text(
    `${first.train_number || ''} · ${first.train_name || 'Sample Express Train'}`,
    margin + 5,
    y + 9
  );

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text(
    `${first.source || 'Source'}  ->  ${first.destination || 'Destination'}`,
    margin + 5,
    y + 17
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(`Journey Date: ${first.journey_date || '-'}`, margin + 5, y + 26);
  doc.text(`Class: ${first.travel_class || '3A'}`, margin + 62, y + 26);
  doc.text(
    `Timing: ${first.departure_time || '--:--'} - ${first.arrival_time || '--:--'} (${first.duration || '-'})`,
    margin + 96,
    y + 26
  );

  // Passenger manifest table
  y += 45;
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`Passenger Manifest (${sorted.length})`, margin, y);

  y += 4;
  const cols = [
    { label: '#', x: margin + 2, w: 7 },
    { label: 'Passenger Name', x: margin + 9, w: 42 },
    { label: 'Age / Gender', x: margin + 51, w: 26 },
    { label: 'Individual PNR', x: margin + 77, w: 33 },
    { label: 'Berth Pref', x: margin + 110, w: 24 },
    { label: 'Seat / WL', x: margin + 134, w: 28 },
    { label: 'Status', x: margin + 162, w: 20 },
  ];

  // Table header
  doc.setFillColor(30, 58, 138);
  doc.rect(margin, y, contentWidth, 8.5, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  cols.forEach((c) => {
    doc.text(c.label, c.x, y + 5.7);
  });

  y += 8.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);

  sorted.forEach((b, idx) => {
    if (y > 255) {
      doc.addPage();
      y = 20;
    }
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, contentWidth, 9, 'F');
    }
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y + 9, margin + contentWidth, y + 9);

    const seatText =
      b.status === 'Confirmed' && b.seat_number
        ? `${b.travel_class || '3A'}-${b.seat_number}${b.berth_type ? ` (${b.berth_type.slice(0, 6)})` : ''}`
        : b.status === 'Waiting'
          ? b.wl_label || `WL${b.waiting_position || '?'}`
          : 'Released';

    const nameShort = String(b.passenger_name || '-').slice(0, 22);
    const ageGender = `${b.passenger_age || '-'}y / ${String(b.gender || 'N/A').slice(0, 6)}`;
    const berthPref = String(b.berth_preference || 'No Pref').replace('No Preference', 'None').slice(0, 12);

    doc.setTextColor(15, 23, 42);
    doc.text(String(idx + 1), cols[0].x, y + 5.8);
    doc.setFont('helvetica', 'bold');
    doc.text(nameShort, cols[1].x, y + 5.8);
    doc.setFont('helvetica', 'normal');
    doc.text(ageGender, cols[2].x, y + 5.8);
    doc.setFont('courier', 'normal');
    doc.text(String(b.pnr || '-'), cols[3].x, y + 5.8);
    doc.setFont('helvetica', 'normal');
    doc.text(berthPref, cols[4].x, y + 5.8);
    doc.text(seatText, cols[5].x, y + 5.8);

    if (b.status === 'Confirmed') doc.setTextColor(15, 118, 110);
    else if (b.status === 'Waiting') doc.setTextColor(194, 65, 12);
    else doc.setTextColor(100, 116, 139);
    doc.setFont('helvetica', 'bold');
    doc.text(String(b.status || '-'), cols[6].x, y + 5.8);
    doc.setFont('helvetica', 'normal');

    y += 9;
  });

  // Payment & Summary box
  y += 10;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, contentWidth, 26, 2.5, 2.5, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text('Payment & Booking Summary', margin + 5, y + 8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Confirmed: ${confirmedCount}   |   Waiting List: ${waitingCount}   |   Cancelled: ${cancelledCount}`,
    margin + 5,
    y + 15.5
  );
  doc.text(
    `Payment Status: ${first.payment_status || 'Paid'}${first.payment_id ? `   |   Payment ID: ${first.payment_id}` : ''}`,
    margin + 5,
    y + 21.5
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(30, 58, 138);
  doc.text(`Total Fare: INR ${totalFare}`, pageWidth - margin - 5, y + 15, { align: 'right' });

  // Important notes / disclaimer
  y += 36;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);
  doc.text('Important Information', margin, y);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(100, 116, 139);
  const notes = [
    '• Schedules, seat inventory, and fares are internal RailConnect MongoDB records (independent academic system, not live Indian Railways).',
    '• Waitlisted passengers are promoted automatically in strict FIFO order per train, journey date, and class.',
    '• Individual passenger cancellation or complete group cancellation is supported from My Bookings / Cancel Ticket.',
    `• Generated on ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC.`,
  ];
  notes.forEach((line, i) => {
    doc.text(line, margin, y + 5.5 + i * 4.6);
  });

  doc.save(`RailConnect_${groupPnr}.pdf`);
}
