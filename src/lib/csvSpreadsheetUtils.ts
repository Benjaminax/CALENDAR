import readXlsxFile from "read-excel-file/browser";
import type { AcademicLevel } from "../App";

/**
 * Reads either an Excel (.xlsx/.xls) or CSV (.csv) file into a 2D string array.
 * Handles read-excel-file v9's Sheet[] ({ sheet, data }) return shape as well as Row[].
 */
export async function readSpreadsheetFile(file: File): Promise<string[][]> {
  if (file.name.toLowerCase().endsWith(".xlsx") || file.name.toLowerCase().endsWith(".xls")) {
    const raw = (await readXlsxFile(file)) as unknown;
    let sheetRows: unknown[][] = [];

    if (Array.isArray(raw) && raw.length > 0) {
      const first = raw[0] as unknown;
      if (Array.isArray(first)) {
        sheetRows = raw as unknown[][];
      } else if (first && typeof first === "object" && "data" in first) {
        // read-excel-file v9 returns Sheet[] = [{ sheet: string, data: Row[] }, ...]
        const sheets = raw as { sheet: string; data: unknown[][] }[];
        const nonEmpty = sheets.find((s) => Array.isArray(s.data) && s.data.length > 0);
        sheetRows = nonEmpty ? nonEmpty.data : [];
      }
    }

    return sheetRows.map((row) =>
      Array.isArray(row)
        ? row.map((cell) => (cell !== null && cell !== undefined ? String(cell).trim() : ""))
        : [],
    );
  }

  const text = await file.text();
  return parseCSV(text);
}

export function parseCSV(text: string): string[][] {
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  return lines.map((line) => {
    const result: string[] = [];
    let current = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const char = line[i];
      if (char === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (char === "," && !inQuotes) {
        result.push(current.trim());
        current = "";
      } else {
        current += char;
      }
    }
    result.push(current.trim());
    return result;
  });
}

