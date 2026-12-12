import assert from "node:assert/strict";
import test from "node:test";
import {
  getLiveRoomStatuses,
  reassignEventsFromUnavailableRooms,
} from "../src/lib/roomAvailability.ts";
import { getTimetableScheduleIntegrity } from "../src/lib/timetableConflicts.ts";
import { getNextClassOccurrence } from "../src/lib/nextClass.ts";
import { computeTimingGrid } from "../src/lib/timingTemplate.ts";

const timingGrid = {
  slots: ["08:00 - 09:00", "09:00 - 10:00"],
  startTimes: [
    [8, 0],
    [9, 0],
  ],
  endTimes: [
    [9, 0],
    [10, 0],
  ],
  config: { startTime: "08:00", periodsPerDay: 2, periodDurationMinutes: 60, breakMinutes: 0 },
};

function createEvent(overrides = {}) {
  return {
    id: "class-1",
    code: "CS1001",
    title: "Programming",
    person: "Lecturer One",
    room: "A101",
    day: 0,
    start: 0,
    span: 1,
    major: "CS",
    level: "100",
    semester: 1,
    enrollment: 45,
    type: "Lecture",
    ...overrides,
  };
}

function createRoom(code, overrides = {}) {
  return {
    code,
    building: "Main Block",
    capacity: 60,
    type: "Lecture",
    features: "Projector",
    status: "Available",
    ...overrides,
  };
}

test("room status uses the active timetable and marks maintenance as unavailable", () => {
  const statuses = getLiveRoomStatuses(
    [createRoom("A101"), createRoom("B201", { status: "Maintenance" }), createRoom("C301")],
    [createEvent()],
    1,
    new Date(2026, 0, 5, 8, 30),
    timingGrid,
  );

  assert.equal(statuses.get("A101"), "In use");
  assert.equal(statuses.get("B201"), "Maintenance");
  assert.equal(statuses.get("C301"), "Available");
});

test("maintenance reassignment chooses a free, suitable room and preserves the session time", () => {
  const events = [
    createEvent({ room: "A101", start: 1, span: 2 }),
    createEvent({ id: "busy-class", code: "CS1002", room: "B201", start: 2 }),
  ];
  const rooms = [
    createRoom("A101", { status: "Maintenance" }),
    createRoom("B201"),
    createRoom("C301", { capacity: 50 }),
    createRoom("D401", { capacity: 80 }),
    createRoom("LAB1", { type: "Lab", capacity: 100 }),
  ];

  const result = reassignEventsFromUnavailableRooms(events, rooms, new Set(["A101"]), []);

  assert.equal(result.events[0].room, "C301");
  assert.equal(result.events[0].day, 0);
  assert.equal(result.events[0].start, 1);
  assert.equal(result.movedCount, 1);
  assert.equal(result.unassignedCount, 0);
});

test("maintenance sessions without a compatible free room are left unassigned", () => {
  const result = reassignEventsFromUnavailableRooms(
    [createEvent({ room: "A101", type: "Practical" })],
    [createRoom("A101", { status: "Maintenance" }), createRoom("LECTURE1", { capacity: 100 })],
    new Set(["A101"]),
    [],
  );

  assert.equal(result.events[0].room, "");
  assert.equal(result.movedCount, 0);
  assert.equal(result.unassignedCount, 1);
  assert.deepEqual(result.unassignedEventCodes, ["CS1001"]);
});

test("timetable health counts unique affected sessions rather than conflict pairs", () => {
  const summary = getTimetableScheduleIntegrity([
    createEvent({ id: "long-class", span: 2, person: "Lecturer One", major: "CS" }),
    createEvent({
      id: "overlap-class",
      start: 1,
      person: "Lecturer Two",
      major: "EE",
    }),
    createEvent({ id: "other-day", day: 1, person: "Lecturer Three", major: "BA" }),
    createEvent({ id: "another-day", day: 2, person: "Lecturer Four", major: "AI" }),
  ]);

  assert.equal(summary.conflictCount, 1);
  assert.equal(summary.affectedSessionCount, 2);
  assert.equal(summary.conflictFreeSessionCount, 2);
  assert.equal(summary.healthPercentage, 50);
});

test("next-class countdown selects the next class using Ghana time", () => {
  const now = new Date(Date.UTC(2026, 11, 14, 8, 30));
  const events = [
    createEvent({ id: "past-today", day: 0, start: 0 }),
    createEvent({ id: "next-today", day: 0, start: 1 }),
    createEvent({ id: "other-semester", day: 0, start: 1, semester: 2 }),
  ];
  const timingGrid = computeTimingGrid({
    startTime: "08:00",
    periodsPerDay: 2,
    periodDurationMinutes: 60,
    breakMinutes: 0,
  });

  const next = getNextClassOccurrence(events, now, 1, timingGrid.startTimes);

  assert.equal(next?.event.id, "next-today");
  assert.equal(next?.startsAt.getUTCHours(), 9);
  assert.equal(next?.startsAt.getUTCMinutes(), 0);
  assert.equal(next?.secondsUntil, 1800);
});

test("next-class countdown rolls a completed weekly class forward by one week", () => {
  const timingGrid = computeTimingGrid({
    startTime: "08:00",
    periodsPerDay: 1,
    periodDurationMinutes: 60,
    breakMinutes: 0,
  });
  const next = getNextClassOccurrence(
    [createEvent({ day: 0, start: 0 })],
    new Date(Date.UTC(2026, 11, 14, 10, 0)),
    1,
    timingGrid.startTimes,
  );

  assert.equal(next?.startsAt.getUTCDate(), 21);
  assert.equal(next?.startsAt.getUTCHours(), 8);
  assert.equal(next?.secondsUntil, 6 * 24 * 60 * 60 + 22 * 60 * 60);
});

test("next-class countdown respects semester boundaries and returns no past-term class", () => {
  const timingGrid = computeTimingGrid();
  const event = createEvent({ day: 0, start: 0 });
  const beforeTerm = getNextClassOccurrence(
    [event],
    new Date(Date.UTC(2026, 0, 5, 7, 0)),
    1,
    timingGrid.startTimes,
    "2026-01-12",
    "2026-04-26",
  );
  const afterTerm = getNextClassOccurrence(
    [event],
    new Date(Date.UTC(2026, 3, 27, 7, 0)),
    1,
    timingGrid.startTimes,
    "2026-01-12",
    "2026-04-26",
  );

  assert.equal(beforeTerm?.startsAt.getUTCDate(), 12);
  assert.equal(afterTerm, null);
});

test("empty schedules have no affected sessions and full health", () => {
  assert.deepEqual(getTimetableScheduleIntegrity([]), {
    conflictCount: 0,
    affectedSessionCount: 0,
    conflictFreeSessionCount: 0,
    healthPercentage: 100,
  });
});
