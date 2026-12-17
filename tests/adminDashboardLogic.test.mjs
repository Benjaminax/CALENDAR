import assert from "node:assert/strict";
import test from "node:test";
import {
  getLiveRoomStatuses,
  isRoomOpenForStudentLeisure,
  isRoomCompatibleWithCourse,
  reassignEventsFromUnavailableRooms,
} from "../src/lib/roomAvailability.ts";
import {
  getTimetableScheduleConflicts,
  getTimetableScheduleIntegrity,
} from "../src/lib/timetableConflicts.ts";
import { getNextClassOccurrence } from "../src/lib/nextClass.ts";
import { computeTimingGrid } from "../src/lib/timingTemplate.ts";
import {
  getElectiveTrackPopulation,
  hasProgrammeLevelPopulation,
  getProgrammeLevelPopulation,
  setElectiveTrackPopulation,
  setProgrammeLevelPopulation,
} from "../src/lib/academicPopulations.ts";
import { partitionMajorEnrollments } from "../src/lib/majorGrouping.ts";
import { deriveSessionDistribution } from "../src/lib/sessionDistribution.ts";
import { getCoursesForStudent } from "../src/lib/courseProgrammes.ts";
import { calculateCourseEnrollmentPlan } from "../src/lib/courseEnrollment.ts";
import {
  approveTimetable,
  invalidateTimetableApproval,
  markLecturerConfirmed,
  requestTimetableRevision,
} from "../src/lib/approvalWorkflow.ts";
import { sortFacultyForAdminReview } from "../src/lib/adminOverview.ts";
import {
  getAssignedLecturers,
  getCourseLecturerForGroup,
  isLecturerAssignedToCourse,
} from "../src/lib/lecturerAssignments.ts";
import { DEFAULT_ACADEMIC_PROGRAMME_RECORDS } from "../src/lib/academicProgrammes.ts";
import {
  parseLecturersFromSpreadsheetRows,
  parseRoomsFromSpreadsheetRows,
} from "../src/lib/csvSpreadsheetUtils.ts";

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

test("new lecturer records use the supplied email without inventing account addresses", () => {
  const result = parseLecturersFromSpreadsheetRows(
    [
      ["Lecturer Name", "Department", "Email"],
      ["Lecturer One", "Computing", "LECTURER.ONE@ACITY.EDU.GH"],
      ["Lecturer Two", "Engineering", ""],
    ],
    [],
  );

  assert.equal(result.mergedFaculty[0].email, "lecturer.one@acity.edu.gh");
  assert.equal(result.mergedFaculty[1].email, "");
});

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

test("student populations remain scoped to their academic year and semester", () => {
  const semesterOne = setProgrammeLevelPopulation([], "2026/27", 1, "CS", "300", 45);
  const semesterTwo = setProgrammeLevelPopulation(semesterOne, "2026/27", 2, "CS", "300", 50);

  assert.equal(getProgrammeLevelPopulation(semesterTwo, "2026/27", 1, "CS", "300"), 45);
  assert.equal(getProgrammeLevelPopulation(semesterTwo, "2026/27", 2, "CS", "300"), 50);
  assert.equal(hasProgrammeLevelPopulation(semesterTwo, "2026/27", 1, "CS", "300"), true);
  assert.equal(
    hasProgrammeLevelPopulation(
      setProgrammeLevelPopulation([], "2026/27", 1, "CS", "300", 0),
      "2026/27",
      1,
      "CS",
      "300",
    ),
    true,
  );
  assert.equal(hasProgrammeLevelPopulation(semesterTwo, "2026/27", 2, "CS", "200"), false);
  assert.equal(getProgrammeLevelPopulation(semesterTwo, "2027/28", 1, "CS", "300", 12), 12);
});

test("academic programme records preserve progression configuration defaults", () => {
  const computerScience = DEFAULT_ACADEMIC_PROGRAMME_RECORDS.find(
    (programme) => programme.code === "CS",
  );
  assert.equal(computerScience?.structureMode, "Progressive");
  assert.equal(computerScience?.startingLevel, "100");
  assert.deepEqual(computerScience?.levelCourseCodes, {});
});

