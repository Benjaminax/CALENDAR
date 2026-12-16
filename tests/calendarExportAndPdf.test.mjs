import assert from "node:assert/strict";
import test from "node:test";
import {
  buildGoogleCalendarEventUrl,
  buildTimetableICSContent,
  computeSemesterEndDate,
  computeTeachingWeeksFromDates,
  DEFAULT_TEACHING_WEEKS,
  exportGoogleCalendarSchedule,
  resolveSemesterDateRange,
} from "../src/lib/calendarExport.ts";
import { generateTimetablePdfBlob } from "../src/lib/timetablePdf.ts";

function makeEvent(overrides = {}) {
  return {
    id: "ev-1",
    code: "CS 401",
    title: "Distributed Systems",
    major: "CS",
    level: "400",
    semester: 2,
    day: 0,
    start: 1,
    span: 2,
    room: "Lab 1",
    person: "Dr. Mensah",
    type: "Core",
    ...overrides,
  };
}

test("buildTimetableICSContent emits Africa/Accra VTIMEZONE and handles stale semesterEndDate", () => {
  const ics = buildTimetableICSContent(
    [
      makeEvent(),
      makeEvent({ id: "ev-2", code: "CS 402", day: 5, onlineMeeting: true, room: "" }),
    ],
    {
      calendarName: "ACity CS L400",
      semesterStartDate: "2026-09-07",
      semesterEndDate: "2026-04-26", // Stale end date earlier than start date
      teachingWeeks: 14,
    },
  );

  assert.match(ics, /X-WR-TIMEZONE:Africa\/Accra/);
  assert.match(ics, /BEGIN:VTIMEZONE[\s\S]*TZID:Africa\/Accra[\s\S]*END:VTIMEZONE/);
  assert.match(ics, /DTSTART;TZID=Africa\/Accra:20260907T091000/);
  assert.match(ics, /DTEND;TZID=Africa\/Accra:20260907T112000/);
  assert.match(ics, /SUMMARY:CS 401 — Distributed Systems/);
  assert.match(ics, /LOCATION:Online Meeting/);
  assert.match(ics, /RRULE:FREQ=WEEKLY;UNTIL=20261213T235959Z/);
});

test("buildGoogleCalendarEventUrl creates a valid Google Calendar template URL", () => {
  const urlString = buildGoogleCalendarEventUrl(makeEvent(), {
    calendarName: "ACity CS L400",
    semesterStartDate: "2026-01-19",
    semesterEndDate: "2026-04-26",
    teachingWeeks: 14,
  });

  const url = new URL(urlString);
  assert.equal(url.origin + url.pathname, "https://calendar.google.com/calendar/render");
  assert.equal(url.searchParams.get("action"), "TEMPLATE");
  assert.equal(url.searchParams.get("ctz"), "Africa/Accra");
  assert.equal(url.searchParams.get("location"), "Lab 1");
  assert.equal(url.searchParams.get("dates"), "20260119T091000/20260119T112000");
});

test("12-week default and admin start/end dates drive Google & Apple Calendar repeat range", () => {
  assert.equal(DEFAULT_TEACHING_WEEKS, 12);
  assert.equal(computeSemesterEndDate("2026-09-07", DEFAULT_TEACHING_WEEKS), "2026-11-29");
  assert.equal(computeTeachingWeeksFromDates("2026-09-07", "2026-11-29"), 12);
  assert.equal(computeTeachingWeeksFromDates("2026-09-07", "2026-12-20"), 15);
  assert.equal(computeTeachingWeeksFromDates("2026-09-07", "2026-09-01"), null);

  // Explicit admin end date overrides stale teachingWeeks count in both ICS and Google Calendar URLs
  const range = resolveSemesterDateRange({
    calendarName: "ACity CS",
    semesterStartDate: "2026-09-07",
    semesterEndDate: "2026-12-20",
    teachingWeeks: 12,
  });
  assert.equal(range.startStr, "2026-09-07");
  assert.equal(range.endStr, "2026-12-20");
  assert.equal(range.weeks, 15);

  const ics = buildTimetableICSContent([makeEvent()], {
    calendarName: "ACity CS",
    semesterStartDate: "2026-09-07",
    semesterEndDate: "2026-12-20",
    teachingWeeks: 12,
  });
  assert.match(ics, /RRULE:FREQ=WEEKLY;UNTIL=20261220T235959Z/);
  assert.match(ics, /15 Weeks \(2026-09-07 to 2026-12-20\)/);

  const gcalUrl = new URL(
    buildGoogleCalendarEventUrl(makeEvent(), {
      calendarName: "ACity CS",
      semesterStartDate: "2026-09-07",
      semesterEndDate: "2026-11-29",
      teachingWeeks: 12,
    }),
  );
  assert.equal(gcalUrl.searchParams.get("recur"), "RRULE:FREQ=WEEKLY;UNTIL=20261129T235959Z");
});