export function downloadCSV(filename: string, headers: string[], rows: (string | number)[][]) {
  const escapeCell = (val: string | number) => {
    const str = String(val ?? "");
    if (str.includes(",") || str.includes('"') || str.includes("\n")) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const csvContent = [
    headers.map(escapeCell).join(","),
    ...rows.map((row) => row.map(escapeCell).join(",")),
  ].join("\r\n");

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.setAttribute("href", url);
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function inferCourseLevel(code: string): AcademicLevel {
  const match = code.match(/(\d{3,4})/);
  if (!match) return "100";
  const num = parseInt(match[1], 10);
  if (num >= 600) return "600";
  if (num >= 500) return "500";
  if (num >= 400) return "400";
  if (num >= 300) return "300";
  if (num >= 200) return "200";
  return "100";
}

export interface ParsedCourseImportResult {
  mergedCourses: import("../App").CourseData[];
  importedCount: number;
  updatedCount: number;
  extractedLecturers: { name: string; department: string }[];
}

export function parseSessionSplit(splitStr: string, fallbackTotal: number): number[] {
  const parts = splitStr
    .split("+")
    .map((p) => parseInt(p.trim(), 10))
    .filter((n) => !Number.isNaN(n) && n > 0);
  if (parts.length > 0) return parts;
  if (fallbackTotal === 4) return [2, 2];
  return fallbackTotal > 0 ? [fallbackTotal] : [0];
}

/**
 * Parses course rows from either the 16-column courses_updated.xlsx/csv format
 * or the legacy 8-column course template, merging into existing courses.
 */
export function parseCoursesFromSpreadsheetRows(
  rows: string[][],
  existingCourses: import("../App").CourseData[],
): ParsedCourseImportResult {
  if (rows.length < 2) {
    throw new Error("Spreadsheet must contain a header row and at least 1 data row.");
  }

  const headers = rows[0].map((h) => h.toLowerCase().trim());
  const codeIdx = headers.findIndex((h) => h.includes("code"));
  const titleIdx = headers.findIndex((h) => h.includes("name") || h.includes("title"));
  const deptIdx = headers.findIndex((h) => h.includes("dept") || h.includes("department"));
  const acadFacultyIdx = headers.findIndex((h) => h === "faculty" || h.includes("academic faculty"));
  const lecturerIdx = headers.findIndex(
    (h) =>
      h.includes("lecturer") ||
      h.includes("instructor") ||
      h.includes("teacher") ||
      h === "teachers",
  );
  const levelIdx = headers.findIndex((h) => h === "level" || h.includes("level"));
  const semesterIdx = headers.findIndex((h) => h === "semester" || h.includes("semester"));
  const coreIdx = headers.findIndex(
    (h) => h === "core" || h.includes("core") || h.includes("category"),
  );
  const cohortIdx = headers.findIndex((h) => h.includes("cohort"));
  const universalIdx = headers.findIndex((h) => h.includes("universal"));
  const progIdx = headers.findIndex(
    (h) => h.includes("programme") || h.includes("group") || h.includes("major"),
  );
  const sectionsIdx = headers.findIndex((h) => h === "sections" || h.includes("section"));
  const hoursIdx = headers.findIndex(
    (h) => h.includes("periods / week") || h.includes("periods/week") || h.includes("hour"),
  );
  const splitIdx = headers.findIndex((h) => h.includes("session split") || h === "split");
  const totalPeriodsIdx = headers.findIndex((h) => h.includes("total scheduled"));
  const creditIdx = headers.findIndex((h) => h.includes("credit"));
  const enrollIdx = headers.findIndex((h) => h.includes("enroll") || h.includes("student"));
  const roomRequirementIdx = headers.findIndex(
    (h) => h.includes("room requirement") || h.includes("classroom requirement"),
  );
  const groupALecturerIdx = headers.findIndex(
    (h) => h.includes("group a lecturer") || h.includes("group a teacher"),
  );
  const groupBLecturerIdx = headers.findIndex(
    (h) => h.includes("group b lecturer") || h.includes("group b teacher"),
  );
  const scheduledIdx = headers.findIndex((h) => h === "scheduled");
  const notesIdx = headers.findIndex((h) => h.includes("note"));

  if (codeIdx === -1 || titleIdx === -1) {
    throw new Error('Spreadsheet must include columns with "Course Code" and "Course Name/Title".');
  }

  let importedCount = 0;
  let updatedCount = 0;
  const newCoursesMap = new Map<string, import("../App").CourseData>(
    existingCourses.map((c) => [c.code.toUpperCase(), c]),
  );
  const lecturerMap = new Map<string, string>();

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const code = row[codeIdx]?.trim().toUpperCase();
    const title = row[titleIdx]?.trim();
    if (!code || !title) continue;

    const existing = newCoursesMap.get(code);
    const department =
      deptIdx !== -1 && row[deptIdx]
        ? row[deptIdx].trim()
        : acadFacultyIdx !== -1 && row[acadFacultyIdx]
          ? row[acadFacultyIdx].trim()
          : existing?.department || "Informatics";
    const academicFaculty =
      acadFacultyIdx !== -1 && row[acadFacultyIdx]
        ? row[acadFacultyIdx].trim()
        : existing?.academicFaculty;
    const rawLecturers =
      lecturerIdx !== -1 && row[lecturerIdx]
        ? row[lecturerIdx].trim()
        : existing?.faculty || "Unassigned";

    const rawCredits = creditIdx !== -1 ? parseInt(row[creditIdx], 10) : NaN;
    const credits = !Number.isNaN(rawCredits) ? rawCredits : existing?.credits || 3;

    const rawHours = hoursIdx !== -1 ? parseInt(row[hoursIdx], 10) : NaN;
    const totalHours = !Number.isNaN(rawHours)
      ? rawHours
      : existing
        ? existing.lectureHours + existing.labHours
        : 3;

    const rawEnroll = enrollIdx !== -1 ? parseInt(row[enrollIdx], 10) : NaN;
    const enrollment = !Number.isNaN(rawEnroll) ? rawEnroll : existing?.enrollment || 45;
    const sections =
      sectionsIdx !== -1 && row[sectionsIdx] !== ""
        ? parseInt(row[sectionsIdx], 10) || 0
        : existing?.sections ?? (enrollment >= 60 ? 2 : 1);
    const isSplit = enrollment >= 60 || sections > 1;

    const sessionSplit =
      splitIdx !== -1 && row[splitIdx]
        ? row[splitIdx].trim()
        : existing?.sessionSplit || (totalHours === 4 ? "2+2" : String(totalHours));

    const totalScheduledPeriods =
      totalPeriodsIdx !== -1 && row[totalPeriodsIdx] !== ""
        ? parseInt(row[totalPeriodsIdx], 10) || 0
        : existing?.totalScheduledPeriods ?? totalHours * Math.max(sections, 1);

    const rawLevels =
      levelIdx !== -1 && row[levelIdx]
        ? row[levelIdx].split(/[;,|]/)
        : existing?.levels?.length
          ? existing.levels
          : [existing?.level || inferCourseLevel(code)];
    const levels = [
      ...new Set(
        rawLevels
          .map((value) => value.trim())
          .filter(
            (value): value is import("../App").AcademicLevel =>
              value === "100" ||
              value === "200" ||
              value === "300" ||
              value === "400" ||
              value === "500" ||
              value === "600",
          ),
      ),
    ];
    const level = levels[0] || existing?.level || inferCourseLevel(code);
    const rawSem = semesterIdx !== -1 ? row[semesterIdx]?.trim().toLowerCase() : "";
    const semester: 1 | 2 = rawSem.includes("2")
      ? 2
      : rawSem.includes("1")
        ? 1
        : existing?.semester || 1;
    const rawCore = coreIdx !== -1 ? row[coreIdx]?.trim().toLowerCase() : "";
    const isCore =
      coreIdx !== -1 && rawCore
        ? !rawCore.includes("no") && !rawCore.includes("elec")
        : existing?.isCore ?? true;
    const cohort = cohortIdx !== -1 ? row[cohortIdx]?.trim() || "" : existing?.cohort || "";
    const universal =
      universalIdx !== -1
        ? row[universalIdx]?.trim().toLowerCase() === "yes"
        : existing?.universal ?? false;
    const programmes =
      progIdx !== -1 && row[progIdx] ? row[progIdx].trim() : existing?.programmes || "";
    const scheduled =
      scheduledIdx !== -1
        ? row[scheduledIdx]?.trim().toLowerCase() !== "no"
        : existing?.scheduled ?? totalHours > 0;
    const notes = notesIdx !== -1 ? row[notesIdx]?.trim() || "" : existing?.notes || "";
    const roomRequirement =
      roomRequirementIdx !== -1
        ? row[roomRequirementIdx]?.trim() || undefined
        : existing?.roomRequirement;
    const parseLecturerList = (value: string | undefined) =>
      value
        ? value
            .split(/[;,]/)
            .map((name) => name.trim())
            .filter(Boolean)
        : undefined;
    const groupLecturers = {
      "Group A":
        parseLecturerList(
          groupALecturerIdx !== -1 ? row[groupALecturerIdx] : undefined,
        ) ?? existing?.groupLecturers?.["Group A"],
      "Group B":
        parseLecturerList(
          groupBLecturerIdx !== -1 ? row[groupBLecturerIdx] : undefined,
        ) ?? existing?.groupLecturers?.["Group B"],
    };

    if (rawLecturers && rawLecturers !== "Unassigned") {
      rawLecturers
        .split(/[;,]/)
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((name) => {
          if (!lecturerMap.has(name.toLowerCase())) {
            lecturerMap.set(name.toLowerCase(), `${name}|||${department.split(";")[0].trim()}`);
          }
        });
    }

    const courseItem: import("../App").CourseData = {
      code,
      title,
      department,
      academicFaculty,
      semester,
      isCore,
      level,
      levels: levels.length > 0 ? levels : [inferCourseLevel(code)],
      cohort,
      universal,
      programmes,
      sections,
      sessionSplit,
      totalScheduledPeriods,
      scheduled,
      notes,
      credits,
      lectureHours: totalHours >= 4 ? 2 : totalHours,
      labHours: totalHours >= 4 ? totalHours - 2 : 0,
      weeklySessionHours: parseSessionSplit(sessionSplit, totalHours),
      enrollment,
      faculty: rawLecturers || "Unassigned",
      roomRequirement,
      groupLecturers,
      requiresSplit: isSplit,
      groupAllocation: isSplit ? "Group A + Group B" : existing?.groupAllocation,
      examPaperStatus: existing?.examPaperStatus || "Draft",
    };

    if (existing) updatedCount++;
    else importedCount++;

    newCoursesMap.set(code, courseItem);
  }

  const extractedLecturers = Array.from(lecturerMap.values()).map((val) => {
    const [name, department] = val.split("|||");
    return { name, department };
  });

  return {
    mergedCourses: Array.from(newCoursesMap.values()),
    importedCount,
    updatedCount,
    extractedLecturers,
  };
}

const DAY_NAME_MAP: { match: string; day: number; label: string }[] = [
  { match: "mon", day: 0, label: "Mon" },
  { match: "tue", day: 1, label: "Tue" },
  { match: "wed", day: 2, label: "Wed" },
  { match: "thu", day: 3, label: "Thu" },
  { match: "fri", day: 4, label: "Fri" },
  { match: "sat", day: 5, label: "Sat" },
];

export function parseUnavailabilityString(
  raw: string,
): { day: number; slot: number; reason: string }[] {
  if (!raw || !raw.trim()) return [];
  const entries: { day: number; slot: number; reason: string }[] = [];
  const tokens = raw
    .split(/[;|,]/)
    .map((t) => t.trim())
    .filter(Boolean);

  for (const token of tokens) {
    const lower = token.toLowerCase();
    const dayObj = DAY_NAME_MAP.find((d) => lower.includes(d.match));
    if (!dayObj) continue;

    const reasonMatch = token.match(/\(([^)]+)\)/);
    const reason = reasonMatch ? reasonMatch[1].trim() : "Unavailable";

    // Optional period number e.g. P1, Slot 2, or 08:00
    const periodMatch = token.match(/(?:p|slot)\s*([1-9])/i);
    if (periodMatch) {
      const slot = Math.min(8, Math.max(0, parseInt(periodMatch[1], 10) - 1));
      entries.push({ day: dayObj.day, slot, reason });
    } else {
      // Whole day unavailable (all 9 slots)
      for (let s = 0; s < 9; s++) {
        entries.push({ day: dayObj.day, slot: s, reason });
      }
    }
  }
  return entries;
}

