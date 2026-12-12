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
] as const;

export type Programme = (typeof ACADEMIC_PROGRAMMES)[number]["code"];

export type AcademicLevel = "100" | "200" | "300" | "400";
export type ProgrammeDegreeType = "BBA" | "BA" | "BSC";

export interface AcademicProgrammeRecord {
  code: string;
  catalogueId: string;
  name: string;
  department: string;
  degreeType: ProgrammeDegreeType;
  levels: AcademicLevel[];
  studentCounts: Record<AcademicLevel, number>;
  structureMode?: "Repeat" | "Progressive";
  startingLevel?: AcademicLevel;
  levelCourseCodes?: Partial<Record<AcademicLevel, string[]>>;
}

const historicalStudentCounts: Record<string, Record<AcademicLevel, number>> = {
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
};

export const DEFAULT_ACADEMIC_PROGRAMME_RECORDS: AcademicProgrammeRecord[] =
  ACADEMIC_PROGRAMMES.map((programme): AcademicProgrammeRecord => ({
    ...programme,
    degreeType: programme.catalogueId.startsWith("bba-")
      ? "BBA"
      : programme.catalogueId.startsWith("ba-")
        ? "BA"
        : "BSC",
    levels: ["100", "200", "300", "400"],
    studentCounts: historicalStudentCounts[programme.code],
    structureMode: "Progressive",
    startingLevel: "100",
    levelCourseCodes: {},
  }));