test("elective track populations are independently stored per term and track", () => {
  const semesterOne = setElectiveTrackPopulation([], "2026/27", 1, "CS", "Networks", 30);
  const semesterTwo = setElectiveTrackPopulation(semesterOne, "2026/27", 2, "CS", "Networks", 25);

  assert.equal(getElectiveTrackPopulation(semesterTwo, "2026/27", 1, "CS", "Networks"), 30);
  assert.equal(getElectiveTrackPopulation(semesterTwo, "2026/27", 2, "CS", "Networks"), 25);
  assert.equal(getElectiveTrackPopulation(semesterTwo, "2026/27", 1, "CS", "AI"), undefined);
});

test("weekly teaching periods are split into the required session durations", () => {
  assert.deepEqual(deriveSessionDistribution(2), [2]);
  assert.deepEqual(deriveSessionDistribution(3), [3]);
  assert.deepEqual(deriveSessionDistribution(4), [2, 2]);
  assert.deepEqual(deriveSessionDistribution(5), [2, 3]);
  assert.deepEqual(deriveSessionDistribution(6), [3, 3]);
});

test("major groups remain indivisible while balancing within classroom capacity", () => {
  const groups = partitionMajorEnrollments(
    [
      { major: "CS", students: 45 },
      { major: "IT", students: 30 },
      { major: "CE", students: 20 },
    ],
    50,
  );

  assert.ok(groups);
  assert.equal(groups.enrollmentA, 45);
  assert.equal(groups.enrollmentB, 50);
  assert.deepEqual(groups.groupA.map((item) => item.major), ["CS"]);
  assert.deepEqual(groups.groupB.map((item) => item.major), ["CE", "IT"]);
  assert.equal(
    partitionMajorEnrollments([{ major: "CS", students: 55 }, { major: "IT", students: 20 }], 50),
    null,
  );
  assert.equal(
    partitionMajorEnrollments(
      [
        { major: "CS", students: 40 },
        { major: "IT", students: 40 },
        { major: "CE", students: 40 },
      ],
      50,
    ),
    null,
  );
});

test("course enrollment plan derives split staffing from populations and room capacity", () => {
  let populations = setProgrammeLevelPopulation([], "2026/27", 1, "CS", "300", 45);
  populations = setProgrammeLevelPopulation(populations, "2026/27", 1, "IT", "300", 30);
  populations = setProgrammeLevelPopulation(populations, "2026/27", 1, "CE", "300", 20);
  const course = {
    code: "SE300",
    title: "Software Engineering",
    department: "Informatics",
    semester: 1,
    isCore: true,
    level: "300",
    levels: ["300"],
    programmes: "BSC-CS, BSC-IT, BSC-CE",
    credits: 0,
    lectureHours: 3,
    labHours: 0,
    enrollment: 0,
    faculty: "Lecturer One",
    requiresSplit: false,
    examPaperStatus: "Draft",
  };
  const programmes = [
    { code: "CS", name: "Computer Science", department: "Computational Sciences", degreeType: "BSC", levels: ["300"], studentCounts: { "300": 45 } },
    {
      code: "IT",
      name: "Information Technology",
      department: "Informatics",
      degreeType: "BSC",
      levels: ["300"],
      studentCounts: { "300": 30 },
    },
    {
      code: "CE",
      name: "Computer Engineering",
      department: "Engineering",
      degreeType: "BSC",
      levels: ["300"],
      studentCounts: { "300": 20 },
    },
  ];
  const plan = calculateCourseEnrollmentPlan(
    course,
    programmes,
    [],
    populations,
    [createRoom("A101", { capacity: 50 })],
    "2026/27",
    1,
  );

  assert.equal(plan.total, 95);
  assert.equal(plan.requiresSplit, true);
  assert.deepEqual(plan.groupA, ["CS"]);
  assert.deepEqual(plan.groupB, ["CE", "IT"]);
});

test("student course catalog includes matching core courses before timetable generation", () => {
  const courses = [
    {
      code: "CS300",
      title: "Software Engineering",
      level: "300",
      semester: 1,
      programmes: "BSC-CS, BSC-IT",
      isCore: true,
    },
    {
      code: "CS301",
      title: "Advanced Topic",
      level: "300",
      semester: 2,
      programmes: "BSC-CS",
      isCore: true,
    },
    {
      code: "CS302",
      title: "AI Elective",
      level: "300",
      semester: 1,
      programmes: "BSC-CS",
      isCore: false,
    },
  ];

  assert.deepEqual(
    getCoursesForStudent(courses, "CS", "300", 1).map((course) => course.code),
    ["CS300"],
  );
  assert.deepEqual(
    getCoursesForStudent(courses, "IT", "300", 1).map((course) => course.code),
    ["CS300"],
  );
  assert.deepEqual(getCoursesForStudent(courses, "CE", "300", 1), []);
});