export function formatUnavailabilityString(
  unavailability: { day: number; slot: number; reason: string }[],
): string {
  if (!unavailability || unavailability.length === 0) return "";
  const byDay = new Map<number, { slots: number[]; reason: string }>();
  for (const u of unavailability) {
    const existing = byDay.get(u.day);
    if (existing) {
      if (!existing.slots.includes(u.slot)) existing.slots.push(u.slot);
    } else {
      byDay.set(u.day, { slots: [u.slot], reason: u.reason || "Unavailable" });
    }
  }
  const labels = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const parts: string[] = [];
  Array.from(byDay.entries())
    .sort((a, b) => a[0] - b[0])
    .forEach(([day, info]) => {
      const dayLabel = labels[day] || `Day ${day}`;
      const reasonSuffix =
        info.reason && info.reason !== "Unavailable" ? ` (${info.reason})` : "";
      if (info.slots.length >= 9) {
        parts.push(`${dayLabel}${reasonSuffix}`);
      } else {
        const pList = info.slots
          .sort((a, b) => a - b)
          .map((s) => `P${s + 1}`)
          .join("/");
        parts.push(`${dayLabel} ${pList}${reasonSuffix}`);
      }
    });
  return parts.join("; ");
}

/**
 * Parses lecturers from teachers_courses_faculty.xlsx/csv and merges into FacultyMember[].
 */
