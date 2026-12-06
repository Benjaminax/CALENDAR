import type { AcademicLevel, CourseData, IntakeCohort, Programme } from "../App";
import { ACADEMIC_PROGRAMMES } from "./academicProgrammes";

export interface AcityStudent {
  id: string; // e.g. "AC-2023-CS-0042"
  name: string; // e.g. "Kofi Mensah"
  email: string;
  major: string; // "CS", "CE", "EE", "ME", "AC", "BF", etc.
  level: AcademicLevel; // "100" | "200" | "300" | "400"
  cohort: "Cohort 1 (Sept)" | "Cohort 2 (Jan)";
  registeredCourses: string[]; // Course codes: ["CS 201", "MATH 201"]
  registrationStatus: "Verified" | "Provisional" | "Audit";
  registeredAt: string;
}

export interface AcityCourseEnrollmentStats {
  courseCode: string;
  total: number;
  cohort1Count: number;
  cohort2Count: number;
  byMajor: Record<string, number>;
  students: AcityStudent[];
  requiresSplit: boolean;
  groupAllocation: string;
}

const SIS_STORAGE_KEY = "acity_2_0_sis_students_v1";
const SIS_LAST_SYNC_KEY = "acity_2_0_sis_last_sync_v1";

const FIRST_NAMES = [
  "Kofi", "Kwame", "Yaw", "Kwesi", "Kwabena", "Kojo", "Fiifi", "Ekow",
  "Ama", "Akosua", "Abena", "Yaa", "Afia", "Adwoa", "Esi", "Baaba",
  "Nana", "Emmanuel", "Samuel", "Daniel", "Michael", "Prince", "David",
  "Grace", "Mercy", "Priscilla", "Jennifer", "Blessing", "Dorothy", "Sarah",
  "Selorm", "Dzidzor", "Eyram", "Mawuli", "Elikem", "Kekeli", "Fafa",
  "Farouk", "Rashid", "Amina", "Zainab", "Abdul", "Fatima", "Ibrahim"
];

const LAST_NAMES = [
  "Mensah", "Osei", "Boateng", "Appiah", "Agyeman", "Asante", "Frimpong",
  "Owusu", "Adjei", "Darko", "Amponsah", "Acheampong", "Antwi", "Boakye",
  "Baffoe", "Quaye", "Tetteh", "Tagoe", "Lartey", "Aryee", "Addy", "Lamptey",
  "Arthur", "Crankson", "Bissue", "Bortey", "Dadzie", "Eshun", "Acquah",
  "Yeboah", "Forson", "Aidoo", "Danquah", "Kusi", "Twumasi", "Sackey"
];

function generateStudentId(index: number, major: string, level: string): string {
  const yearOffset = 2024 - (parseInt(level, 10) / 100 - 1);
  return `AC-${yearOffset}-${major}-${String(index + 1).padStart(4, "0")}`;
}

