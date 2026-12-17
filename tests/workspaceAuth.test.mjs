import assert from "node:assert/strict";
import test from "node:test";
import {
  mergeTeacherUnavailability,
  redactFacultyForRole,
  resolveWorkspaceRole,
  getAdminEmails,
  getWorkspaceAdminEmails,
  resolveWorkspaceIdentity,
  resolveWorkspaceRequestIdentity,
  sanitizePublicStudentWorkspace,
  sanitizeWorkspaceSettingsForRole,
  mergeTeacherTimetableEvents,
  handleSpreadsheetHistoryRequest,
  validateSpreadsheetHistoryEntry,
  WorkspaceAuthError,
} from "../api/workspace.ts";

test("additional administrator emails merge with the existing allowlist", () => {
  const admins = getAdminEmails(
    " admin@example.edu,owner@example.edu ",
    "BENJAMIN@ACITY.EDU.GH, admin@example.edu",
  );

  assert.deepEqual(
    [...admins],
    ["admin@example.edu", "owner@example.edu", "benjamin@acity.edu.gh"],
  );
});

test("configured Admin emails are combined with environment admins", () => {
  const admins = getWorkspaceAdminEmails(
    { additionalAdminEmails: [" New.Admin@acity.edu.gh ", "admin@example.edu"] },
    "owner@example.edu",
  );

  assert.deepEqual(
    [...admins],
    ["owner@example.edu", "new.admin@acity.edu.gh", "admin@example.edu"],
  );
  assert.equal(
    resolveWorkspaceRole(admins.has("new.admin@acity.edu.gh"), false, "Admin"),
    "Admin",
  );
});

test("spreadsheet history entries require a valid type and matching record count", () => {
  const entry = {
    id: "history-1",
    key: "courses",
    fileName: "courses.xlsx",
    uploadedAt: "2026-12-16T10:00:00.000Z",
    rowCount: 1,
    data: [{ code: "CS101" }],
  };

  assert.equal(validateSpreadsheetHistoryEntry(entry)?.id, "history-1");
  assert.equal(validateSpreadsheetHistoryEntry({ ...entry, key: "unknown" }), null);
  assert.equal(validateSpreadsheetHistoryEntry({ ...entry, rowCount: 2 }), null);
});

test("spreadsheet history reads require an authenticated admin role", async () => {
  const result = await handleSpreadsheetHistoryRequest("GET", undefined, undefined, "Admin");

  assert.equal(result.status, 401);
});

test("a dual-role account can select Teacher only when its faculty record matches", () => {
  assert.equal(resolveWorkspaceRole(true, true, "Admin"), "Admin");
  assert.equal(resolveWorkspaceRole(true, true, "Teacher"), "Teacher");

  assert.throws(
    () => resolveWorkspaceRole(true, false, "Teacher"),
    (error) => {
      assert.ok(error instanceof WorkspaceAuthError);
      assert.equal(error.status, 403);
      return true;
    },
  );
  assert.throws(
    () => resolveWorkspaceRole(false, true, "Admin"),
    (error) => {
      assert.ok(error instanceof WorkspaceAuthError);
      assert.equal(error.status, 403);
      return true;
    },
  );
});

test("requires a bearer token before contacting Google", async () => {
  await assert.rejects(resolveWorkspaceIdentity(undefined), (error) => {
    assert.ok(error instanceof WorkspaceAuthError);
    assert.equal(error.status, 401);
    return true;
  });
});

test("allows an unauthenticated student read but still requires authentication for writes", async () => {
  assert.deepEqual(await resolveWorkspaceRequestIdentity("GET", undefined), {
    email: "",
    role: "Student",
  });

  await assert.rejects(resolveWorkspaceRequestIdentity("PUT", undefined), (error) => {
    assert.ok(error instanceof WorkspaceAuthError);
    assert.equal(error.status, 401);
    return true;
  });
  await assert.rejects(resolveWorkspaceRequestIdentity("GET", undefined, "Teacher"), (error) => {
    assert.ok(error instanceof WorkspaceAuthError);
    assert.equal(error.status, 401);
    return true;
  });
});