export function parseLecturersFromSpreadsheetRows(
  rows: string[][],
  existingFaculty: import("../App").FacultyMember[],
): {
  mergedFaculty: import("../App").FacultyMember[];
  addedCount: number;
  updatedCount: number;
} {
  if (rows.length < 2) {
    throw new Error("Lecturer spreadsheet must contain a header row and at least 1 row.");
  }
  const headers = rows[0].map((h) => h.toLowerCase().trim());
  const nameIdx = headers.findIndex(
    (h) => h.includes("teacher") || h.includes("lecturer") || h.includes("name"),
  );
  const deptIdx = headers.findIndex((h) => h.includes("department") || h.includes("dept"));
  const facIdx = headers.findIndex((h) => h === "faculty" || h.includes("faculty"));
  const emailIdx = headers.findIndex((h) => h.includes("email"));
  const hoursIdx = headers.findIndex((h) => h.includes("period") || h.includes("hour"));
  const coursesIdx = headers.findIndex((h) => h.includes("course"));
  const unavailIdx = headers.findIndex(
    (h) => h.includes("unavail") || h.includes("cannot") || h.includes("off day"),
  );

  if (nameIdx === -1) {
    throw new Error('Spreadsheet must include a "Teacher Name" or "Lecturer" column.');
  }

  const byName = new Map<string, import("../App").FacultyMember>(
    existingFaculty.map((f) => [f.name.trim().toLowerCase(), f]),
  );
  let addedCount = 0;
  let updatedCount = 0;

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const name = row[nameIdx]?.trim();
    if (!name) continue;
    const deptRaw =
      (deptIdx !== -1 && row[deptIdx]?.trim()) ||
      (facIdx !== -1 && row[facIdx]?.trim()) ||
      "General";
    const department = deptRaw.split(";")[0].trim() || "General";
    const loadHours = hoursIdx !== -1 ? parseInt(row[hoursIdx], 10) || 0 : 0;
    const coursesHandled =
      coursesIdx !== -1 && row[coursesIdx]
        ? row[coursesIdx]
            .split(/[;,]/)
            .map((c) => c.trim())
            .filter(Boolean)
        : undefined;
    const unavailability =
      unavailIdx !== -1 && row[unavailIdx]
        ? parseUnavailabilityString(row[unavailIdx])
        : undefined;

    const key = name.toLowerCase();
    const existing = byName.get(key);
    if (existing) {
      byName.set(key, {
        ...existing,
        department: department || existing.department,
        email: (emailIdx !== -1 && row[emailIdx]?.trim().toLowerCase()) || existing.email,
        loadHours: loadHours || existing.loadHours,
        coursesHandled: coursesHandled ?? existing.coursesHandled,
        unavailability: unavailability ?? existing.unavailability,
      });
      updatedCount++;
    } else {
      byName.set(key, {
        id: `fac-${Date.now()}-${i}`,
        name,
        department,
        email: (emailIdx !== -1 && row[emailIdx]?.trim().toLowerCase()) || "",
        confirmed: false,
        confirmedAt: null,
        loadHours,
        coursesHandled: coursesHandled ?? [],
        unavailability: unavailability ?? [],
      });
      addedCount++;
    }
  }

  return {
    mergedFaculty: Array.from(byName.values()),
    addedCount,
    updatedCount,
  };
}

