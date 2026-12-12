import type { CourseData, ElectiveTrack, RoomFacility, TimetableEvent } from "../App";
import { findTimetableScheduleConflict } from "./timetableConflicts";
import { findCourseForTimetableEvent, getTimetableEventMajorCodes } from "./courseProgrammes";

function isOnlineEvent(event: TimetableEvent) {
  return event.onlineMeeting === true || event.room.trim().toLowerCase() === "online meeting";
}

function getRoomCapacityNeeded(event: TimetableEvent, course?: CourseData) {
  if (!course?.enrollment) return 0;
  const sections = Math.max(1, course.sections || 1);
  const groups = event.group && event.group !== "All" ? Math.max(2, sections) : sections;
  return Math.ceil(course.enrollment / groups);
}

export function repairDemoSchedule(
  events: readonly TimetableEvent[],
  courses: readonly CourseData[],
  electiveTracks: ElectiveTrack[],
  rooms: readonly RoomFacility[],
  slotCount: number,
  dayCount = 5,
): { events: TimetableEvent[]; unscheduledCourseCodes: string[] } {
  const preparedEvents = events.map((event, index) => {
    const course = findCourseForTimetableEvent(courses, event);
    const majors = getTimetableEventMajorCodes(event, course);
    const isCore = course
      ? course.isCore !== false && !course.electiveTrack && !/\(Elective\)/i.test(course.title)
      : event.isCore;
    return {
      index,
      event: {
        ...event,
        ...(majors.length > 0 ? { majors } : {}),
        isCore,
      },
      course,
    };
  });
  const availableRooms = rooms.filter((room) => room.status !== "Maintenance");
  const scheduled: Array<{ index: number; event: TimetableEvent }> = [];
  const unscheduledCourseCodes = new Set<string>();

  const audienceSize = (event: TimetableEvent) =>
    event.majors?.includes("ALL") ? Number.MAX_SAFE_INTEGER : event.majors?.length || 1;
  const scheduleOrder = [...preparedEvents].sort(
    (first, second) =>
      audienceSize(second.event) - audienceSize(first.event) ||
      Math.max(1, second.event.span || 1) - Math.max(1, first.event.span || 1),
  );

  for (const { index, event, course } of scheduleOrder) {
    const span = Math.max(1, event.span || 1);
    const maximumStart = slotCount - span;
    if (maximumStart < 0) {
      unscheduledCourseCodes.add(`${event.code} · Semester ${event.semester}`);
      continue;
    }

    const capacityNeeded = getRoomCapacityNeeded(event, course);
    const matchesType = (room: RoomFacility) =>
      event.type === "Practical" ? room.type === "Lab" : room.type !== "Lab";

    const tier1Rooms = availableRooms
      .filter((room) => matchesType(room) && room.capacity >= capacityNeeded)
      .sort((a, b) => a.capacity - b.capacity);
    const tier2Rooms = availableRooms
      .filter((room) => matchesType(room) && !tier1Rooms.includes(room))
      .sort((a, b) => b.capacity - a.capacity);
    const tier3Rooms = availableRooms
      .filter((room) => !matchesType(room))
      .sort((a, b) => b.capacity - a.capacity);

    const suitableRooms = [...tier1Rooms, ...tier2Rooms, ...tier3Rooms];
    if (isOnlineEvent(event)) {
      suitableRooms.unshift({
        code: "Online Meeting",
        building: "",
        capacity: Number.MAX_SAFE_INTEGER,
        type: "Lecture",
        features: "",
        status: "Available",
      });
    } else {
      const originalRoom = tier1Rooms.find((room) => room.code === event.room);
      if (originalRoom) {
        suitableRooms.splice(suitableRooms.indexOf(originalRoom), 1);
        suitableRooms.unshift(originalRoom);
      }
    }

    const effectiveDayCount = Math.max(dayCount, 5);
    const allDays = Array.from({ length: Math.min(6, effectiveDayCount) }, (_, day) => day);
    if (effectiveDayCount < 6) allDays.push(5); // Overflow to Saturday only if Mon-Fri has no conflict-free slot

    const timeCandidates = allDays
      .flatMap((day) =>
        Array.from({ length: maximumStart + 1 }, (_unused, start) => ({ day, start })),
      )
      .sort((first, second) => {
        const firstOverflow = Number(first.day >= dayCount);
        const secondOverflow = Number(second.day >= dayCount);
        const firstChanges = Number(first.day !== event.day || first.start !== event.start);
        const secondChanges = Number(second.day !== event.day || second.start !== event.start);
        return (
          firstOverflow - secondOverflow ||
          firstChanges - secondChanges ||
          Math.abs(first.day - event.day) - Math.abs(second.day - event.day) ||
          Math.abs(first.start - event.start) - Math.abs(second.start - event.start)
        );
      });

    const candidates = timeCandidates.flatMap((time) =>
      suitableRooms.map((room, roomRank) => ({
        candidate: {
          ...event,
          ...time,
          room: room.code,
        },
        roomTier:
          room.code === "Online Meeting" || (matchesType(room) && room.capacity >= capacityNeeded)
            ? 0
            : matchesType(room)
              ? 1
              : 2,
        roomRank,
      })),
    );
    const occupiedSlots = Array.from({ length: 6 }, () => Array(slotCount).fill(0));
    for (const { event: existingEvent } of scheduled) {
      if (existingEvent.semester !== event.semester || existingEvent.day >= 6) continue;
      const start = Math.max(0, existingEvent.start);
      const end = Math.min(slotCount, start + Math.max(1, existingEvent.span || 1));
      for (let slot = start; slot < end; slot += 1) {
        occupiedSlots[existingEvent.day][slot] += 1;
      }
    }
    const getTimeLoad = (candidate: TimetableEvent) =>
      occupiedSlots[candidate.day].slice(candidate.start, candidate.start + span).reduce(
        (total, count) => total + count,
        0,
      );
    candidates.sort((first, second) => {
      const firstOverflow = Number(first.candidate.day >= dayCount);
      const secondOverflow = Number(second.candidate.day >= dayCount);
      const firstTimeChanged =
        first.candidate.day !== event.day || first.candidate.start !== event.start;
      const secondTimeChanged =
        second.candidate.day !== event.day || second.candidate.start !== event.start;
      const firstRoomChanged = first.candidate.room !== event.room;
      const secondRoomChanged = second.candidate.room !== event.room;
      return (
        firstOverflow - secondOverflow ||
        first.roomTier - second.roomTier ||
        Number(firstTimeChanged) +
          Number(firstRoomChanged) -
          Number(secondTimeChanged) -
          Number(secondRoomChanged) ||
        Number(firstTimeChanged) - Number(secondTimeChanged) ||
        getTimeLoad(first.candidate) - getTimeLoad(second.candidate) ||
        Math.abs(first.candidate.day - event.day) - Math.abs(second.candidate.day - event.day) ||
        Math.abs(first.candidate.start - event.start) -
          Math.abs(second.candidate.start - event.start) ||
        first.roomRank - second.roomRank
      );
    });

    const placement = candidates.find(({ candidate }) =>
      scheduled.every(
        ({ event: existingEvent }) =>
          !findTimetableScheduleConflict([candidate, existingEvent], electiveTracks),
      ),
    )?.candidate;
    if (!placement) {
      unscheduledCourseCodes.add(`${event.code} · Semester ${event.semester}`);
      continue;
    }

    scheduled.push({ index, event: placement });
  }

  return {
    events: scheduled.sort((first, second) => first.index - second.index).map(({ event }) => event),
    unscheduledCourseCodes: [...unscheduledCourseCodes],
  };
}