test("does not downgrade an invalid bearer token to public student access", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => new Response("{}", { status: 401 });
    await assert.rejects(resolveWorkspaceRequestIdentity("GET", "Bearer invalid"), (error) => {
      assert.equal(error.status, 401);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("public student data excludes staff records and administrative fields", () => {
  const publicData = sanitizePublicStudentWorkspace({
    courses: [{ code: "CS101", title: "Computing", notes: "Internal", examPaperStatus: "Draft" }],
    rooms: [
      {
        code: "R1",
        building: "Main Block",
        capacity: 40,
        type: "Lecture",
        status: "Available",
        features: "Projector",
        studentLeisureAccess: "Restricted",
        internalNote: "Private",
      },
    ],
    events: [{ id: "e1", code: "CS101", person: "Lecturer", privateNote: "Private" }],
    settings: {
      academicYear: "2026/27",
      uploadedSpreadsheets: { fileName: "staff.xlsx" },
      studentPopulationRecords: [
        { academicYear: "2026/27", semester: 1, programmeLevelPopulations: [] },
      ],
      electiveTracks: [
        {
          name: "Networks",
          major: "CS",
          semester1: ["CS101"],
          semester2: ["CS201"],
          privateNote: "Internal",
        },
      ],
      trackElectiveCourses: [
        {
          code: "CS101",
          title: "Networks",
          credits: 3,
          enrollment: 30,
          internalNote: "Internal",
        },
      ],
      timingTemplate: { startTime: "08:00", periodsPerDay: 9, internalNote: "Private" },
      academicProgrammes: [
        {
          code: "CS",
          name: "Computer Science",
          levels: ["100"],
          studentCounts: { 100: 48 },
        },
      ],
    },
  });

  assert.deepEqual(publicData.courses, [{ code: "CS101", title: "Computing" }]);
  assert.deepEqual(publicData.rooms, [
    {
      code: "R1",
      building: "Main Block",
      capacity: 40,
      type: "Lecture",
      status: "Available",
      features: "Projector",
      studentLeisureAccess: "Restricted",
    },
  ]);
  assert.deepEqual(publicData.events, [{ id: "e1", code: "CS101", person: "Lecturer" }]);
  assert.deepEqual(publicData.settings, {
    academicYear: "2026/27",
    timingTemplate: { startTime: "08:00", periodsPerDay: 9 },
    academicProgrammes: [{ code: "CS", name: "Computer Science", levels: ["100"] }],
    electiveTracks: [{ name: "Networks", major: "CS", semester1: ["CS101"], semester2: ["CS201"] }],
    trackElectiveCourses: [{ code: "CS101", title: "Networks", credits: 3, enrollment: 30 }],
  });
});

test("lecturer workspace reads do not expose spreadsheet history snapshots", () => {
  const settings = {
    academicYear: "2026/27",
    spreadsheetHistory: [{ key: "lecturers", data: [{ email: "private@acity.edu.gh" }] }],
    additionalAdminEmails: ["admin@acity.edu.gh"],
  };

  assert.deepEqual(sanitizeWorkspaceSettingsForRole(settings, "Teacher"), {
    academicYear: "2026/27",
  });
  assert.deepEqual(sanitizeWorkspaceSettingsForRole(settings, "Admin"), settings);
});

test("rejects unverified and non-campus Google accounts", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ email: "person@outside.example", email_verified: true }), {
        status: 200,
      });
    await assert.rejects(resolveWorkspaceIdentity("Bearer token"), (error) => {
      assert.equal(error.status, 403);
      return true;
    });

    globalThis.fetch = async () =>
      new Response(JSON.stringify({ email: "person@acity.edu.gh", email_verified: false }), {
        status: 200,
      });
    await assert.rejects(resolveWorkspaceIdentity("Bearer token"), (error) => {
      assert.equal(error.status, 403);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("fails closed when the workspace database is not configured", async () => {
  const originalFetch = globalThis.fetch;
  const originalMongoUri = process.env.MONGODB_URI;
  delete process.env.MONGODB_URI;
  try {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ email: "student@acity.edu.gh", email_verified: true }), {
        status: 200,
      });
    await assert.rejects(resolveWorkspaceIdentity("Bearer token"), (error) => {
      assert.equal(error.status, 503);
      return true;
    });
  } finally {
    globalThis.fetch = originalFetch;
    if (originalMongoUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = originalMongoUri;
  }
});

test("redacts faculty emails for students while preserving the teacher's own email", () => {
  const faculty = [
    { id: "one", email: "teacher.one@acity.edu.gh" },
    { id: "two", email: "teacher.two@acity.edu.gh" },
  ];

  assert.deepEqual(
    redactFacultyForRole(faculty, { role: "Teacher", email: "teacher.one@acity.edu.gh" }),
    [
      { id: "one", email: "teacher.one@acity.edu.gh" },
      { id: "two", email: "" },
    ],
  );
  assert.deepEqual(redactFacultyForRole(faculty, { role: "Student", email: "" }), [
    { id: "one", email: "" },
    { id: "two", email: "" },
  ]);
  assert.deepEqual(redactFacultyForRole(faculty, { role: "Admin", email: "" }), faculty);
});

test("teacher updates can change only their own availability, approval state, and Saturday opt-in", () => {
  const current = [
    {
      id: "one",
      email: "teacher.one@acity.edu.gh",
      name: "Teacher One",
      unavailability: [],
      confirmed: false,
      confirmedAt: null,
      adminApproved: false,
      adminApprovedAt: null,
    },
    {
      id: "two",
      email: "teacher.two@acity.edu.gh",
      name: "Teacher Two",
      unavailability: [],
    },
  ];
  const submitted = [
    {
      id: "one",
      email: "teacher.one@acity.edu.gh",
      name: "Changed Name",
      unavailability: [{ day: 2, slot: 4, reason: "Class" }],
      confirmed: true,
      confirmedAt: "2026-12-12",
      approvalStatus: "Lecturer confirmed",
      revisionRequests: [],
      approvalAudit: [],
      adminApproved: true,
      adminApprovedAt: "Tampered",
      saturdayOptIn: true,
    },
    {
      id: "two",
      email: "",
      name: "Changed Other Name",
      unavailability: [{ day: 3, slot: 5, reason: "Changed" }],
    },
  ];

  assert.deepEqual(mergeTeacherUnavailability(current, submitted, "teacher.one@acity.edu.gh"), {
    data: [
      {
        id: "one",
        email: "teacher.one@acity.edu.gh",
        name: "Teacher One",
        unavailability: [{ day: 2, slot: 4, reason: "Class" }],
        confirmed: true,
        confirmedAt: "2026-12-12",
        approvalStatus: "Lecturer confirmed",
        saturdayOptIn: true,
        revisionRequests: [],
        approvalAudit: [
          {
            action: "confirmed",
            actor: "teacher.one@acity.edu.gh",
            at: "2026-12-12",
          },
        ],
        adminApproved: false,
        adminApprovedAt: null,
      },
      current[1],
    ],
  });
});

test("teacher schedule changes allow opted-in Saturday moves without admin-wide authorization", () => {
  const faculty = [
    { id: "one", email: "teacher.one@acity.edu.gh", name: "Teacher One", saturdayOptIn: true },
  ];
  const currentEvents = [
    {
      id: "event-1",
      code: "CS101",
      title: "Computing",
      person: "Teacher One",
      room: "R1",
      day: 1,
      start: 2,
      span: 1,
      major: "CS",
      level: "100",
      semester: 1,
    },
  ];
  const submittedEvents = [{ ...currentEvents[0], day: 5, start: 3 }];

  assert.deepEqual(
    mergeTeacherTimetableEvents(
      currentEvents,
      submittedEvents,
      faculty,
      "teacher.one@acity.edu.gh",
    ),
    {
      data: [{ ...currentEvents[0], day: 5, start: 3 }],
      changed: true,
    },
  );
});

test("teacher schedule changes cannot alter another lecturer's class or bypass shared opt-in", () => {
  const teacher = {
    id: "one",
    email: "teacher.one@acity.edu.gh",
    name: "Teacher One",
    saturdayOptIn: true,
  };
  const otherTeacher = {
    id: "two",
    email: "teacher.two@acity.edu.gh",
    name: "Teacher Two",
    saturdayOptIn: false,
  };
  const events = [
    {
      id: "event-1",
      person: "Teacher One; Teacher Two",
      room: "R1",
      day: 1,
      start: 2,
      semester: 1,
    },
  ];

  assert.equal(
    "error" in
      mergeTeacherTimetableEvents(
        events,
        [{ ...events[0], day: 5 }],
        [teacher, otherTeacher],
        teacher.email,
      ),
    true,
  );
  assert.equal(
    "error" in
      mergeTeacherTimetableEvents(
        events,
        [{ ...events[0], day: 5 }],
        [teacher, otherTeacher],
        otherTeacher.email,
      ),
    true,
  );
  assert.equal(
    "error" in
      mergeTeacherTimetableEvents(
        [{ ...events[0], person: "Teacher Two" }],
        [{ ...events[0], person: "Teacher Two", day: 2 }],
        [teacher, otherTeacher],
        teacher.email,
      ),
    true,
  );
});

test("teacher schedule changes reject room conflicts with other classes", () => {
  const faculty = [{ email: "teacher.one@acity.edu.gh", name: "Teacher One", saturdayOptIn: true }];
  const events = [
    {
      id: "event-1",
      code: "CS101",
      person: "Teacher One",
      room: "R1",
      day: 1,
      start: 2,
      major: "CS",
      level: "100",
      semester: 1,
    },
    {
      id: "event-2",
      code: "ENG201",
      person: "Teacher Two",
      room: "R2",
      day: 5,
      start: 3,
      major: "ENG",
      level: "200",
      semester: 1,
    },
  ];
  const result = mergeTeacherTimetableEvents(
    events,
    [{ ...events[0], day: 5, start: 3, room: "R2" }, events[1]],
    faculty,
    "teacher.one@acity.edu.gh",
  );

  assert.equal("error" in result, true);
});

test("teacher update rejects malformed availability and duplicate identity rows", () => {
  const current = [{ id: "one", email: "teacher.one@acity.edu.gh", unavailability: [] }];
  const invalidAvailability = [
    {
      email: "teacher.one@acity.edu.gh",
      unavailability: [{ day: 9, slot: 0, reason: "Invalid" }],
    },
  ];
  assert.equal(
    "error" in mergeTeacherUnavailability(current, invalidAvailability, "teacher.one@acity.edu.gh"),
    true,
  );

  const duplicate = [...current, ...current];
  assert.equal(
    "error" in
      mergeTeacherUnavailability(duplicate, invalidAvailability, "teacher.one@acity.edu.gh"),
    true,
  );
});
