import type { CourseData, RoomFacility, TimetableEvent } from "../App";
import type { ComputedTimingGrid } from "./timingTemplate";

function findCourseForEvent(event: TimetableEvent, courses: CourseData[]) {
  const eventCode = event.code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return courses.find((course) => {
    const courseCode = course.code.toUpperCase().replace(/[^A-Z0-9]/g, "");
    return courseCode.length >= 6 && eventCode.includes(courseCode);
  });
}

export function isRoomOpenForStudentLeisure(room: RoomFacility) {
  if (room.studentLeisureAccess === "Restricted") return false;
  if (room.studentLeisureAccess === "Open") return true;
  const assignmentCategory =
    room.assignmentCategory ??
    (room.specialized || room.type === "Lab" ? "Specialized" : "General-purpose");
  return assignmentCategory === "General-purpose" || room.allowGeneralUse === true;
}

export function isRoomCompatibleWithCourse(
  room: RoomFacility,
  course: CourseData | undefined,
  eventType: TimetableEvent["type"],
) {
  if (room.status === "Maintenance") return false;
  const assignmentCategory =
    room.assignmentCategory ??
    (room.specialized || room.type === "Lab" ? "Specialized" : "General-purpose");
  const isSpecialized = assignmentCategory === "Specialized";
  const requirement = course?.roomRequirement?.trim().toLowerCase() ?? "";
  const specialization = room.specializedFor?.trim().toLowerCase() ?? "";
  const specializationMatches =
    Boolean(requirement) &&
    (specialization.includes(requirement) || requirement.includes(specialization));

  if (isSpecialized && !specializationMatches && room.allowGeneralUse !== true) return false;
  if (eventType === "Practical" && room.type !== "Lab" && !room.allowGeneralUse) return false;
  if (
    !isSpecialized &&
    requirement &&
    !room.features.toLowerCase().includes(requirement)
  ) {
    return false;
  }
  return true;
}

export function getClassRequiredCapacity(event: TimetableEvent, courses: CourseData[]) {
  if (event.enrollment !== undefined) return event.enrollment;

  const matchingCourse = findCourseForEvent(event, courses);
  if (!matchingCourse) return 45;
  if (!matchingCourse.requiresSplit) return matchingCourse.enrollment;

  const isGroupB = event.group === "Group B" || /Group B/i.test(event.title);
  return isGroupB
    ? Math.floor(matchingCourse.enrollment * 0.45)
    : Math.ceil(matchingCourse.enrollment * 0.55);
}

export function isScheduleEventInProgress(
  event: TimetableEvent,
  now: Date,
  timingGrid: ComputedTimingGrid,
) {
  const ghanaTimeParts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Africa/Accra",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const parts = Object.fromEntries(ghanaTimeParts.map((part) => [part.type, part.value]));
  const weekdayIndexes: Record<string, number> = {
    Mon: 0,
    Tue: 1,
    Wed: 2,
    Thu: 3,
    Fri: 4,
    Sat: 5,
    Sun: 6,
  };
  const todayDayIndex = weekdayIndexes[parts.weekday];
  if (event.day !== todayDayIndex) return false;

  const endIndex = Math.min(timingGrid.endTimes.length - 1, event.start + (event.span || 1) - 1);
  const start = timingGrid.startTimes[event.start];
  const end = timingGrid.endTimes[endIndex];
  if (!start || !end) return false;

  const currentMinutes = Number(parts.hour) * 60 + Number(parts.minute);
  const startMinutes = start[0] * 60 + start[1];
  const endMinutes = end[0] * 60 + end[1];
  return currentMinutes >= startMinutes && currentMinutes < endMinutes;
}

export function getLiveRoomStatuses(
  rooms: RoomFacility[],
  events: TimetableEvent[],
  activeSemester: 1 | 2,
  now: Date,
  timingGrid: ComputedTimingGrid,
) {
  return new Map(
    rooms.map((room) => {
      if (room.status === "Maintenance") return [room.code, "Under maintenance"] as const;
      const isInUse =
        room.status === "In use" ||
        events.some(
          (event) =>
            !event.onlineMeeting &&
            event.room === room.code &&
            event.semester === activeSemester &&
            isScheduleEventInProgress(event, now, timingGrid),
        );
      return [room.code, isInUse ? "In session" : "Available"] as const;
    }),
  );
}

export function reassignEventsFromUnavailableRooms(
  events: TimetableEvent[],
  rooms: RoomFacility[],
  unavailableRoomCodes: ReadonlySet<string>,
  courses: CourseData[],
) {
  const updatedEvents = [...events];
  let movedCount = 0;
  let unassignedCount = 0;
  const unassignedEventCodes: string[] = [];

  const affectedEvents = events
    .filter((event) => !event.onlineMeeting && unavailableRoomCodes.has(event.room))
    .sort(
      (a, b) =>
        a.semester - b.semester || a.day - b.day || a.start - b.start || a.id.localeCompare(b.id),
    );

  for (const event of affectedEvents) {
    const requiredCapacity = getClassRequiredCapacity(event, courses);
    const matchingCourse = findCourseForEvent(event, courses);
    const candidates = rooms
      .filter(
        (room) =>
          room.status !== "Maintenance" &&
          !unavailableRoomCodes.has(room.code) &&
          room.capacity >= requiredCapacity &&
          isRoomCompatibleWithCourse(room, matchingCourse, event.type),
      )
      .sort((a, b) => a.capacity - b.capacity || a.code.localeCompare(b.code));

    const replacement = candidates.find(
      (room) =>
        !updatedEvents.some(
          (other) =>
            other.id !== event.id &&
            !other.onlineMeeting &&
            other.semester === event.semester &&
            other.day === event.day &&
            other.room === room.code &&
            Math.max(other.start, event.start) <
              Math.min(other.start + (other.span || 1), event.start + (event.span || 1)),
        ),
    );
    const eventIndex = updatedEvents.findIndex((candidate) => candidate.id === event.id);
    if (eventIndex < 0) continue;

    updatedEvents[eventIndex] = { ...event, room: replacement?.code ?? "" };
    if (replacement) movedCount += 1;
    else {
      unassignedCount += 1;
      unassignedEventCodes.push(event.code || event.title);
    }
  }

  return { events: updatedEvents, movedCount, unassignedCount, unassignedEventCodes };
}