/**
 * Parses classrooms/labs from a spreadsheet and merges into RoomFacility[].
 */
export function parseRoomsFromSpreadsheetRows(
  rows: string[][],
  existingRooms: import("../App").RoomFacility[],
): {
  mergedRooms: import("../App").RoomFacility[];
  addedCount: number;
  updatedCount: number;
} {
  if (rows.length < 2) {
    throw new Error("Classroom spreadsheet must contain a header row and at least 1 row.");
  }

  const headers = rows[0].map((h) => h.toLowerCase().trim());
  const codeIdx = headers.findIndex(
    (h) => h.includes("room") || h.includes("code") || h.includes("name") || h.includes("class"),
  );
  const buildingIdx = headers.findIndex((h) => h.includes("building") || h.includes("block"));
  const capIdx = headers.findIndex(
    (h) => h.includes("size") || h.includes("capacity") || h.includes("seat"),
  );
  const typeIdx = headers.findIndex((h) => h === "type" || h.includes("room type"));
  const specIdx = headers.findIndex((h) => h === "specialized" || h === "specialised");
  const specForIdx = headers.findIndex(
    (h) => h.includes("specialized for") || h.includes("specialised for") || h.includes("purpose") || h.includes("for"),
  );
  const assignmentCategoryIdx = headers.findIndex(
    (h) => h.includes("assignment category") || h.includes("room category"),
  );
  const generalUseIdx = headers.findIndex(
    (h) => h.includes("general use") || h.includes("general-purpose use"),
  );
  const studentLeisureAccessIdx = headers.findIndex(
    (h) => h.includes("student leisure") || h.includes("student access"),
  );
  const featuresIdx = headers.findIndex((h) => h.includes("feature") || h.includes("equip"));
  const statusIdx = headers.findIndex((h) => h.includes("status"));

  if (codeIdx === -1) {
    throw new Error('Classroom spreadsheet must include a "Room Name" or "Room Code" column.');
  }

  const byCode = new Map<string, import("../App").RoomFacility>(
    existingRooms.map((r) => [r.code.trim().toLowerCase(), r]),
  );
  let addedCount = 0;
  let updatedCount = 0;

  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    const code = row[codeIdx]?.trim();
    if (!code) continue;

    const existing = byCode.get(code.toLowerCase());
    const building =
      (buildingIdx !== -1 && row[buildingIdx]?.trim()) || existing?.building || "Main Campus";
    const rawCap = capIdx !== -1 ? parseInt(row[capIdx], 10) : NaN;
    const capacity = !Number.isNaN(rawCap) && rawCap > 0 ? rawCap : existing?.capacity || 45;

    const rawType = typeIdx !== -1 ? row[typeIdx]?.trim().toLowerCase() : "";
    let type: import("../App").RoomFacility["type"] = existing?.type || "Lecture";
    if (rawType.includes("lab")) type = "Lab";
    else if (rawType.includes("auditorium")) type = "Auditorium";
    else if (rawType.includes("hall")) type = "Hall";
    else if (rawType.includes("lecture")) type = "Lecture";
    else if (!existing && code.toLowerCase().includes("lab")) type = "Lab";

    const specializedFor =
      specForIdx !== -1 && row[specForIdx]?.trim()
        ? row[specForIdx].trim()
        : existing?.specializedFor || "";

    const rawSpec = specIdx !== -1 ? row[specIdx]?.trim().toLowerCase() : "";
    const specialized =
      specIdx !== -1 && rawSpec
        ? rawSpec === "yes" || rawSpec === "true" || rawSpec === "1"
        : Boolean(specializedFor) || type === "Lab";
    const rawCategory =
      assignmentCategoryIdx !== -1 ? row[assignmentCategoryIdx]?.trim().toLowerCase() : "";
    const assignmentCategory =
      rawCategory.includes("special")
        ? "Specialized"
        : rawCategory.includes("general")
          ? "General-purpose"
          : specialized
            ? "Specialized"
            : "General-purpose";
    const rawGeneralUse =
      generalUseIdx !== -1 ? row[generalUseIdx]?.trim().toLowerCase() : "";
    const allowGeneralUse =
      generalUseIdx !== -1 && rawGeneralUse
        ? rawGeneralUse === "yes" || rawGeneralUse === "true" || rawGeneralUse === "1"
        : existing?.allowGeneralUse ?? false;
    const rawStudentLeisureAccess =
      studentLeisureAccessIdx !== -1
        ? row[studentLeisureAccessIdx]?.trim().toLowerCase() || ""
        : "";
    const studentLeisureAccess =
      rawStudentLeisureAccess.includes("restrict")
        ? "Restricted"
        : rawStudentLeisureAccess.includes("open") || rawStudentLeisureAccess.includes("allow")
          ? "Open"
          : existing?.studentLeisureAccess;

    const features =
      (featuresIdx !== -1 && row[featuresIdx]?.trim()) ||
      existing?.features ||
      (specialized && specializedFor ? `${specializedFor} equipment` : "Projector, Whiteboard");

    const rawStatus = statusIdx !== -1 ? row[statusIdx]?.trim().toLowerCase() : "";
    let status: import("../App").RoomFacility["status"] = existing?.status || "Available";
    if (rawStatus.includes("maint")) status = "Maintenance";
    else if (rawStatus.includes("use") || rawStatus.includes("session")) status = "In use";
    else if (rawStatus.includes("avail")) status = "Available";

    if (existing) updatedCount++;
    else addedCount++;

    byCode.set(code.toLowerCase(), {
      code,
      building,
      capacity,
      type,
      specialized,
      specializedFor,
      assignmentCategory,
      allowGeneralUse,
      studentLeisureAccess,
      features,
      status,
    });
  }

  return {
    mergedRooms: Array.from(byCode.values()),
    addedCount,
    updatedCount,
  };
}
