import type { TimetableEvent } from "../App";
import { getActiveTimingGrid } from "./timingTemplate";

export interface CalendarExportOptions {
  calendarName: string;
  semesterStartDate: string; // YYYY-MM-DD
  semesterEndDate: string;   // YYYY-MM-DD
  teachingWeeks: number;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function parseYMD(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map((v) => parseInt(v, 10));
  if (!y || !m || !d) return new Date();
  return new Date(y, m - 1, d, 0, 0, 0, 0);
}

function formatICSDateTime(date: Date, hour: number, minute: number): string {
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}T${pad2(hour)}${pad2(minute)}00`;
}

function formatICSUntil(ymd: string): string {
  const d = parseYMD(ymd);
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}T235959Z`;
}

function escapeICS(text: string): string {
  return String(text || "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
}

/**
 * Given a semester start date, returns the first calendar date on or after startDate
 * that matches `eventDay` (0=Mon, 1=Tue, 2=Wed, 3=Thu, 4=Fri, 5=Sat).
 */
function getFirstOccurrenceDate(startDateStr: string, eventDay: number): Date {
  const base = parseYMD(startDateStr);
  // JS getDay(): 0=Sun, 1=Mon ... 6=Sat -> convert to 0=Mon..6=Sun
  const baseMonIdx = (base.getDay() + 6) % 7;
  const offset = (eventDay - baseMonIdx + 7) % 7;
  const result = new Date(base);
  result.setDate(base.getDate() + offset);
  return result;
}

export function buildTimetableICSContent(
  events: TimetableEvent[],
  options: CalendarExportOptions,
): string {
  const weeks = Math.max(1, Math.min(26, Number(options.teachingWeeks) || 14));
  const startStr = options.semesterStartDate || new Date().toISOString().slice(0, 10);
  const startDate = parseYMD(startStr);

  // End date is the earlier of admin-set semesterEndDate or start + teachingWeeks*7 - 1 days
  const computedEnd = new Date(startDate);
  computedEnd.setDate(computedEnd.getDate() + weeks * 7 - 1);
  const endDateStr = options.semesterEndDate
    ? options.semesterEndDate
    : `${computedEnd.getFullYear()}-${pad2(computedEnd.getMonth() + 1)}-${pad2(computedEnd.getDate())}`;

  const parsedEnd = parseYMD(endDateStr);
  const effectiveEnd = parsedEnd < computedEnd ? endDateStr : `${computedEnd.getFullYear()}-${pad2(computedEnd.getMonth() + 1)}-${pad2(computedEnd.getDate())}`;
  const untilStr = formatICSUntil(effectiveEnd);
  const dtStamp = formatICSDateTime(new Date(), 0, 0) + "Z";

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Academic City University//Timetable Platform//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeICS(options.calendarName)}`,
  ];

  const { startTimes, endTimes } = getActiveTimingGrid();
  const maxSlotIdx = Math.max(0, startTimes.length - 1);

  events.forEach((ev, idx) => {
    const firstDate = getFirstOccurrenceDate(startStr, ev.day);
    if (firstDate > parseYMD(effectiveEnd)) return;

    const startSlot = Math.max(0, Math.min(maxSlotIdx, ev.start));
    const endSlot = Math.max(startSlot, Math.min(maxSlotIdx, ev.start + (ev.span || 1) - 1));
    const [sh, sm] = startTimes[startSlot] || [8, 0];
    const [eh, em] = endTimes[endSlot] || [9, 0];

    lines.push(
      "BEGIN:VEVENT",
      `UID:${escapeICS(`${ev.id || idx}-${startStr}@acity.edu.gh`)}`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART:${formatICSDateTime(firstDate, sh, sm)}`,
      `DTEND:${formatICSDateTime(firstDate, eh, em)}`,
      `RRULE:FREQ=WEEKLY;UNTIL=${untilStr}`,
      `SUMMARY:${escapeICS(`${ev.code} — ${ev.title}`)}`,
      `LOCATION:${escapeICS(ev.onlineMeeting ? "Online Meeting" : ev.room)}`,
      `DESCRIPTION:${escapeICS(`Lecturer: ${ev.person} | Type: ${ev.type} | Major: ${ev.major} L${(ev.levels?.length ? ev.levels : [ev.level]).join(", ")} | ${weeks} Weeks (${startStr} to ${effectiveEnd})`)}`,
      "END:VEVENT",
    );
  });

  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

export function downloadTimetableICS(
  filename: string,
  events: TimetableEvent[],
  options: CalendarExportOptions,
): boolean {
  if (events.length === 0) return false;
  const content = buildTimetableICSContent(events, options);
  const blob = new Blob([content], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return true;
}

export function openInGoogleCalendar(
  filename: string,
  events: TimetableEvent[],
  options: CalendarExportOptions,
): boolean {
  const downloaded = downloadTimetableICS(filename, events, options);
  if (!downloaded) return false;
  // Open Google Calendar's official ICS import page so all weekly classes for the configured weeks & dates load in 1 step
  window.open("https://calendar.google.com/calendar/r/settings/import", "_blank", "noopener,noreferrer");
  return true;
}
