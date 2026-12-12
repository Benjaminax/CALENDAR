import type { CourseData, RoomFacility, TimetableEvent } from "../App";
import type { ComputedTimingGrid } from "./timingTemplate";

function findCourseForEvent(event: TimetableEvent, courses: CourseData[]) {
  const eventCode = event.code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return courses.find((course) => {
    const courseCode = course.code.toUpperCase().replace(/[^A-Z0-9]/g, "");
    return courseCode.length >= 6 && eventCode.includes(courseCode);
  });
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
  const todayDayIndex = (now.getDay() + 6) % 7;
  if (event.day !== todayDayIndex) return false;

  const endIndex = Math.min(timingGrid.endTimes.length - 1, event.start + (event.span || 1) - 1);
  const start = timingGrid.startTimes[event.start];
  const end = timingGrid.endTimes[endIndex];
  if (!start || !end) return false;

  const currentMinutes = now.getHours() * 60 + now.getMinutes();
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
      if (room.status === "Maintenance") return [room.code, room.status] as const;
      const isInUse = events.some(
        (event) =>
          !event.onlineMeeting &&
          event.room === room.code &&
          event.semester === activeSemester &&
          isScheduleEventInProgress(event, now, timingGrid),
      );
      return [room.code, isInUse ? "In use" : "Available"] as const;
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
    const candidates = rooms
      .filter(
        (room) =>
          room.status !== "Maintenance" &&
          !unavailableRoomCodes.has(room.code) &&
          room.capacity >= requiredCapacity &&
          (event.type === "Practical" ? room.type === "Lab" : room.type !== "Lab"),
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