test("calendar recurrence follows the selected semester start month across a year boundary", () => {
  const startDate = "2026-12-14";
  const endDate = computeSemesterEndDate(startDate, 12);
  assert.equal(endDate, "2027-03-07");

  const range = resolveSemesterDateRange({
    calendarName: "ACity CS",
    semesterStartDate: startDate,
    semesterEndDate: endDate,
    teachingWeeks: 12,
  });
  assert.equal(range.weeks, 12);
  assert.equal(range.endStr, "2027-03-07");

  const ics = buildTimetableICSContent([makeEvent({ day: 0 })], {
    calendarName: "ACity CS",
    semesterStartDate: startDate,
    semesterEndDate: endDate,
    teachingWeeks: 12,
  });
  assert.match(ics, /RRULE:FREQ=WEEKLY;UNTIL=20270307T235959Z/);
  assert.match(ics, /12 Weeks \(2026-12-14 to 2027-03-07\)/);
});

test("exportGoogleCalendarSchedule handles empty events and detects popup blockers", () => {
  const emptyResult = exportGoogleCalendarSchedule("empty.ics", [], {
    calendarName: "Empty",
    semesterStartDate: "2026-01-19",
    semesterEndDate: "2026-04-26",
    teachingWeeks: 14,
  });
  assert.deepEqual(emptyResult, { ok: false, openedImportTab: false });

  const originalWindow = globalThis.window;
  const originalDocument = globalThis.document;
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  const clickedAnchors = [];
  let revokedImmediately = false;
  let popupResult = {};

  URL.createObjectURL = () => "blob:mock-ics";
  URL.revokeObjectURL = () => {
    revokedImmediately = true;
  };
  globalThis.window = {
    open: () => popupResult,
  };
  globalThis.document = {
    body: {
      appendChild(el) {
        this.last = el;
      },
    },
    createElement() {
      const anchor = {
        style: {},
        clicked: false,
        click() {
          this.clicked = true;
          clickedAnchors.push(this);
        },
        remove() {},
      };
      return anchor;
    },
  };

  try {
    const allowed = exportGoogleCalendarSchedule("student.ics", [makeEvent()], {
      calendarName: "Student",
      semesterStartDate: "2026-01-19",
      semesterEndDate: "2026-04-26",
      teachingWeeks: 14,
    });
    assert.deepEqual(allowed, { ok: true, openedImportTab: true });
    assert.equal(clickedAnchors.length, 1);
    assert.equal(clickedAnchors[0].download, "student.ics");
    // Blob URL must NOT be revoked synchronously before Safari/Firefox starts downloading
    assert.equal(revokedImmediately, false);

    popupResult = null;
    const blocked = exportGoogleCalendarSchedule("student.ics", [makeEvent()], {
      calendarName: "Student",
      semesterStartDate: "2026-01-19",
      semesterEndDate: "2026-04-26",
      teachingWeeks: 14,
    });
    assert.deepEqual(blocked, { ok: true, openedImportTab: false });
  } finally {
    globalThis.window = originalWindow;
    globalThis.document = originalDocument;
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  }
});

test("generateTimetablePdfBlob falls back to crisp vector PDF if canvas rendering fails or is unavailable", async () => {
  const blobFromFallback = await generateTimetablePdfBlob({
    element: {},
    renderCanvas: async () => {
      throw new Error("Simulated Safari foreignObject CSS error");
    },
    fallbackData: {
      title: "Academic City University · CS Level 400",
      subtitle: "Semester 2 · 2025/26 Academic Year",
      events: [
        makeEvent(),
        makeEvent({ id: "ev-overlap", code: "CS 405", title: "AI", start: 1, span: 1, room: "B12" }),
      ],
      timeSlots: ["08:00 - 09:00", "09:10 - 10:10", "10:20 - 11:20"],
      includeSaturday: false,
    },
  });

  assert.equal(blobFromFallback.type, "application/pdf");
  const header = await blobFromFallback.slice(0, 5).text();
  assert.equal(header, "%PDF-");

  const blobFromZeroCanvas = await generateTimetablePdfBlob({
    element: {},
    renderCanvas: async () => ({ width: 0, height: 0, toDataURL: () => "" }),
    fallbackData: {
      title: "Academic City University · Empty",
      subtitle: "Semester 1",
      events: [],
      timeSlots: ["08:00 - 09:00"],
      includeSaturday: true,
    },
  });
  assert.equal(await blobFromZeroCanvas.slice(0, 5).text(), "%PDF-");
});