test("room assignment categories enforce specialization and optional general use", () => {
  const specializedLab = createRoom("LAB1", {
    type: "Lab",
    specialized: true,
    specializedFor: "Computing",
    assignmentCategory: "Specialized",
    allowGeneralUse: false,
  });
  const flexibleSpecializedLab = {
    ...specializedLab,
    code: "LAB2",
    allowGeneralUse: true,
  };
  const generalRoom = createRoom("A101", {
    assignmentCategory: "General-purpose",
    features: "Projector, Whiteboard",
  });

  assert.equal(
    isRoomCompatibleWithCourse(specializedLab, { roomRequirement: "Computing" }, "Practical"),
    true,
  );
  assert.equal(
    isRoomCompatibleWithCourse(specializedLab, { roomRequirement: "Robotics" }, "Practical"),
    false,
  );
  assert.equal(
    isRoomCompatibleWithCourse(flexibleSpecializedLab, { roomRequirement: "Robotics" }, "Lecture"),
    true,
  );
  assert.equal(
    isRoomCompatibleWithCourse(generalRoom, { roomRequirement: "Computing" }, "Lecture"),
    false,
  );
});

test("restricted rooms cannot be used for student leisure", () => {
  assert.equal(isRoomOpenForStudentLeisure(createRoom("A101")), true);
  assert.equal(
    isRoomOpenForStudentLeisure(createRoom("LAB1", { type: "Lab", allowGeneralUse: false })),
    false,
  );
  assert.equal(
    isRoomOpenForStudentLeisure(createRoom("A102", { studentLeisureAccess: "Restricted" })),
    false,
  );
  assert.equal(
    isRoomOpenForStudentLeisure(
      createRoom("LAB2", { type: "Lab", studentLeisureAccess: "Open" }),
    ),
    true,
  );
});

test("room spreadsheet imports preserve explicit student leisure restrictions", () => {
  const result = parseRoomsFromSpreadsheetRows(
    [
      ["Room Name", "Type", "Assignment Category", "Student Leisure Access"],
      ["A101", "Lecture", "General-purpose", "Restricted"],
    ],
    [],
  );

  assert.equal(result.mergedRooms[0].studentLeisureAccess, "Restricted");
});

test("approval workflow preserves distinct states and invalidates changed schedules", () => {
  const lecturer = {
    id: "faculty-1",
    name: "Lecturer One",
    department: "Informatics",
    email: "lecturer.one@acity.edu.gh",
    confirmed: false,
    confirmedAt: null,
    loadHours: 0,
    unavailability: [],
  };
  const confirmed = markLecturerConfirmed(lecturer, "lecturer.one@acity.edu.gh", "2026-12-12");
  assert.equal(confirmed.confirmed, true);
  assert.equal(confirmed.approvalStatus, "Lecturer confirmed");

  const approved = approveTimetable(confirmed, "Admin", "2026-12-12");
  assert.equal(approved.adminApproved, true);
  assert.equal(approved.approvalStatus, "Admin approved");

  const invalidated = invalidateTimetableApproval(
    approved,
    "System",
    "2026-12-12",
    "A session changed.",
  );
  assert.equal(invalidated.confirmed, false);
  assert.equal(invalidated.adminApproved, false);
  assert.equal(invalidated.approvalStatus, "Awaiting lecturer confirmation");

  const revision = requestTimetableRevision(
    confirmed,
    "lecturer.one@acity.edu.gh",
    "Move the Wednesday session.",
    "2026-12-12",
    "CS1001",
    "event-1",
  );
  assert.equal(revision.approvalStatus, "Revision requested");
  assert.equal(revision.revisionRequests?.[0]?.reason, "Move the Wednesday session.");
  assert.equal(revision.approvalAudit?.at(-1)?.action, "revision-requested");
});

