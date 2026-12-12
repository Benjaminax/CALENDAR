export interface ClassroomScheduleEvent {
  id: string;
  code: string;
  room: string;
  day: number;
  semester: number;
  start: number;
  span?: number;
  onlineMeeting?: boolean;
}

export interface ClassroomTimeConflict<T extends ClassroomScheduleEvent> {
  room: string;
  day: number;
  semester: number;
  first: T;
  second: T;
}

/**
 * Returns all overlapping uses of a physical room within the same day and semester.
 * Event spans are half-open slot ranges, so back-to-back classes do not conflict.
 * Online meetings and events without a room are excluded from room-capacity checks.
 */
export function getClassroomTimeConflicts<T extends ClassroomScheduleEvent>(
  events: readonly T[],
  onlineMeetingRoom = "Online Meeting",
): ClassroomTimeConflict<T>[] {
  const eventsByRoomAndTime = new Map<string, T[]>();

  for (const event of events) {
    if (event.onlineMeeting || event.room === onlineMeetingRoom || !event.room.trim()) continue;

    const key = JSON.stringify([event.semester, event.day, event.room]);
    const roomEvents = eventsByRoomAndTime.get(key) ?? [];
    roomEvents.push(event);
    eventsByRoomAndTime.set(key, roomEvents);
  }

  const conflicts: ClassroomTimeConflict<T>[] = [];
  for (const roomEvents of eventsByRoomAndTime.values()) {
    const orderedEvents = [...roomEvents].sort((a, b) => a.start - b.start);

    for (let firstIndex = 0; firstIndex < orderedEvents.length; firstIndex += 1) {
      const first = orderedEvents[firstIndex];
      const firstEnd = first.start + Math.max(1, first.span || 1);

      for (let secondIndex = firstIndex + 1; secondIndex < orderedEvents.length; secondIndex += 1) {
        const second = orderedEvents[secondIndex];
        if (second.start >= firstEnd) break;

        const secondEnd = second.start + Math.max(1, second.span || 1);
        if (Math.max(first.start, second.start) >= Math.min(firstEnd, secondEnd)) continue;

        conflicts.push({
          room: first.room,
          day: first.day,
          semester: first.semester,
          first,
          second,
        });
      }
    }
  }

  return conflicts;
}

/** Returns the first room conflict, or null when the schedule has none. */
export function findClassroomTimeConflict<T extends ClassroomScheduleEvent>(
  events: readonly T[],
  onlineMeetingRoom = "Online Meeting",
): ClassroomTimeConflict<T> | null {
  return getClassroomTimeConflicts(events, onlineMeetingRoom)[0] ?? null;
}

export interface TimetableConflictEvent {
  id?: string;
  code?: string;
  title?: string;
  isCore?: boolean;
  day: number;
  start: number;
  span?: number;
  major: string;
  majors?: readonly string[];
  level: string;
  levels?: readonly string[];
  semester: number;
  group?: string;
  cohort?: string;
  electiveTracks?: readonly string[];
  person?: string;
  room?: string;
  onlineMeeting?: boolean;
}

export interface TimetableElectiveTrack {
  name: string;
  major: string;
  semester1: readonly string[];
  semester2: readonly string[];
}

export interface TimetableScheduleConflict {
  type: "student" | "room" | "lecturer";
  first: TimetableConflictEvent;
  second: TimetableConflictEvent;
}

export interface TimetableScheduleIntegrity {
  conflictCount: number;
  affectedSessionCount: number;
  conflictFreeSessionCount: number;
  healthPercentage: number;
}

