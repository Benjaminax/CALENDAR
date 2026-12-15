import academicCatalogue from "../data/academic-catalogue.json" with { type: "json" };

export const ACADEMIC_PROGRAMMES = [
  {
    code: "AC",
    catalogueId: "bba-accounting",
    name: "BBA Accounting",
    department: "Business Administration and Entrepreneurship",
  },
  {
    code: "BF",
    catalogueId: "bba-banking-finance",
    name: "BBA Banking and Finance",
    department: "Business Administration and Entrepreneurship",
  },
  {
    code: "EP",
    catalogueId: "bba-entrepreneurship",
    name: "BBA Entrepreneurship",
    department: "Business Administration and Entrepreneurship",
  },
  {
    code: "HR",
    catalogueId: "bba-human-resource-management",
    name: "BBA Human Resource Management",
    department: "Business Administration and Entrepreneurship",
  },
  {
    code: "MK",
    catalogueId: "bba-marketing",
    name: "BBA Marketing",
    department: "Business Administration and Entrepreneurship",
  },
  {
    code: "AP",
    catalogueId: "ba-advertising-public-relations",
    name: "BA Advertising and Public Relations",
    department: "Communication Arts",
  },
  {
    code: "JM",
    catalogueId: "ba-journalism-mass-communication",
    name: "BA Journalism and Mass Communication",
    department: "Communication Arts",
  },
  {
    code: "CE",
    catalogueId: "bsc-computer-engineering",
    name: "BSc Computer Engineering",
    department: "Electrical, Electronics & Computer Engineering",
  },
  {
    code: "EE",
    catalogueId: "bsc-electrical-electronics-engineering",
    name: "BSc Electrical and Electronics Engineering",
    department: "Electrical, Electronics & Computer Engineering",
  },
  {
    code: "EC",
    catalogueId: "bsc-electronics-communications-engineering",
    name: "BSc Electronics and Communications Engineering",
    department: "Electrical, Electronics & Computer Engineering",
  },
  {
    code: "ME",
    catalogueId: "bsc-mechanical-engineering",
    name: "BSc Mechanical Engineering",
    department: "Mechanical, Industrial & Systems Engineering",
  },
  {
    code: "RE",
    catalogueId: "bsc-robotics-engineering",
    name: "BSc Robotics Engineering",
    department: "Mechanical, Industrial & Systems Engineering",
  },
  {
    code: "IE",
    catalogueId: "bsc-industrial-systems-engineering",
    name: "BSc Industrial and Systems Engineering",
    department: "Mechanical, Industrial & Systems Engineering",
  },
  {
    code: "BE",
    catalogueId: "bsc-biomedical-engineering",
    name: "BSc Biomedical Engineering",
    department: "Biomedical Engineering",
  },
  {
    code: "CS",
    catalogueId: "bsc-computer-science",
    name: "BSc Computer Science",
    department: "Computational Sciences",
  },
  {
    code: "AI",
    catalogueId: "bsc-artificial-intelligence",
    name: "BSc Artificial Intelligence",
    department: "Computational Sciences",
  },
  {
    code: "IT",
    catalogueId: "bsc-information-technology",
    name: "BSc Information Technology",
    department: "Informatics",
  },
  {
    code: "MDS",
    catalogueId: "msc-data-science-analytics",
    name: "MSc Data Science and Analytics",
    department: "Computational Sciences",
  },
  {
    code: "CYB",
    catalogueId: "msc-cyber-security",
    name: "MSc Cyber Security",
    department: "Computational Sciences",
  },
] as const;

export type Programme = (typeof ACADEMIC_PROGRAMMES)[number]["code"];

export type AcademicLevel = "100" | "200" | "300" | "400" | "500" | "600";
export type ProgrammeDegreeType = "BBA" | "BA" | "BSC" | "MSC" | "MBA" | "MA";

export const UNDERGRADUATE_LEVELS: AcademicLevel[] = ["100", "200", "300", "400"];
export const MASTERS_LEVELS: AcademicLevel[] = ["500", "600"];
export const ALL_ACADEMIC_LEVELS: AcademicLevel[] = ["100", "200", "300", "400", "500", "600"];

export interface AcademicProgrammeRecord {
  code: string;
  catalogueId: string;
  name: string;
  department: string;
  degreeType: ProgrammeDegreeType;
  levels: AcademicLevel[];
  studentCounts: Partial<Record<AcademicLevel, number>>;
  durationYears?: number;
  semestersPerYear?: number;
  teachingWeeksPerSemester?: number;
  structureMode?: "Repeat" | "Progressive";
  startingLevel?: AcademicLevel;
  levelCourseCodes?: Partial<Record<AcademicLevel, string[]>>;
}

