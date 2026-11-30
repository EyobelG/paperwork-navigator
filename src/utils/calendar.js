const MONTHS = {
  january: 0, jan: 0,
  february: 1, feb: 1,
  march: 2, mar: 2,
  april: 3, apr: 3,
  may: 4,
  june: 5, jun: 5,
  july: 6, jul: 6,
  august: 7, aug: 7,
  september: 8, sep: 8, sept: 8,
  october: 9, oct: 9,
  november: 10, nov: 10,
  december: 11, dec: 11,
};

function makeValidDate(year, monthIndex, day) {
  if (!Number.isInteger(year) || !Number.isInteger(monthIndex) || !Number.isInteger(day)) {
    return null;
  }
  if (year < 1000 || year > 9999 || monthIndex < 0 || monthIndex > 11 || day < 1 || day > 31) {
    return null;
  }
  const date = new Date(year, monthIndex, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== monthIndex ||
    date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

/**
 * Parses common deadline date formats (`MM/DD/YYYY`, `YYYY-MM-DD`,
 * `Month DD, YYYY`, `DD Month YYYY`, etc.) into a local `Date` or `null`.
 */
export function parseDeadlineDate(deadlineText) {
  if (!deadlineText || typeof deadlineText !== 'string') return null;
  const text = deadlineText.trim();
  if (!text) return null;

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = text.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (isoMatch) {
    return makeValidDate(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
  }

  // MM/DD/YYYY or MM-DD-YYYY
  const usMatch = text.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/);
  if (usMatch) {
    return makeValidDate(Number(usMatch[3]), Number(usMatch[1]) - 1, Number(usMatch[2]));
  }

  // Month DD, YYYY (with optional ordinal suffix)
  const monthFirstMatch = text.match(
    /\b([A-Za-z]+)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,)?\s+(\d{4})\b/i,
  );
  if (monthFirstMatch) {
    const monthIndex = MONTHS[monthFirstMatch[1].toLowerCase()];
    if (monthIndex !== undefined) {
      return makeValidDate(Number(monthFirstMatch[3]), monthIndex, Number(monthFirstMatch[2]));
    }
  }

  // DD Month YYYY (with optional ordinal suffix)
  const dayFirstMatch = text.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)(?:,)?\s+(\d{4})\b/i,
  );
  if (dayFirstMatch) {
    const monthIndex = MONTHS[dayFirstMatch[2].toLowerCase()];
    if (monthIndex !== undefined) {
      return makeValidDate(Number(dayFirstMatch[3]), monthIndex, Number(dayFirstMatch[1]));
    }
  }

  return null;
}

function formatIcsDate(date) {
  const y = String(date.getFullYear()).padStart(4, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

function formatUtcTimestamp(date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

// Used by buildGoogleCalendarUrl/buildOutlookCalendarUrl below -- previously
// called but never defined anywhere in this file, throwing a live
// ReferenceError every time a decode found a deadline (these build the
// Google/Outlook links eagerly during render, not on click). UTC getters to
// match the existing Outlook toIsoDate helper's own convention.
function addDaysUtc(date, days) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + days));
}

function formatYmd(date) {
  return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(date.getUTCDate()).padStart(2, '0')}`;
}

function escapeIcsText(value) {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

/**
 * Builds an RFC 5545 `.ics` string for an all-day deadline event with a
 * 3-day-before `VALARM` reminder, or `null` if `deadlineText` is unparseable.
 */
export function buildDeadlineIcs({ title, deadlineText, summary } = {}) {
  const start = parseDeadlineDate(deadlineText);
  if (!start) return null;

  const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1);
  const eventTitle = (title && String(title).trim()) || 'Paperwork Deadline';
  const startYmd = formatIcsDate(start);
  const endYmd = formatIcsDate(end);
  const uid = `paperwork-${startYmd}-${Math.random().toString(36).slice(2, 10)}@paperwork-navigator`;

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Paperwork Navigator//Deadline Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${formatUtcTimestamp(new Date())}`,
    `DTSTART;VALUE=DATE:${startYmd}`,
    `DTEND;VALUE=DATE:${endYmd}`,
    `SUMMARY:${escapeIcsText(eventTitle)}`,
  ];

  if (summary && String(summary).trim()) {
    lines.push(`DESCRIPTION:${escapeIcsText(String(summary).trim())}`);
  }

  lines.push(
    'BEGIN:VALARM',
    'ACTION:DISPLAY',
    'TRIGGER:-P3D',
    `DESCRIPTION:${escapeIcsText(`Reminder: ${eventTitle} in 3 days`)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  );

  return lines.join('\r\n');
}

/**
 * Builds the `.ics` file and triggers a browser download named
 * `paperwork-deadline.ics`. Returns `true` if downloaded, `false` otherwise.
 */
export function downloadDeadlineIcs({ title, deadlineText, summary } = {}) {
  const ics = buildDeadlineIcs({ title, deadlineText, summary });
  if (!ics) return false;

  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'paperwork-deadline.ics';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return true;
}

export function buildGoogleCalendarUrl({ title, deadlineText, summary } = {}) {
  const start = parseDeadlineDate(deadlineText);
  if (!start) return null;
  const end = addDaysUtc(start, 1);
  const startYmd = formatYmd(start);
  const endYmd = formatYmd(end);
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: (title && String(title).trim()) || 'Document Response Deadline',
    dates: `${startYmd}/${endYmd}`,
  });
  if (summary && String(summary).trim()) {
    params.set('details', String(summary).trim());
  }
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function buildOutlookCalendarUrl({ title, deadlineText, summary } = {}) {
  const start = parseDeadlineDate(deadlineText);
  if (!start) return null;
  const end = addDaysUtc(start, 1);
  const toIsoDate = (d) =>
    `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  const params = new URLSearchParams({
    subject: (title && String(title).trim()) || 'Document Response Deadline',
    startdt: toIsoDate(start),
    enddt: toIsoDate(end),
    allday: 'true',
  });
  if (summary && String(summary).trim()) {
    params.set('body', String(summary).trim());
  }
  return `https://outlook.live.com/calendar/0/deeplink/compose?${params.toString()}`;
}