// Generate realistic Acity 2.0 student roster (~1,200 students)
export function generateInitialAcityRoster(): AcityStudent[] {
  const students: AcityStudent[] = [];
  const levels: AcademicLevel[] = ["100", "200", "300", "400"];
  const totalTarget = 1200;
  const groupsCount = ACADEMIC_PROGRAMMES.length * levels.length;
  const perGroup = Math.floor(totalTarget / groupsCount);
  const remainder = totalTarget % groupsCount;

  let globalIndex = 0;

  ACADEMIC_PROGRAMMES.forEach((prog, pIdx) => {
    levels.forEach((lvl, lIdx) => {
      const groupIdx = pIdx * levels.length + lIdx;
      const count = perGroup + (groupIdx < remainder ? 1 : 0);
      const cohort1Size = Math.ceil(count * 0.55);

      for (let i = 0; i < count; i++) {
        const studentNum = globalIndex + 1;
        const firstName = FIRST_NAMES[studentNum % FIRST_NAMES.length];
        const lastName = LAST_NAMES[(studentNum * 7) % LAST_NAMES.length];
        const cohort = i < cohort1Size ? "Cohort 1 (Sept)" : "Cohort 2 (Jan)";
        const id = generateStudentId(globalIndex, prog.code, lvl);

        // Core registration based on major and level
        const registeredCourses: string[] = [];

        // Level-specific standard enrollments
        if (lvl === "100") {
          registeredCourses.push("CS 101", "MATH 101");
          if (["CS", "CE", "EE"].includes(prog.code)) {
            registeredCourses.push("ENG 101");
          } else {
            registeredCourses.push("BA 101");
          }
        } else if (lvl === "200") {
          if (["CS", "CE"].includes(prog.code)) {
            // CS 201 has CS and CE students (approx 84 students -> triggers >= 60 split!)
            registeredCourses.push("CS 201", "MATH 201", "CS 202");
          } else if (["EE", "EC"].includes(prog.code)) {
            registeredCourses.push("EE 201", "MATH 201");
          } else {
            registeredCourses.push("BA 201", "ECON 201");
          }
        } else if (lvl === "300") {
          if (["CS", "CE"].includes(prog.code)) {
            registeredCourses.push("CS 301", "CS 305");
          } else {
            registeredCourses.push("BA 301");
          }
        } else if (lvl === "400") {
          if (prog.code === "CS") {
            registeredCourses.push("CS 4134", "CS 4140");
            // Some enrolled in AI 4125
            if (i % 2 === 0) registeredCourses.push("AI 4125");
            if (i % 3 === 0) registeredCourses.push("CS 4132");
            if (i % 4 === 0) registeredCourses.push("CS/IT 4131");
          } else if (prog.code === "CE") {
            registeredCourses.push("AI 4125", "CE 401");
            if (i % 2 === 0) registeredCourses.push("CS 4140");
          } else {
            registeredCourses.push("BA 401");
          }
        }

        students.push({
          id,
          name: `${firstName} ${lastName}`,
          email: `${firstName.toLowerCase()}.${lastName.toLowerCase()}${studentNum}@acity.edu.gh`,
          major: prog.code,
          level: lvl,
          cohort,
          registeredCourses,
          registrationStatus: i % 15 === 0 ? "Provisional" : "Verified",
          registeredAt: `2024-09-${String((studentNum % 20) + 1).padStart(2, "0")}`,
        });

        globalIndex++;
      }
    });
  });

  return students;
}