test("room status uses the active timetable and marks maintenance as unavailable", () => {
  const statuses = getLiveRoomStatuses(
    [
      createRoom("A101"),
      createRoom("B201", { status: "Maintenance" }),
      createRoom("C301"),
      createRoom("D401", { status: "In use" }),
    ],
    [createEvent()],
    1,
    new Date(Date.UTC(2026, 0, 5, 8, 30)),
    timingGrid,
  );

  assert.equal(statuses.get("A101"), "In session");
  assert.equal(statuses.get("B201"), "Under maintenance");
  assert.equal(statuses.get("C301"), "Available");
  assert.equal(statuses.get("D401"), "In session");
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

test("a lecturer cannot handle overlapping classes", () => {
  const overlapping = [
    createEvent({ id: "first", person: "Lecturer One" }),
    createEvent({
      id: "second",
      start: 0,
      person: "Lecturer One",
      room: "A102",
      major: "IT",
    }),
  ];
  const sequential = [
    createEvent({ id: "first", person: "Lecturer One" }),
    createEvent({ id: "second", start: 1, person: "Lecturer One", major: "IT" }),
  ];

  assert.deepEqual(
    getTimetableScheduleConflicts(overlapping).map((conflict) => conflict.type),
    ["lecturer"],
  );
  assert.deepEqual(getTimetableScheduleConflicts(sequential), []);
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

test("next-class countdown repeats weekly without stopping at an academic term boundary", () => {
  const timingGrid = computeTimingGrid();
  const event = createEvent({ day: 0, start: 0 });
  const afterPreviousTerm = getNextClassOccurrence(
    [event],
    new Date(Date.UTC(2026, 3, 27, 7, 0)),
    1,
    timingGrid.startTimes,
  );

  assert.equal(afterPreviousTerm?.startsAt.getUTCDate(), 27);
  assert.equal(afterPreviousTerm?.secondsUntil, 3600);
});

test("empty schedules have no affected sessions and full health", () => {
  assert.deepEqual(getTimetableScheduleIntegrity([]), {
    conflictCount: 0,
    affectedSessionCount: 0,
    conflictFreeSessionCount: 0,
    healthPercentage: 100,
  });
});

test("admin overview prioritizes confirmed lecturers awaiting approval ahead of pending and approved", () => {
  const sorted = sortFacultyForAdminReview([
    { name: "Dr. Approved", confirmed: true, adminApproved: true },
    { name: "Dr. Pending B", confirmed: false },
    { name: "Dr. Pending A", confirmed: false },
    { name: "Dr. Revision", confirmed: false, approvalStatus: "Revision requested" },
    { name: "Dr. Confirmed Z", confirmed: true, adminApproved: false },
    { name: "Dr. Confirmed A", confirmed: true, adminApproved: false },
  ]);

  assert.deepEqual(
    sorted.map((member) => member.name),
    [
      "Dr. Confirmed A",
      "Dr. Confirmed Z",
      "Dr. Revision",
      "Dr. Pending A",
      "Dr. Pending B",
      "Dr. Approved",
    ],
  );
});

test("course lecturer assignments use group lecturers instead of a stale course lecturer", () => {
  const course = {
    faculty: "Former Lecturer",
    groupLecturers: {
      "Group A": ["Shared Lecturer"],
      "Group B": ["Shared Lecturer"],
    },
  };

  assert.deepEqual(getAssignedLecturers(course), ["Shared Lecturer"]);
  assert.equal(isLecturerAssignedToCourse(course, " shared lecturer "), true);
  assert.equal(isLecturerAssignedToCourse(course, "Former Lecturer"), false);
  assert.equal(getCourseLecturerForGroup(course, "Group A"), "Shared Lecturer");
  assert.equal(getCourseLecturerForGroup(course, undefined), "Shared Lecturer");
});

test("split course groups can be assigned to different lecturers or left unassigned", () => {
  const course = {
    faculty: "Unassigned",
    groupLecturers: {
      "Group A": ["Lecturer A"],
      "Group B": ["Lecturer B"],
    },
  };

  assert.deepEqual(getAssignedLecturers(course), ["Lecturer A", "Lecturer B"]);
  assert.equal(getCourseLecturerForGroup(course, "Group A"), "Lecturer A");
  assert.equal(getCourseLecturerForGroup(course, "Group B"), "Lecturer B");
  assert.equal(getCourseLecturerForGroup(course, undefined), "Unassigned");
  assert.equal(
    getCourseLecturerForGroup(
      { ...course, groupLecturers: { "Group A": ["Lecturer A"] } },
      "Group B",
    ),
    "Unassigned",
  );
});
