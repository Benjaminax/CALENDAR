import type { TimetableEvent } from "../App";
import { getActiveTimingGrid } from "./timingTemplate.ts";

export const DEFAULT_TEACHING_WEEKS = 12;

export interface CalendarExportOptions {
  calendarName: string;
  semesterStartDate: string; // YYYY-MM-DD
  semesterEndDate: string; // YYYY-MM-DD
  teachingWeeks: number;
}

export interface GoogleCalendarExportResult {
  ok: boolean;
  openedImportTab: boolean;
}

const GHANA_TIMEZONE = "Africa/Accra";
const GOOGLE_CALENDAR_IMPORT_URL = "https://calendar.google.com/calendar/r/settings/import";

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function parseYMD(ymd: string): Date | null {
  if (typeof ymd !== "string") return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const parsed = new Date(y, m - 1, d, 0, 0, 0, 0);
  if (
    parsed.getFullYear() !== y ||
    parsed.getMonth() !== m - 1 ||
    parsed.getDate() !== d
  ) {
    return null;
  }
  return parsed;
}

function formatYMD(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function computeSemesterEndDate(startDateStr: string, teachingWeeks: number): string {
  const startDate = parseYMD(startDateStr);
  if (!startDate) return "";
  const weeks = Math.max(1, Math.min(26, Math.round(Number(teachingWeeks) || DEFAULT_TEACHING_WEEKS)));
  const endDate = new Date(startDate);
  endDate.setDate(endDate.getDate() + weeks * 7 - 1);
  return formatYMD(endDate);
}

export function computeTeachingWeeksFromDates(
  startDateStr: string,
  endDateStr: string,
): number | null {
  const startDate = parseYMD(startDateStr);
  const endDate = parseYMD(endDateStr);
  if (!startDate || !endDate || endDate < startDate) return null;
  const startUtc = Date.UTC(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
  const endUtc = Date.UTC(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
  const inclusiveDays = Math.round((endUtc - startUtc) / 86_400_000) + 1;
  return Math.max(1, Math.min(26, Math.ceil(inclusiveDays / 7)));
}

function formatICSDateTime(date: Date, hour: number, minute: number): string {
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}T${pad2(hour)}${pad2(minute)}00`;
}

function formatICSUtcStamp(date: Date): string {
  return `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`;
}

function formatICSUntil(date: Date): string {
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}T235959Z`;
}

function escapeICS(text: string): string {
  return String(text || "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

/**
 * Given a semester start date, returns the first calendar date on or after startDate
 * that matches `eventDay` (0=Mon, 1=Tue, 2=Wed, 3=Thu, 4=Fri, 5=Sat).
 */
function getFirstOccurrenceDate(startDate: Date, eventDay: number): Date {
  // JS getDay(): 0=Sun, 1=Mon ... 6=Sat -> convert to 0=Mon..6=Sun
  const baseMonIdx = (startDate.getDay() + 6) % 7;
  const offset = (eventDay - baseMonIdx + 7) % 7;
  const result = new Date(startDate);
  result.setDate(startDate.getDate() + offset);
  return result;
}

export function resolveSemesterDateRange(options: CalendarExportOptions): {
  startStr: string;
  startDate: Date;
  endDate: Date;
  endStr: string;
  weeks: number;
} {
  const requestedWeeks = Math.max(
    1,
    Math.min(26, Math.round(Number(options.teachingWeeks) || DEFAULT_TEACHING_WEEKS)),
  );
  const parsedStart = parseYMD(options.semesterStartDate);
  const startDate = parsedStart ?? new Date();
  startDate.setHours(0, 0, 0, 0);
  const startStr = formatYMD(startDate);

  const computedEnd = new Date(startDate);
  computedEnd.setDate(computedEnd.getDate() + requestedWeeks * 7 - 1);

  const parsedEnd = parseYMD(options.semesterEndDate);
  // Respect an explicit valid end date on or after startDate; fall back to requestedWeeks if missing or stale.
  const endDate = parsedEnd && parsedEnd >= startDate ? parsedEnd : computedEnd;
  const endStr = formatYMD(endDate);
  const weeks = computeTeachingWeeksFromDates(startStr, endStr) ?? requestedWeeks;

  return {
    startStr,
    startDate,
    endDate,
    endStr,
    weeks,
  };
}

export function buildTimetableICSContent(
  events: TimetableEvent[],
  options: CalendarExportOptions,
): string {
  const { startStr, startDate, endDate, endStr, weeks } = resolveSemesterDateRange(options);
  const untilStr = formatICSUntil(endDate);
  const dtStamp = formatICSUtcStamp(new Date());

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Academic City University//Timetable Platform//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeICS(options.calendarName)}`,
    `X-WR-TIMEZONE:${GHANA_TIMEZONE}`,
    "BEGIN:VTIMEZONE",
    `TZID:${GHANA_TIMEZONE}`,
    "BEGIN:STANDARD",
    "DTSTART:19700101T000000",
    "TZOFFSETFROM:+0000",
    "TZOFFSETTO:+0000",
    "TZNAME:GMT",
    "END:STANDARD",
    "END:VTIMEZONE",
  ];

  const { startTimes, endTimes } = getActiveTimingGrid();
  const maxSlotIdx = Math.max(0, startTimes.length - 1);

  events.forEach((ev, idx) => {
    const firstDate = getFirstOccurrenceDate(startDate, ev.day);
    if (firstDate > endDate) return;

    const startSlot = Math.max(0, Math.min(maxSlotIdx, ev.start));
    const endSlot = Math.max(startSlot, Math.min(maxSlotIdx, ev.start + (ev.span || 1) - 1));
    const [sh, sm] = startTimes[startSlot] || [8, 0];
    const [eh, em] = endTimes[endSlot] || [9, 0];
    const levelsText = (ev.levels?.length ? ev.levels : [ev.level]).join(", ");

    lines.push(
      "BEGIN:VEVENT",
      `UID:${escapeICS(`${ev.id || idx}-${startStr}@acity.edu.gh`)}`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART;TZID=${GHANA_TIMEZONE}:${formatICSDateTime(firstDate, sh, sm)}`,
      `DTEND;TZID=${GHANA_TIMEZONE}:${formatICSDateTime(firstDate, eh, em)}`,
      `RRULE:FREQ=WEEKLY;UNTIL=${untilStr}`,
      `SUMMARY:${escapeICS(`${ev.code} — ${ev.title}`)}`,
      `LOCATION:${escapeICS(ev.onlineMeeting ? "Online Meeting" : ev.room)}`,
      `DESCRIPTION:${escapeICS(`Lecturer: ${ev.person} | Type: ${ev.type} | Major: ${ev.major} L${levelsText} | ${weeks} Weeks (${startStr} to ${endStr})`)}`,
      "END:VEVENT",
    );
  });

  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

export function buildGoogleCalendarEventUrl(
  event: TimetableEvent,
  options: CalendarExportOptions,
): string {
  const { startDate, endDate, endStr, startStr, weeks } = resolveSemesterDateRange(options);
  const firstDate = getFirstOccurrenceDate(startDate, event.day);
  const { startTimes, endTimes } = getActiveTimingGrid();
  const maxSlotIdx = Math.max(0, startTimes.length - 1);
  const startSlot = Math.max(0, Math.min(maxSlotIdx, event.start));
  const endSlot = Math.max(startSlot, Math.min(maxSlotIdx, event.start + (event.span || 1) - 1));
  const [sh, sm] = startTimes[startSlot] || [8, 0];
  const [eh, em] = endTimes[endSlot] || [9, 0];

  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: `${event.code} — ${event.title}`,
    dates: `${formatICSDateTime(firstDate, sh, sm)}/${formatICSDateTime(firstDate, eh, em)}`,
    ctz: GHANA_TIMEZONE,
    recur: `RRULE:FREQ=WEEKLY;UNTIL=${formatICSUntil(endDate)}`,
    location: event.onlineMeeting ? "Online Meeting" : event.room,
    details: `Lecturer: ${event.person} | Type: ${event.type} | ${weeks} Weeks (${startStr} to ${endStr})`,
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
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
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  const timer = setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 15_000);
  (timer as unknown as { unref?: () => void })?.unref?.();
  return true;
}

export function exportGoogleCalendarSchedule(
  filename: string,
  events: TimetableEvent[],
  options: CalendarExportOptions,
): GoogleCalendarExportResult {
  if (events.length === 0) {
    return { ok: false, openedImportTab: false };
  }
  const downloaded = downloadTimetableICS(filename, events, options);
  if (!downloaded) {
    return { ok: false, openedImportTab: false };
  }
  const popup = window.open(GOOGLE_CALENDAR_IMPORT_URL, "_blank", "noopener,noreferrer");
  return { ok: true, openedImportTab: popup !== null };
}

export function openInGoogleCalendar(
  filename: string,
  events: TimetableEvent[],
  options: CalendarExportOptions,
): boolean {
  return exportGoogleCalendarSchedule(filename, events, options).ok;
}
