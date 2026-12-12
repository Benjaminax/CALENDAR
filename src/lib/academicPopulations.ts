import type { AcademicLevel } from "./academicProgrammes";

export type SemesterNumber = 1 | 2;

export interface ProgrammeLevelPopulation {
  programmeCode: string;
  level: AcademicLevel;
  studentCount: number;
}

export interface ElectiveTrackPopulation {
  programmeCode: string;
  trackName: string;
  studentCount: number;
}

export interface StudentPopulationRecord {
  academicYear: string;
  semester: SemesterNumber;
  programmeLevelPopulations: ProgrammeLevelPopulation[];
  electiveTrackPopulations: ElectiveTrackPopulation[];
}

function getTermRecord(
  records: StudentPopulationRecord[],
  academicYear: string,
  semester: SemesterNumber,
) {
  return records.find(
    (record) => record.academicYear === academicYear && record.semester === semester,
  );
}

export function getProgrammeLevelPopulation(
  records: StudentPopulationRecord[],
  academicYear: string,
  semester: SemesterNumber,
  programmeCode: string,
  level: AcademicLevel,
  legacyValue = 0,
) {
  const population = getTermRecord(records, academicYear, semester)?.programmeLevelPopulations.find(
    (item) => item.programmeCode === programmeCode && item.level === level,
  );
  return population?.studentCount ?? legacyValue;
}

export function hasProgrammeLevelPopulation(
  records: StudentPopulationRecord[],
  academicYear: string,
  semester: SemesterNumber,
  programmeCode: string,
  level: AcademicLevel,
) {
  return getTermRecord(records, academicYear, semester)?.programmeLevelPopulations.some(
    (item) => item.programmeCode === programmeCode && item.level === level,
  ) ?? false;
}

export function getElectiveTrackPopulation(
  records: StudentPopulationRecord[],
  academicYear: string,
  semester: SemesterNumber,
  programmeCode: string,
  trackName: string,
) {
  return getTermRecord(records, academicYear, semester)?.electiveTrackPopulations.find(
    (item) => item.programmeCode === programmeCode && item.trackName === trackName,
  )?.studentCount;
}

export function hasElectiveTrackPopulation(
  records: StudentPopulationRecord[],
  academicYear: string,
  semester: SemesterNumber,
  programmeCode: string,
  trackName: string,
) {
  return getTermRecord(records, academicYear, semester)?.electiveTrackPopulations.some(
    (item) => item.programmeCode === programmeCode && item.trackName === trackName,
  ) ?? false;
}

function updateTermRecord(
  records: StudentPopulationRecord[],
  academicYear: string,
  semester: SemesterNumber,
  update: (record: StudentPopulationRecord) => StudentPopulationRecord,
) {
  const current = getTermRecord(records, academicYear, semester) ?? {
    academicYear,
    semester,
    programmeLevelPopulations: [],
    electiveTrackPopulations: [],
  };
  const updated = update(current);
  return [
    ...records.filter(
      (record) => record.academicYear !== academicYear || record.semester !== semester,
    ),
    updated,
  ];
}

export function setProgrammeLevelPopulation(
  records: StudentPopulationRecord[],
  academicYear: string,
  semester: SemesterNumber,
  programmeCode: string,
  level: AcademicLevel,
  studentCount: number,
) {
  const safeCount = Number.isFinite(studentCount) ? Math.max(0, Math.floor(studentCount)) : 0;
  return updateTermRecord(records, academicYear, semester, (record) => ({
    ...record,
    programmeLevelPopulations: [
      ...record.programmeLevelPopulations.filter(
        (item) => item.programmeCode !== programmeCode || item.level !== level,
      ),
      { programmeCode, level, studentCount: safeCount },
    ],
  }));
}

export function setElectiveTrackPopulation(
  records: StudentPopulationRecord[],
  academicYear: string,
  semester: SemesterNumber,
  programmeCode: string,
  trackName: string,
  studentCount: number,
) {
  const safeCount = Number.isFinite(studentCount) ? Math.max(0, Math.floor(studentCount)) : 0;
  return updateTermRecord(records, academicYear, semester, (record) => ({
    ...record,
    electiveTrackPopulations: [
      ...record.electiveTrackPopulations.filter(
        (item) => item.programmeCode !== programmeCode || item.trackName !== trackName,
      ),
      { programmeCode, trackName, studentCount: safeCount },
    ],
  }));
}
