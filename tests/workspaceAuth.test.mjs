import assert from "node:assert/strict";
import test from "node:test";
import {
  mergeTeacherUnavailability,
  redactFacultyForRole,
  resolveWorkspaceRole,
  resolveWorkspaceIdentity,
  resolveWorkspaceRequestIdentity,
  sanitizePublicStudentWorkspace,
  WorkspaceAuthError,
} from "../api/workspace.ts";

test("a dual-role account can select Teacher only when its faculty record matches", () => {
  assert.equal(resolveWorkspaceRole(true, true, "Admin"), "Admin");
  assert.equal(resolveWorkspaceRole(true, true, "Teacher"), "Teacher");

  assert.throws(() => resolveWorkspaceRole(true, false, "Teacher"), (error) => {
    assert.ok(error instanceof WorkspaceAuthError);
    assert.equal(error.status, 403);
    return true;
  });
  assert.throws(() => resolveWorkspaceRole(false, true, "Admin"), (error) => {
    assert.ok(error instanceof WorkspaceAuthError);
    assert.equal(error.status, 403);
    return true;
  });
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
  await assert.rejects(
    resolveWorkspaceRequestIdentity("GET", undefined, "Teacher"),
    (error) => {
      assert.ok(error instanceof WorkspaceAuthError);
      assert.equal(error.status, 401);
      return true;
    },
  );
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
    rooms: [{ code: "R1", capacity: 40, internalNote: "Private" }],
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
          studentCounts: { "100": 48 },
        },
      ],
    },
  });

  assert.deepEqual(publicData.courses, [{ code: "CS101", title: "Computing" }]);
  assert.deepEqual(publicData.rooms, [{ code: "R1", capacity: 40 }]);
  assert.deepEqual(publicData.events, [{ id: "e1", code: "CS101", person: "Lecturer" }]);
  assert.deepEqual(publicData.settings, {
    academicYear: "2026/27",
    timingTemplate: { startTime: "08:00", periodsPerDay: 9 },
    academicProgrammes: [{ code: "CS", name: "Computer Science", levels: ["100"] }],
    electiveTracks: [
      { name: "Networks", major: "CS", semester1: ["CS101"], semester2: ["CS201"] },
    ],
    trackElectiveCourses: [
      { code: "CS101", title: "Networks", credits: 3, enrollment: 30 },
    ],
  });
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

test("teacher updates can change only their own availability and approval state", () => {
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