// Load students from localStorage or initialize
export function getAcityStudents(): AcityStudent[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(SIS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch (err) {
    console.warn("Failed to load Acity 2.0 SIS students from storage:", err);
  }

  return [];
}

// Save students
export function saveAcityStudents(students: AcityStudent[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(SIS_STORAGE_KEY, JSON.stringify(students));
  } catch (err) {
    console.error("Failed to save Acity 2.0 SIS students:", err);
  }
}

// Get last sync timestamp
export function getLastSisSyncTime(): string {
  if (typeof window === "undefined") return "Just now";
  return localStorage.getItem(SIS_LAST_SYNC_KEY) || "Synced today at 08:30 GMT";
}

export function setLastSisSyncTime(): void {
  if (typeof window === "undefined") return;
  const now = new Date();
  const timeStr = now.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  localStorage.setItem(SIS_LAST_SYNC_KEY, `Synced ${timeStr}`);
}

// Normalize course code for matching (e.g. "CS201" vs "CS 201")
export function normalizeCourseCode(code: string): string {
  return code.toUpperCase().replace(/\s+/g, "").trim();
}

// Get all students enrolled in a specific course
export function getCourseEnrolledStudents(courseCode: string): AcityStudent[] {
  const students = getAcityStudents();
  const target = normalizeCourseCode(courseCode);

  return students.filter((s) =>
    s.registeredCourses.some((c) => {
      const norm = normalizeCourseCode(c);
      return norm === target || target.includes(norm) || norm.includes(target);
    }),
  );
}

// Get rich enrollment statistics from Acity 2.0 SIS for a course
export function getCourseEnrollmentStats(
  courseCode: string,
  fallbackBaseline = 45,
): AcityCourseEnrollmentStats {
  const enrolledStudents = getCourseEnrolledStudents(courseCode);
  let total = enrolledStudents.length;

  // If no synthetic match, use baseline to maintain university consistency
  if (total === 0) {
    total = fallbackBaseline;
  }

  let cohort1Count = 0;
  let cohort2Count = 0;
  const byMajor: Record<string, number> = {};

  if (enrolledStudents.length > 0) {
    enrolledStudents.forEach((st) => {
      if (st.cohort === "Cohort 1 (Sept)") cohort1Count++;
      else cohort2Count++;
      byMajor[st.major] = (byMajor[st.major] || 0) + 1;
    });
  } else {
    cohort1Count = Math.ceil(total * 0.55);
    cohort2Count = total - cohort1Count;
    byMajor["Informatics"] = total;
  }

  const requiresSplit = total >= 60;
  let groupAllocation = "Single Group";

  if (requiresSplit) {
    const majors = Object.keys(byMajor).sort((a, b) => (byMajor[b] || 0) - (byMajor[a] || 0));
    if (majors.length >= 2) {
      groupAllocation = `Group A (${majors[0]} - ${byMajor[majors[0]]}) & Group B (${majors.slice(1).join("/")} - ${total - (byMajor[majors[0]] || 0)})`;
    } else {
      const half = Math.ceil(total / 2);
      groupAllocation = `Group A (${half}) & Group B (${total - half})`;
    }
  }

  return {
    courseCode,
    total,
    cohort1Count,
    cohort2Count,
    byMajor,
    students: enrolledStudents,
    requiresSplit,
    groupAllocation,
  };
}

// Sync all courses with Acity 2.0 SIS student registration data
export function syncCoursesWithAcitySIS(courses: CourseData[]): {
  updatedCourses: CourseData[];
  stats: {
    totalStudents: number;
    coursesUpdated: number;
    splitTriggeredCourses: string[];
    syncedAt: string;
  };
} {
  const allStudents = getAcityStudents();
  const splitTriggeredCourses: string[] = [];
  let coursesUpdated = 0;

  const updatedCourses = courses.map((course) => {
    const stats = getCourseEnrollmentStats(course.code, course.enrollment || 45);
    const newEnrollment = stats.total;
    const isSplit = newEnrollment >= 60;

    if (isSplit && !course.requiresSplit) {
      splitTriggeredCourses.push(`${course.code} (${newEnrollment} students)`);
    }

    coursesUpdated++;

    return {
      ...course,
      enrollment: newEnrollment,
      requiresSplit: isSplit,
      groupAllocation: isSplit ? stats.groupAllocation : "Single Group",
    };
  });

  setLastSisSyncTime();

  return {
    updatedCourses,
    stats: {
      totalStudents: allStudents.length,
      coursesUpdated,
      splitTriggeredCourses,
      syncedAt: getLastSisSyncTime(),
    },
  };
}

// Simulate enrollment shift (+/- delta students in Acity 2.0 SIS)
export function simulateEnrollmentShift(courseCode: string, delta: number): AcityCourseEnrollmentStats {
  const students = getAcityStudents();
  const target = normalizeCourseCode(courseCode);

  if (delta > 0) {
    // Add delta students to this course
    const eligible = students.filter(
      (s) =>
        !s.registeredCourses.some((c) => normalizeCourseCode(c) === target),
    );
    const toAdd = eligible.slice(0, delta);
    toAdd.forEach((s) => s.registeredCourses.push(courseCode));
  } else if (delta < 0) {
    // Remove students from this course
    const countToRemove = Math.abs(delta);
    let removed = 0;
    for (const s of students) {
      const idx = s.registeredCourses.findIndex(
        (c) => normalizeCourseCode(c) === target,
      );
      if (idx !== -1 && removed < countToRemove) {
        s.registeredCourses.splice(idx, 1);
        removed++;
      }
    }
  }

  saveAcityStudents(students);
  return getCourseEnrollmentStats(courseCode);
}
