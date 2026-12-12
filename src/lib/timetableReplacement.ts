export interface TimetableReplacementEvent {
  code: string;
  semester: number;
  level?: string;
  levels?: readonly string[];
  cohort?: string;
}

export interface TimetableReplacementScope {
  semester: number;
  selectedCourseCodes: readonly string[];
  selectedLevel: string | "All";
  selectedCohort: string | "Both";
  replaceExisting: boolean;
}

function normalizeCourseCode(code: string) {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function eventMatchesScope(
  event: TimetableReplacementEvent,
  scope: TimetableReplacementScope,
  selectedCourseCodes: Set<string>,
) {
  const matchesLevel =
    scope.selectedLevel === "All" ||
    event.levels?.includes(scope.selectedLevel) === true ||
    event.level === scope.selectedLevel;
  const matchesCohort =
    scope.selectedCohort === "Both" || (event.cohort ?? "Both") === scope.selectedCohort;

  return (
    event.semester === scope.semester &&
    selectedCourseCodes.has(normalizeCourseCode(event.code)) &&
    matchesLevel &&
    matchesCohort
  );
}

export function findSharedCohortEvent<T extends TimetableReplacementEvent>(
  events: readonly T[],
  scope: TimetableReplacementScope,
): T | undefined {
  if (!scope.replaceExisting || scope.selectedCohort === "Both") return undefined;
  const selectedCourseCodes = new Set(scope.selectedCourseCodes.map(normalizeCourseCode));
  return events.find(
    (event) =>
      eventMatchesScope(
        event,
        { ...scope, selectedCohort: "Both" },
        selectedCourseCodes,
      ) && (event.cohort ?? "Both") === "Both",
  );
}

export function preserveEventsOutsideReplacementScope<T extends TimetableReplacementEvent>(
  events: readonly T[],
  scope: TimetableReplacementScope,
): T[] {
  if (!scope.replaceExisting) return [...events];
  const selectedCourseCodes = new Set(scope.selectedCourseCodes.map(normalizeCourseCode));
  return events.filter((event) => !eventMatchesScope(event, scope, selectedCourseCodes));
}
