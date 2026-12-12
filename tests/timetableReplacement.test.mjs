import assert from "node:assert/strict";
import test from "node:test";
import {
  findSharedCohortEvent,
  preserveEventsOutsideReplacementScope,
} from "../src/lib/timetableReplacement.ts";

const scope = {
  semester: 1,
  selectedCourseCodes: ["CS 101"],
  selectedLevel: "100",
  selectedCohort: "Cohort 1 (Sept)",
  replaceExisting: true,
};

test("replaces only matching selected course, level, semester, and cohort", () => {
  const events = [
    { id: "target", code: "CS101", semester: 1, level: "100", cohort: "Cohort 1 (Sept)" },
    { id: "unchecked", code: "MATH 101", semester: 1, level: "100", cohort: "Cohort 1 (Sept)" },
    { id: "other-level", code: "CS 101", semester: 1, level: "200", cohort: "Cohort 1 (Sept)" },
    { id: "other-cohort", code: "CS 101", semester: 1, level: "100", cohort: "Cohort 2 (Jan)" },
    { id: "other-semester", code: "CS 101", semester: 2, level: "100", cohort: "Cohort 1 (Sept)" },
  ];

  assert.deepEqual(
    preserveEventsOutsideReplacementScope(events, scope).map((event) => event.id),
    ["unchecked", "other-level", "other-cohort", "other-semester"],
  );
});

test("preserves all events when replacement is disabled", () => {
  const events = [{ code: "CS 101", semester: 1, level: "100", cohort: "Cohort 1 (Sept)" }];

  assert.deepEqual(
    preserveEventsOutsideReplacementScope(events, { ...scope, replaceExisting: false }),
    events,
  );
});

test("blocks replacing one cohort when the existing session serves both", () => {
  const shared = { code: "CS 101", semester: 1, levels: ["100", "300"], cohort: "Both" };

  assert.equal(findSharedCohortEvent([shared], scope), shared);
  assert.equal(
    findSharedCohortEvent([shared], { ...scope, selectedCohort: "Both" }),
    undefined,
  );
});
