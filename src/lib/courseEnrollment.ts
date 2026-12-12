import type { CourseData, ElectiveTrack, RoomFacility } from "../App";
import type { AcademicLevel, AcademicProgrammeRecord } from "./academicProgrammes";
import type { StudentPopulationRecord } from "./academicPopulations";
import {
  getElectiveTrackPopulation,
  getProgrammeLevelPopulation,
} from "./academicPopulations.ts";
import { getCourseLevels, getCourseMajorCodes } from "./courseProgrammes.ts";
import { partitionMajorEnrollments } from "./majorGrouping.ts";

export interface CourseEnrollmentPlan {
  total: number;
  majorEnrollments: { major: string; students: number }[];
  requiresSplit: boolean;
  groupA: string[];
  groupB: string[];
  groupAEnrollment: number;
  groupBEnrollment: number;
  groupingPossible: boolean;
}

export function calculateCourseEnrollmentPlan(
  course: CourseData,
  academicProgrammes: AcademicProgrammeRecord[],
  electiveTracks: ElectiveTrack[],
  populationRecords: StudentPopulationRecord[],
  rooms: RoomFacility[],
  academicYear: string,
  semester: 1 | 2,
): CourseEnrollmentPlan {
  const levels = getCourseLevels(course);
  const selectedMajors = getCourseMajorCodes(course.programmes, course.universal);
  const majors =
    selectedMajors.includes("ALL") || course.universal || !course.programmes?.trim()
      ? academicProgrammes
          .filter((programme) =>
            levels.some((level) => programme.levels.includes(level as AcademicLevel)),
          )
          .map((programme) => programme.code)
      : selectedMajors;
  const isElective =
    course.isCore === false ||
    Boolean(course.electiveTrack) ||
    /\(Elective\)/i.test(course.title);
  const majorEnrollments = majors.map((major) => {
    const students = isElective
      ? electiveTracks
          .filter(
            (track) =>
              track.major === major &&
              (track.name === course.electiveTrack ||
                (course.electiveTrack
                  ? false
                  : (semester === 1 ? track.semester1 : track.semester2).some((code) =>
                      code.toUpperCase().replace(/[^A-Z0-9]/g, "") ===
                      course.code.toUpperCase().replace(/[^A-Z0-9]/g, ""),
                    ))),
          )
          .reduce(
            (total, track) =>
              total +
              (getElectiveTrackPopulation(
                populationRecords,
                academicYear,
                semester,
                major,
                track.name,
              ) ?? 0),
            0,
          )
      : levels.reduce((total, level) => {
          const programme = academicProgrammes.find(
            (candidate) =>
              candidate.code === major && candidate.levels.includes(level as AcademicLevel),
          );
          return (
            total +
            (programme
              ? getProgrammeLevelPopulation(
                  populationRecords,
                  academicYear,
                  semester,
                  major,
                  level as AcademicLevel,
                  programme.studentCounts[level as AcademicLevel] ?? 0,
                )
              : 0)
          );
        }, 0);
    return { major, students };
  });
  const total = majorEnrollments.reduce((sum, item) => sum + item.students, 0);
  const capacity = Math.max(
    0,
    ...rooms.filter((room) => room.status !== "Maintenance").map((room) => room.capacity),
  );
  const requiresSplit = total > capacity;
  const groups = requiresSplit
    ? partitionMajorEnrollments(majorEnrollments, capacity)
    : null;

  return {
    total,
    majorEnrollments,
    requiresSplit,
    groupA: groups?.groupA.map((item) => item.major) ?? [],
    groupB: groups?.groupB.map((item) => item.major) ?? [],
    groupAEnrollment: groups?.enrollmentA ?? 0,
    groupBEnrollment: groups?.enrollmentB ?? 0,
    groupingPossible: !requiresSplit || groups !== null,
  };
}