export interface ProgrammeDurationInfo {
  isMasters: boolean;
  years: number;
  semestersPerYear: number;
  totalSemesters: number;
  teachingWeeksPerSemester: number;
  levels: AcademicLevel[];
  startingLevel: AcademicLevel;
  finalLevel: AcademicLevel;
  progressionLabel: string;
  summaryLabel: string;
}

export interface DefaultCatalogueCourseSeed {
  code: string;
  title: string;
  department: string;
  academicFaculty: string;
  faculty: string;
  credits: number;
  lectureHours: number;
  labHours: number;
  enrollment: number;
  sections: number;
  requiresSplit: boolean;
  level: AcademicLevel;
  levels: AcademicLevel[];
  semester: 1 | 2;
  isCore: boolean;
  universal: boolean;
  programmes: string;
  sessionSplit: string;
}

const historicalStudentCounts: Record<string, Partial<Record<AcademicLevel, number>>> = {
  AC: { "100": 8, "200": 18, "300": 5, "400": 5 },
  BF: { "100": 10, "200": 13, "300": 10, "400": 8 },
  EP: { "100": 12, "200": 18, "300": 14, "400": 11 },
  HR: { "100": 10, "200": 7, "300": 6, "400": 6 },
  MK: { "100": 14, "200": 7, "300": 8, "400": 7 },
  AP: { "100": 6, "200": 6, "300": 3, "400": 6 },
  JM: { "100": 9, "200": 5, "300": 11, "400": 3 },
  CE: { "100": 10, "200": 15, "300": 9, "400": 0 },
  EE: { "100": 7, "200": 10, "300": 6, "400": 9 },
  EC: { "100": 5, "200": 4, "300": 0, "400": 0 },
  ME: { "100": 17, "200": 7, "300": 3, "400": 8 },
  RE: { "100": 3, "200": 4, "300": 5, "400": 1 },
  IE: { "100": 4, "200": 1, "300": 0, "400": 0 },
  BE: { "100": 5, "200": 13, "300": 6, "400": 7 },
  CS: { "100": 47, "200": 49, "300": 51, "400": 33 },
  AI: { "100": 12, "200": 4, "300": 4, "400": 5 },
  IT: { "100": 25, "200": 40, "300": 29, "400": 11 },
  MDS: { "500": 15, "600": 12 },
  CYB: { "500": 15, "600": 12 },
};

export function isMastersDegreeType(degreeType: ProgrammeDegreeType | string | undefined): boolean {
  return degreeType === "MSC" || degreeType === "MBA" || degreeType === "MA";
}

export function isMastersProgramme(
  programme: Partial<Pick<AcademicProgrammeRecord, "degreeType" | "levels">>,
): boolean {
  if (isMastersDegreeType(programme.degreeType)) return true;
  return Boolean(programme.levels?.some((level) => level === "500" || level === "600"));
}

export function inferDegreeTypeFromCatalogueId(catalogueId: string): ProgrammeDegreeType {
  const lower = catalogueId.toLowerCase();
  if (lower.startsWith("bba-")) return "BBA";
  if (lower.startsWith("ba-")) return "BA";
  if (lower.startsWith("msc-")) return "MSC";
  if (lower.startsWith("mba-")) return "MBA";
  if (lower.startsWith("ma-")) return "MA";
  return "BSC";
}

export function getDefaultLevelsForDegreeType(degreeType: ProgrammeDegreeType): AcademicLevel[] {
  return isMastersDegreeType(degreeType) ? [...MASTERS_LEVELS] : [...UNDERGRADUATE_LEVELS];
}

export function getProgrammeDurationInfo(
  programme: Partial<AcademicProgrammeRecord>,
): ProgrammeDurationInfo {
  const isMasters = isMastersProgramme(programme);
  const rawLevels =
    programme.levels && programme.levels.length > 0
      ? programme.levels
      : getDefaultLevelsForDegreeType(programme.degreeType ?? (isMasters ? "MSC" : "BSC"));
  const levels = [...new Set(rawLevels)].sort((a, b) => Number(a) - Number(b));
  const years = Math.max(
    1,
    Math.round(
      Number(programme.durationYears) > 0
        ? Number(programme.durationYears)
        : levels.length || (isMasters ? 2 : 4),
    ),
  );
  const semestersPerYear = Math.max(
    1,
    Math.min(3, Math.round(Number(programme.semestersPerYear) || 2)),
  );
  const totalSemesters = years * semestersPerYear;
  const teachingWeeksPerSemester = Math.max(
    1,
    Math.min(26, Math.round(Number(programme.teachingWeeksPerSemester) || 12)),
  );
  const startingLevel = programme.startingLevel ?? levels[0] ?? (isMasters ? "500" : "100");
  const finalLevel = levels[levels.length - 1] ?? startingLevel;
  const progressionLabel = `${levels.map((lvl) => `L${lvl}`).join(" → ")} → Graduated`;
  const levelRange =
    levels.length > 1 ? `Levels ${levels[0]}–${levels[levels.length - 1]}` : `Level ${levels[0]}`;
  const summaryLabel = `${years} ${years === 1 ? "Year" : "Years"} · ${totalSemesters} Semesters · ${levelRange}`;

  return {
    isMasters,
    years,
    semestersPerYear,
    totalSemesters,
    teachingWeeksPerSemester,
    levels,
    startingLevel,
    finalLevel,
    progressionLabel,
    summaryLabel,
  };
}

