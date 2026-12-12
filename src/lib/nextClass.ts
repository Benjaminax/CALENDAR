export interface ScheduledClassEvent {
  day: number;
  start: number;
  span?: number;
  semester: number;
}

export interface NextClassOccurrence<T extends ScheduledClassEvent> {
  event: T;
  startsAt: Date;
  secondsUntil: number;
}

export const GHANA_TIME_ZONE = "Africa/Accra";

const GHANA_DATE_TIME_FORMATTER = new Intl.DateTimeFormat("en-GB", {
  timeZone: GHANA_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function getGhanaDateTimeParts(date: Date) {
  const parts = GHANA_DATE_TIME_FORMATTER.formatToParts(date);
  const getPart = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value);
  return {
    year: getPart("year"),
    month: getPart("month"),
    day: getPart("day"),
    hour: getPart("hour"),
    minute: getPart("minute"),
    second: getPart("second"),
  };
}

function getGhanaTimeZoneOffset(date: Date): number {
  const parts = getGhanaDateTimeParts(date);
  const formattedAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return formattedAsUtc - (date.getTime() - date.getUTCMilliseconds());
}

function makeGhanaDate(dateKey: Date, hour: number, minute: number): Date {
  const wallTime = Date.UTC(
    dateKey.getUTCFullYear(),
    dateKey.getUTCMonth(),
    dateKey.getUTCDate(),
    hour,
    minute,
  );
  let timestamp = wallTime;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const adjusted = wallTime - getGhanaTimeZoneOffset(new Date(timestamp));
    if (adjusted === timestamp) break;
    timestamp = adjusted;
  }
  return new Date(timestamp);
}

export function getNextClassOccurrence<T extends ScheduledClassEvent>(
  events: readonly T[],
  now: Date,
  activeSemester: number,
  startTimes: readonly (readonly [number, number])[],
): NextClassOccurrence<T> | null {
  if (Number.isNaN(now.getTime()) || startTimes.length === 0) return null;

  const nowParts = getGhanaDateTimeParts(now);
  const today = new Date(0);
  today.setUTCHours(0, 0, 0, 0);
  today.setUTCFullYear(nowParts.year, nowParts.month - 1, nowParts.day);
  const todayMondayBased = (today.getUTCDay() + 6) % 7;

  let nextOccurrence: NextClassOccurrence<T> | null = null;
  for (const event of events) {
    if (
      event.semester !== activeSemester ||
      !Number.isInteger(event.day) ||
      event.day < 0 ||
      event.day > 5 ||
      !Number.isInteger(event.start) ||
      event.start < 0 ||
      event.start >= startTimes.length
    ) {
      continue;
    }

    const [hour, minute] = startTimes[event.start];
    if (
      !Number.isInteger(hour) ||
      hour < 0 ||
      hour > 23 ||
      !Number.isInteger(minute) ||
      minute < 0 ||
      minute > 59
    ) {
      continue;
    }

    const daysUntilClass = (event.day - todayMondayBased + 7) % 7;
    let classDate = new Date(today.getTime() + daysUntilClass * 24 * 60 * 60 * 1000);
    let startsAt = makeGhanaDate(classDate, hour, minute);
    if (startsAt < now) {
      classDate = new Date(classDate.getTime() + 7 * 24 * 60 * 60 * 1000);
      startsAt = makeGhanaDate(classDate, hour, minute);
    }

    if (!nextOccurrence || startsAt < nextOccurrence.startsAt) {
      nextOccurrence = {
        event,
        startsAt,
        secondsUntil: Math.ceil((startsAt.getTime() - now.getTime()) / 1000),
      };
    }
  }

  return nextOccurrence;
}
