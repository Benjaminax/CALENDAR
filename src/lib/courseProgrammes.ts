import { ACADEMIC_PROGRAMMES } from "./academicProgrammes.ts";

const majorAliases: Record<string, string> = {
  BME: "BE",
  CPE: "CE",
  DS: "AI",
  EEE: "EE",
};

interface CourseIdentity {
  code: string;
  level?: string;
  levels?: readonly string[];
  semester?: number;
  cohort?: string;
}

interface TimetableEventIdentity {
  code: string;
  level: string;
  levels?: readonly string[];
  semester: number;
  cohort?: string;
}

interface TimetableEventAudience {
  major: string;
  majors?: readonly string[];
  group?: string;
}

function normalizeCourseIdentifier(value: string) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function getCourseLevels(course: Pick<CourseIdentity, "level" | "levels">): string[] {
  const rawLevels = course.levels?.length ? course.levels : (course.level ?? "").split(/[;,|]/);
  return [
    ...new Set(
      rawLevels
        .map((level) => level.trim())
        .filter((level) => ["100", "200", "300", "400", "500", "600"].includes(level)),
    ),
  ];
}

function normalizeCohort(value: string | undefined) {
  const cohort = value?.toUpperCase() ?? "";
  if (/\bC1\b|COHORT\s*1/.test(cohort)) return "C1";
  if (/\bC2\b|COHORT\s*2/.test(cohort)) return "C2";
  return "Both";
}

export function getCourseMajorCodes(
  programmes: string | undefined,
  universal = false,
  level?: string,
): string[] {
  const raw = programmes?.toUpperCase() ?? "";
  if (universal || /^(?:ALL|ALL PROGRAMMES|ALL MAJORS)$/.test(raw.trim())) return ["ALL"];

  const businessMajors = ACADEMIC_PROGRAMMES.filter((programme) =>
    programme.catalogueId.startsWith("bba-"),
  ).map((programme) => programme.code);
  const scienceMajors = ACADEMIC_PROGRAMMES.filter((programme) =>
    programme.catalogueId.startsWith("bsc-"),
  ).map((programme) => programme.code);
  const mastersMajors = ACADEMIC_PROGRAMMES.filter((programme) =>
    /^(?:msc|mba|ma)-/.test(programme.catalogueId),
  ).map((programme) => programme.code);

  if (/ALL BBA PROGRAMMES/.test(raw)) return businessMajors;
  if (/ALL BSC PROGRAMMES/.test(raw)) return scienceMajors;
  if (/ALL (?:MSC|MASTERS?) PROGRAMMES/.test(raw)) return mastersMajors;

  const majors = new Set<string>();
  const programmePattern = /\b(?:BSC|BBA|BA|MSC|MBA|MA)-([A-Z]+)(?:\s*\(L(\d{3})\))?/g;
  for (const match of raw.matchAll(programmePattern)) {
    if (match[2] && level && match[2] !== level) continue;
    majors.add(majorAliases[match[1]] ?? match[1]);
  }

  const knownMajors = new Set<string>(ACADEMIC_PROGRAMMES.map((programme) => programme.code));
  for (const token of raw.split(/[,;|/]+/)) {
    const code = token.trim().replace(/^(?:BSC|BBA|BA|MSC|MBA|MA)-/, "");
    const normalizedCode = majorAliases[code] ?? code;
    if (knownMajors.has(normalizedCode)) majors.add(normalizedCode);
  }

  return [...majors];
}

export function getCoursesForStudent<
  TCourse extends {
    code: string;
    title: string;
    level?: string;
    levels?: readonly string[];
    semester?: number;
    programmes?: string;
    universal?: boolean;
    isCore?: boolean;
    electiveTrack?: string;
  },
>(
  courses: readonly TCourse[],
  major: string,
  level: string,
  semester: number,
): TCourse[] {
  return courses.filter((course) => {
    const levels = getCourseLevels(course);
    const majors = getCourseMajorCodes(course.programmes, course.universal, level);
    const isElective =
      course.isCore === false ||
      course.electiveTrack !== undefined ||
      /\(Elective\)/i.test(course.title);
    return (
      !isElective &&
      (course.semester === undefined || course.semester === semester) &&
      (levels.length === 0 || levels.includes(level)) &&
      (course.universal ||
        majors.includes("ALL") ||
        majors.length === 0 ||
        majors.includes(major))
    );
  });
}

export function findCourseForTimetableEvent<TCourse extends CourseIdentity>(
  courses: readonly TCourse[],
  event: TimetableEventIdentity,
): TCourse | undefined {
  const matches = courses.filter((course) => {
    const eventLevels = event.levels?.length ? event.levels : [event.level];
    return (
      normalizeCourseIdentifier(course.code) === normalizeCourseIdentifier(event.code) &&
      getCourseLevels(course).some((level) => eventLevels.includes(level)) &&
      (course.semester === undefined || course.semester === event.semester)
    );
  });
  if (matches.length === 0) return undefined;

  const eventCohort = normalizeCohort(event.cohort);
  if (eventCohort !== "Both") {
    return (
      matches.find((course) => normalizeCohort(course.cohort) === eventCohort) ??
      matches.find((course) => normalizeCohort(course.cohort) === "Both")
    );
  }

  return (
    matches.find((course) => normalizeCohort(course.cohort) === "Both") ??
    (matches.length === 1 ? matches[0] : undefined)
  );
}

export function getTimetableEventMajorCodes(
  event: TimetableEventAudience,
  course: (CourseIdentity & { programmes?: string; universal?: boolean }) | undefined,
): string[] {
  const eventMajors = event.majors?.length ? [...event.majors] : [event.major];
  if (!course) return eventMajors;

  const courseMajors = [
    ...new Set(
      getCourseLevels(course).flatMap((level) =>
        getCourseMajorCodes(course.programmes, course.universal, level),
      ),
    ),
  ];
  if (courseMajors.length === 0) return eventMajors;

  if (courseMajors.includes("ALL")) {
    return event.group && event.group !== "All" && event.majors?.length
      ? [...event.majors]
      : courseMajors;
  }

  const eventMajorsMatchCourse =
    eventMajors.length === courseMajors.length &&
    eventMajors.every((major) => courseMajors.includes(major));
  const validGroupedMajors =
    event.group !== undefined &&
    event.group !== "All" &&
    event.majors?.length &&
    event.majors.every((major) => courseMajors.includes(major));

  return eventMajorsMatchCourse || validGroupedMajors ? eventMajors : courseMajors;
}