function normalizeCourseCode(code: string) {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function normalizeResourceName(name: string | undefined) {
  return (name ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function normalizeLecturerName(name: string | undefined) {
  return normalizeResourceName(name)
    .replace(/^(?:dr\.?|mr\.?|mrs\.?|ms\.?|prof\.?|engr\.?)\s+/i, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function getLecturerNames(value: string | undefined) {
  return (value ?? "")
    .split(/[;,]/)
    .map(normalizeLecturerName)
    .filter((name) => name && name !== "unassigned");
}

export function getElectiveTracksForEvent(
  event: TimetableConflictEvent,
  tracks: readonly TimetableElectiveTrack[],
) {
  if (event.electiveTracks?.length) return [...event.electiveTracks];
  if (!event.code) return [];

  const eventCode = normalizeCourseCode(event.code);
  const eventMajors = event.majors?.length ? event.majors : [event.major];

  return tracks
    .filter((track) => {
      if (event.major !== "ALL" && !eventMajors.includes(track.major)) return false;
      const courseCodes = event.semester === 1 ? track.semester1 : track.semester2;
      return courseCodes.some((code) => eventCode.includes(normalizeCourseCode(code)));
    })
    .map((track) => track.name);
}

export function eventsConflictForStudent(
  first: TimetableConflictEvent,
  second: TimetableConflictEvent,
  firstElectiveTracks: readonly string[] = first.electiveTracks ?? [],
  secondElectiveTracks: readonly string[] = second.electiveTracks ?? [],
) {
  const firstLevels = first.levels?.length ? first.levels : [first.level];
  const secondLevels = second.levels?.length ? second.levels : [second.level];
  if (
    first.day !== second.day ||
    first.semester !== second.semester ||
    !firstLevels.some((level) => secondLevels.includes(level))
  ) {
    return false;
  }

  if (
    Math.max(first.start, second.start) >=
    Math.min(
      first.start + Math.max(1, first.span || 1),
      second.start + Math.max(1, second.span || 1),
    )
  ) {
    return false;
  }

  const firstMajors = first.majors?.length ? first.majors : [first.major];
  const secondMajors = second.majors?.length ? second.majors : [second.major];
  const sharesMajor =
    firstMajors.includes("ALL") ||
    secondMajors.includes("ALL") ||
    firstMajors.some((major) => secondMajors.includes(major));
  if (!sharesMajor) return false;

  const firstCohort = first.cohort ?? "Both";
  const secondCohort = second.cohort ?? "Both";
  if (firstCohort !== "Both" && secondCohort !== "Both" && firstCohort !== secondCohort) {
    return false;
  }

  const firstGroup = first.group ?? "All";
  const secondGroup = second.group ?? "All";
  const sameCourse =
    Boolean(first.code && second.code) &&
    normalizeCourseCode(first.code ?? "") === normalizeCourseCode(second.code ?? "");
  // Different groups only prove exclusivity when they are sections of the same course.
  if (sameCourse && firstGroup !== "All" && secondGroup !== "All" && firstGroup !== secondGroup) {
    return false;
  }

  // Electives can run concurrently ONLY with other electives (and not within the same track).
  // Core classes NEVER overlap with other core classes or electives for the same level/major/cohort.
  const firstIsElective =
    first.isCore === false ||
    firstElectiveTracks.length > 0 ||
    (typeof first.title === "string" && /\(Elective\)/i.test(first.title));
  const secondIsElective =
    second.isCore === false ||
    secondElectiveTracks.length > 0 ||
    (typeof second.title === "string" && /\(Elective\)/i.test(second.title));

  if (firstIsElective && secondIsElective) {
    if (firstElectiveTracks.length > 0 && secondElectiveTracks.length > 0) {
      if (!firstElectiveTracks.some((track) => secondElectiveTracks.includes(track))) {
        return false;
      }
    } else if (!sameCourse) {
      return false;
    }
  }

  return true;
}

export function getTimetableScheduleConflicts(
  events: readonly TimetableConflictEvent[],
  tracks: readonly TimetableElectiveTrack[] = [],
): TimetableScheduleConflict[] {
  const conflicts: TimetableScheduleConflict[] = [];

  for (let firstIndex = 0; firstIndex < events.length; firstIndex += 1) {
    const first = events[firstIndex];
    const firstEnd = first.start + Math.max(1, first.span || 1);

    for (let secondIndex = firstIndex + 1; secondIndex < events.length; secondIndex += 1) {
      const second = events[secondIndex];
      if (
        first.day !== second.day ||
        first.semester !== second.semester ||
        Math.max(first.start, second.start) >=
          Math.min(firstEnd, second.start + Math.max(1, second.span || 1))
      ) {
        continue;
      }

      if (
        eventsConflictForStudent(
          first,
          second,
          getElectiveTracksForEvent(first, tracks),
          getElectiveTracksForEvent(second, tracks),
        )
      ) {
        conflicts.push({ type: "student", first, second });
        continue;
      }

      const firstRoom = normalizeResourceName(first.room);
      const secondRoom = normalizeResourceName(second.room);
      if (
        firstRoom &&
        firstRoom === secondRoom &&
        firstRoom !== "online meeting" &&
        !first.onlineMeeting &&
        !second.onlineMeeting
      ) {
        conflicts.push({ type: "room", first, second });
        continue;
      }

      const firstLecturers = getLecturerNames(first.person);
      const secondLecturers = new Set(getLecturerNames(second.person));
      if (firstLecturers.some((lecturer) => secondLecturers.has(lecturer))) {
        conflicts.push({ type: "lecturer", first, second });
      }
    }
  }

  return conflicts;
}

export function getTimetableScheduleIntegrity(
  events: readonly TimetableConflictEvent[],
  tracks: readonly TimetableElectiveTrack[] = [],
): TimetableScheduleIntegrity {
  const conflicts = getTimetableScheduleConflicts(events, tracks);
  const affectedSessionKeys = new Set<string>();

  for (const { first, second } of conflicts) {
    for (const event of [first, second]) {
      const key =
        event.id?.trim() ||
        JSON.stringify([
          event.code,
          event.title,
          event.day,
          event.start,
          event.span,
          event.semester,
          event.major,
          event.level,
          event.person,
          event.room,
        ]);
      affectedSessionKeys.add(key);
    }
  }

  const conflictFreeSessionCount = Math.max(0, events.length - affectedSessionKeys.size);
  return {
    conflictCount: conflicts.length,
    affectedSessionCount: affectedSessionKeys.size,
    conflictFreeSessionCount,
    healthPercentage: events.length > 0 ? (conflictFreeSessionCount / events.length) * 100 : 100,
  };
}

export function findTimetableScheduleConflict(
  events: readonly TimetableConflictEvent[],
  tracks: readonly TimetableElectiveTrack[] = [],
): TimetableScheduleConflict | null {
  return getTimetableScheduleConflicts(events, tracks)[0] ?? null;
}
