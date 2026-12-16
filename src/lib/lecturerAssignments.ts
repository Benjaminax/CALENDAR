type TeachingGroup = "Group A" | "Group B";

export interface CourseLecturerAssignment {
  faculty: string;
  groupLecturers?: Partial<Record<TeachingGroup, string[]>>;
}

function normalizeLecturerName(name: string) {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

export function getAssignedLecturers(course: CourseLecturerAssignment): string[] {
  const groupedNames = Object.values(course.groupLecturers ?? {})
    .flatMap((names) => names ?? [])
    .map((name) => name.trim())
    .filter(Boolean);

  const names =
    groupedNames.length > 0
      ? groupedNames
      : course.faculty.split(/[;,]/).map((name) => name.trim());

  return [
    ...new Map(names.filter(Boolean).map((name) => [normalizeLecturerName(name), name])).values(),
  ];
}

export function isLecturerAssignedToCourse(course: CourseLecturerAssignment, lecturer: string) {
  const normalizedLecturer = normalizeLecturerName(lecturer);
  return (
    Boolean(normalizedLecturer) &&
    getAssignedLecturers(course).some((name) => normalizeLecturerName(name) === normalizedLecturer)
  );
}

export function getCourseLecturerForGroup(
  course: CourseLecturerAssignment,
  group: TeachingGroup | undefined,
) {
  const hasGroupAssignments = Object.values(course.groupLecturers ?? {}).some((names) =>
    names?.some(Boolean),
  );
  if (!hasGroupAssignments) return course.faculty || "Unassigned";

  if (!group) {
    const assignedNames = getAssignedLecturers(course);
    return assignedNames.length === 1 ? assignedNames[0] : "Unassigned";
  }

  return course.groupLecturers?.[group]?.filter(Boolean).join("; ") || "Unassigned";
}