export const DEFAULT_ACADEMIC_PROGRAMME_RECORDS: AcademicProgrammeRecord[] =
  ACADEMIC_PROGRAMMES.map((programme): AcademicProgrammeRecord => {
    const degreeType = inferDegreeTypeFromCatalogueId(programme.catalogueId);
    const isMasters = isMastersDegreeType(degreeType);
    const levels = getDefaultLevelsForDegreeType(degreeType);
    return {
      ...programme,
      degreeType,
      levels,
      studentCounts: historicalStudentCounts[programme.code] ?? {},
      durationYears: isMasters ? 2 : 4,
      semestersPerYear: 2,
      teachingWeeksPerSemester: 12,
      structureMode: "Progressive",
      startingLevel: isMasters ? "500" : "100",
      levelCourseCodes: {},
    };
  });

export function mergeDefaultMastersProgrammes(
  existing: AcademicProgrammeRecord[],
): AcademicProgrammeRecord[] {
  const existingCodes = new Set(existing.map((item) => item.code));
  const defaultsByCode = new Map(
    DEFAULT_ACADEMIC_PROGRAMME_RECORDS.map((record) => [record.code, record]),
  );

  const normalized = existing.map((record) => {
    const fallback = defaultsByCode.get(record.code);
    const isMasters = isMastersProgramme(record);
    return {
      ...record,
      durationYears:
        record.durationYears ??
        fallback?.durationYears ??
        Math.max(1, record.levels?.length || (isMasters ? 2 : 4)),
      semestersPerYear: record.semestersPerYear ?? fallback?.semestersPerYear ?? 2,
      teachingWeeksPerSemester:
        record.teachingWeeksPerSemester ?? fallback?.teachingWeeksPerSemester ?? 12,
    };
  });

  const missingMasters = DEFAULT_ACADEMIC_PROGRAMME_RECORDS.filter(
    (record) => isMastersProgramme(record) && !existingCodes.has(record.code),
  );
  return [...normalized, ...missingMasters];
}

export function getDefaultMastersCoursesFromCatalogue(): DefaultCatalogueCourseSeed[] {
  const mastersProgrammes = DEFAULT_ACADEMIC_PROGRAMME_RECORDS.filter((programme) =>
    isMastersProgramme(programme),
  );
  const programmeByCatalogueId = new Map(
    mastersProgrammes.map((programme) => [programme.catalogueId, programme]),
  );
  const catalogueCourses = Array.isArray(academicCatalogue.courses)
    ? academicCatalogue.courses
    : [];

  return catalogueCourses
    .filter((entry) => programmeByCatalogueId.has(entry.programmeId))
    .map((entry) => {
      const programme = programmeByCatalogueId.get(entry.programmeId)!;
      const level: AcademicLevel =
        entry.level === "600" ? "600" : entry.level === "500" ? "500" : "500";
      const semester: 1 | 2 = entry.semester === 2 ? 2 : 1;
      const isElective = /elective/i.test(entry.category || "");
      const title = isElective && !/\(Elective\)/i.test(entry.title)
        ? `${entry.title} (Elective)`
        : entry.title;
      const hasPractical = Number(entry.practicalHours) > 0;
      const lectureHours = hasPractical ? 2 : 3;
      const labHours = hasPractical ? 1 : 0;

      return {
        code: entry.code,
        title,
        department: programme.department,
        academicFaculty: "Faculty of Computational Science & Informatics",
        faculty: "Unassigned",
        credits: Number(entry.credits) || 3,
        lectureHours,
        labHours,
        enrollment: programme.studentCounts[level] ?? 15,
        sections: 1,
        requiresSplit: false,
        level,
        levels: [level],
        semester,
        isCore: !isElective,
        universal: false,
        programmes: `${programme.degreeType}-${programme.code}`,
        sessionSplit: String(lectureHours + labHours),
      };
    });
}
