export interface MajorEnrollment<TMajor extends string = string> {
  major: TMajor;
  students: number;
}

export interface MajorGroups<TMajor extends string = string> {
  groupA: MajorEnrollment<TMajor>[];
  groupB: MajorEnrollment<TMajor>[];
  enrollmentA: number;
  enrollmentB: number;
}

export function partitionMajorEnrollments<TMajor extends string>(
  enrollments: MajorEnrollment<TMajor>[],
  classroomCapacity: number,
): MajorGroups<TMajor> | null {
  if (
    enrollments.length < 2 ||
    !Number.isFinite(classroomCapacity) ||
    classroomCapacity < 1 ||
    enrollments.some((item) => !Number.isFinite(item.students) || item.students < 0)
  ) {
    return null;
  }

  const majors = enrollments
    .filter((item) => item.students > 0)
    .slice()
    .sort((first, second) => first.major.localeCompare(second.major));
  if (majors.length < 2 || majors.some((item) => item.students > classroomCapacity)) return null;

  const total = majors.reduce((sum, item) => sum + item.students, 0);
  const possibleSums = new Map<number, number[]>();
  possibleSums.set(0, []);

  majors.forEach((major, index) => {
    const additions: [number, number[]][] = [];
    for (const [sum, indexes] of possibleSums) {
      const nextSum = sum + major.students;
      if (nextSum <= classroomCapacity && !possibleSums.has(nextSum)) {
        additions.push([nextSum, [...indexes, index]]);
      }
    }
    additions.forEach(([sum, indexes]) => possibleSums.set(sum, indexes));
  });

  const candidates = [...possibleSums.entries()].filter(
    ([sum]) => sum > 0 && total - sum > 0 && total - sum <= classroomCapacity,
  );
  if (candidates.length === 0) return null;
  candidates.sort(
    ([firstSum], [secondSum]) =>
      Math.abs(total - 2 * firstSum) - Math.abs(total - 2 * secondSum),
  );

  const groupAIndexes = new Set(candidates[0][1]);
  const groupA = majors.filter((_major, index) => groupAIndexes.has(index));
  const groupB = majors.filter((_major, index) => !groupAIndexes.has(index));
  return {
    groupA,
    groupB,
    enrollmentA: groupA.reduce((sum, item) => sum + item.students, 0),
    enrollmentB: groupB.reduce((sum, item) => sum + item.students, 0),
  };
}
