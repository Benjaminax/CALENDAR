import React, { useState, useMemo, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import RoomFacilityManager from "./RoomFacilityManager";
import ActionConfirmModal from "./ActionConfirmModal";
import type {
  CourseData,
  ElectiveTrack,
  FacultyMember,
  RoomFacility,
  TimetableEvent,
  TimetableEventsSetter,
  AcademicLevel,
} from "../App";
import {
  readSpreadsheetFile,
  downloadCSV,
  inferCourseLevel,
  parseCoursesFromSpreadsheetRows,
  parseLecturersFromSpreadsheetRows,
  formatUnavailabilityString,
} from "../lib/csvSpreadsheetUtils";
import type { AcademicProgrammeRecord } from "../lib/academicProgrammes";
import { getCourseLevels, getCourseMajorCodes } from "../lib/courseProgrammes";
import { deriveSessionDistribution } from "../lib/sessionDistribution";
import { calculateCourseEnrollmentPlan } from "../lib/courseEnrollment";
import type { StudentPopulationRecord } from "../lib/academicPopulations";
import {
  getAssignedLecturers,
  getCourseLecturerForGroup,
  isLecturerAssignedToCourse,
} from "../lib/lecturerAssignments";

interface CourseSpreadsheetManagerProps {
  courses: CourseData[];
  setCourses: React.Dispatch<React.SetStateAction<CourseData[]>>;
  academicProgrammes: AcademicProgrammeRecord[];
  electiveTracks: ElectiveTrack[];
  studentPopulationRecords: StudentPopulationRecord[];
  academicYear: string;
  currentSemester: "Semester 1" | "Semester 2";
  rooms?: RoomFacility[];
  setRooms?: React.Dispatch<React.SetStateAction<RoomFacility[]>>;
  events: TimetableEvent[];
  setEvents: TimetableEventsSetter;
  departmentOptions: string[];
  facultyMembers: FacultyMember[];
  setFacultyMembers?: React.Dispatch<React.SetStateAction<FacultyMember[]>>;
  defaultOpenLecturers?: boolean;
  onClearOpenLecturers?: () => void;
  onNotify: (message: string, type: "success" | "error" | "info") => void;
  onOpenAutoScheduler?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
}

const ACADEMIC_FACULTY_OPTIONS = [
  "Faculty of Business Administration & Communication Arts",
  "Faculty of Engineering",
  "Faculty of Computational Science & Informatics",
  "University-Wide / General Education",
];
const ACADEMIC_LEVEL_OPTIONS: AcademicLevel[] = ["100", "200", "300", "400", "500", "600"];

function getProgrammeSpreadsheetToken(code: string, academicProgrammes: AcademicProgrammeRecord[]) {
  const programme = academicProgrammes.find((item) => item.code === code);
  if (!programme) return "";
  return `${programme.degreeType}-${code}`;
}

export function getProgrammeListValue(
  codes: string[],
  academicProgrammes: AcademicProgrammeRecord[],
) {
  return codes
    .map((code) => getProgrammeSpreadsheetToken(code, academicProgrammes))
    .filter(Boolean)
    .join(", ");
}

function getLecturerNames(value: string | undefined) {
  return (value ?? "")
    .split(/[;,]/)
    .map((name) => name.trim())
    .filter((name) => name && name.toLowerCase() !== "unassigned");
}

function getGroupLecturerAssignments(
  faculty: string | undefined,
  groupLecturers: CourseData["groupLecturers"],
) {
  const hasGroupAssignments = Object.values(groupLecturers ?? {}).some((names) =>
    names?.some(Boolean),
  );
  if (hasGroupAssignments) return groupLecturers ?? {};

  const sharedLecturer = getLecturerNames(faculty).slice(0, 1);
  return { "Group A": sharedLecturer, "Group B": sharedLecturer };
}

function getCourseLecturerSummary(course: CourseData) {
  const hasGroupAssignments = Object.values(course.groupLecturers ?? {}).some((names) =>
    names?.some(Boolean),
  );
  if (hasGroupAssignments) {
    return (["Group A", "Group B"] as const)
      .map(
        (group) =>
          `${group.replace("Group ", "")}: ${course.groupLecturers?.[group]?.join(", ") || "Unassigned"}`,
      )
      .join(" · ");
  }

  const lecturers = getAssignedLecturers(course).filter(
    (name) => name.trim().toLowerCase() !== "unassigned",
  );
  return lecturers.length > 0 ? lecturers.join("; ") : "Unassigned";
}

function getSelectedCourseMajors(
  course: Pick<CourseData, "programmes" | "universal" | "level" | "levels">,
  academicProgrammes: AcademicProgrammeRecord[],
) {
  const courseLevels = getCourseLevels(course);
  const availableMajors = academicProgrammes.filter(
    (programme) =>
      courseLevels.length === 0 ||
      courseLevels.some((level) => programme.levels.includes(level as AcademicLevel)),
  );
  const parsed = getCourseMajorCodes(course.programmes, course.universal);
  if (parsed.includes("ALL") || (!course.universal && !course.programmes?.trim())) {
    return availableMajors.map((programme) => programme.code);
  }
  return parsed.filter((code) => availableMajors.some((programme) => programme.code === code));
}

export function CourseLevelSelector({
  selectedLevels,
  onChange,
}: {
  selectedLevels: string[];
  onChange: (levels: AcademicLevel[]) => void;
}) {
  return (
    <div className="course-level-selector">
      <select
        value=""
        onChange={(event) => {
          const level = event.target.value as AcademicLevel;
          if (level && !selectedLevels.some((selected) => selected === level))
            onChange([...selectedLevels, level] as AcademicLevel[]);
        }}
        aria-label="Add a course level"
      >
        <option value="">Add a level</option>
        {ACADEMIC_LEVEL_OPTIONS.filter((level) => !selectedLevels.includes(level)).map((level) => (
          <option key={level} value={level}>
            Level {level}
          </option>
        ))}
      </select>
      {selectedLevels.length > 0 && (
        <div className="course-selection-chips">
          {selectedLevels.map((level) => (
            <span key={level} className="course-selection-chip">
              Level {level}
              <button
                type="button"
                aria-label={`Remove Level ${level}`}
                onClick={() =>
                  onChange(
                    selectedLevels.filter((selected) => selected !== level) as AcademicLevel[],
                  )
                }
                disabled={selectedLevels.length === 1}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function CourseMajorSelector({
  universal,
  selectedMajors,
  selectedLevels,
  academicProgrammes,
  onUniversalChange,
  onMajorsChange,
}: {
  universal: boolean;
  selectedMajors: string[];
  selectedLevels: string[];
  academicProgrammes: AcademicProgrammeRecord[];
  onUniversalChange: (universal: boolean) => void;
  onMajorsChange: (majors: string[]) => void;
}) {
  const availableProgrammes = academicProgrammes.filter((programme) =>
    selectedLevels.some((level) => programme.levels.includes(level as AcademicLevel)),
  );

  return (
    <div className="course-audience-picker">
      <label className="course-audience-universal">
        <input
          type="checkbox"
          checked={universal}
          onChange={(event) => onUniversalChange(event.target.checked)}
        />
        All majors in selected levels
      </label>
      {!universal && (
        <select
          value=""
          onChange={(event) => {
            const code = event.target.value;
            if (code && !selectedMajors.includes(code)) onMajorsChange([...selectedMajors, code]);
          }}
          aria-label="Add a major"
        >
          <option value="">Add a major</option>
          {availableProgrammes
            .filter((programme) => !selectedMajors.includes(programme.code))
            .map((programme) => (
              <option key={programme.code} value={programme.code}>
                {programme.name} ({programme.code})
              </option>
            ))}
        </select>
      )}
      {!universal && selectedMajors.length > 0 && (
        <div className="course-selection-chips">
          {selectedMajors.map((code) => {
            const programme = availableProgrammes.find((item) => item.code === code);
            return (
              <span key={code} className="course-selection-chip">
                {programme?.name ?? code} ({code})
                <button
                  type="button"
                  aria-label={`Remove ${code}`}
                  onClick={() =>
                    onMajorsChange(selectedMajors.filter((selected) => selected !== code))
                  }
                  disabled={selectedMajors.length === 1}
                >
                  ×
                </button>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function FacultySearchPicker({
  selectedNames,
  facultyMembers,
  onChange,
  maxSelections = Number.POSITIVE_INFINITY,
}: {
  selectedNames: string[];
  facultyMembers: FacultyMember[];
  onChange: (nextNames: string[]) => void;
  maxSelections?: number;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const selected = new Set(selectedNames.map((name) => name.trim().toLowerCase()));
  const matches = facultyMembers.filter((member) => {
    const name = member.name.trim();
    return (
      name &&
      !selected.has(name.toLowerCase()) &&
      name.toLowerCase().includes(query.trim().toLowerCase())
    );
  });

  const addFaculty = (name: string) => {
    if (
      selectedNames.length < maxSelections &&
      !selected.has(name.trim().toLowerCase())
    ) {
      onChange([...selectedNames, name]);
    }
    setQuery("");
  };

  return (
    <div className="faculty-search-picker">
      {selectedNames.length > 0 && (
        <div className="faculty-search-picker__selected">
          {selectedNames.map((name) => (
            <span className="course-pill" key={name}>
              {name}
              <button
                type="button"
                aria-label={`Remove lecturer ${name}`}
                onClick={() =>
                  onChange(selectedNames.filter((selectedName) => selectedName !== name))
                }
              >
                &times;
              </button>
            </span>
          ))}
        </div>
      )}
      <input
        type="text"
        aria-label="Search lecturers"
        placeholder={
          selectedNames.length >= maxSelections
            ? "Lecturer already selected"
            : "Search lecturer to add..."
        }
        value={query}
        disabled={selectedNames.length >= maxSelections}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 160)}
        onChange={(event) => setQuery(event.target.value)}
      />
      {open && matches.length > 0 && (
        <div className="faculty-search-picker__options">
          {matches.slice(0, 8).map((member) => (
            <button type="button" key={member.id} onClick={() => addFaculty(member.name)}>
              <span>{member.name}</span>
              <small>{member.department}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function getCourseRowKey(course: CourseData, index: number) {
  return JSON.stringify([
    course.code,
    getCourseLevels(course),
    course.semester,
    course.cohort,
    course.programmes,
    course.title,
    index,
  ]);
}

function CourseNameSearchPicker({
  selectedNames,
  allCourses,
  onChange,
}: {
  selectedNames: string[];
  allCourses: CourseData[];
  onChange: (nextNames: string[]) => void;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const selectedSet = new Set(selectedNames.map((s) => s.toLowerCase()));
    return allCourses
      .filter((c) => {
        if (selectedSet.has(c.title.toLowerCase())) return false;
        if (!q) return true;
        return c.title.toLowerCase().includes(q) || c.code.toLowerCase().includes(q);
      })
      .slice(0, 8);
  }, [allCourses, query, selectedNames]);

  const addCourseName = (name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    if (!selectedNames.some((s) => s.toLowerCase() === trimmed.toLowerCase())) {
      onChange([...selectedNames, trimmed]);
    }
    setQuery("");
  };

  return (
    <div style={{ position: "relative", display: "grid", gap: "6px" }}>
      {selectedNames.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "5px" }}>
          {selectedNames.map((name) => (
            <span
              key={name}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: "5px",
                padding: "3px 8px",
                borderRadius: "999px",
                background: "#f4f4f5",
                border: "1px solid #d4d4d8",
                fontSize: "11.5px",
                fontWeight: 600,
                color: "#111",
              }}
            >
              {name}
              <button
                type="button"
                onClick={() => onChange(selectedNames.filter((item) => item !== name))}
                aria-label={`Remove ${name}`}
                style={{
                  border: "none",
                  background: "transparent",
                  cursor: "pointer",
                  padding: 0,
                  lineHeight: 1,
                  fontSize: "13px",
                  color: "#52525b",
                }}
              >
                &times;
              </button>
            </span>
          ))}
        </div>
      )}
      <input
        type="text"
        placeholder="Type course name to search & add..."
        value={query}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 160)}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && query.trim()) {
            e.preventDefault();
            if (matches.length > 0) {
              addCourseName(matches[0].title);
            } else {
              addCourseName(query);
            }
          }
        }}
      />
      {open && matches.length > 0 && (
        <div
          style={{
            position: "absolute",
            top: "100%",
            left: 0,
            right: 0,
            zIndex: 50,
            marginTop: "4px",
            background: "#fff",
            border: "1px solid #d4d4d8",
            borderRadius: "8px",
            boxShadow: "0 10px 24px rgba(0,0,0,0.12)",
            maxHeight: "200px",
            overflowY: "auto",
          }}
        >
          {matches.map((c, index) => (
            <button
              key={getCourseRowKey(c, index)}
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
              }}
              onClick={() => addCourseName(c.title)}
              style={{
                width: "100%",
                textAlign: "left",
                padding: "8px 10px",
                border: "none",
                borderBottom: "1px solid #f4f4f5",
                background: "#fff",
                cursor: "pointer",
                fontSize: "12.5px",
                display: "flex",
                justifyContent: "space-between",
                gap: "8px",
              }}
            >
              <strong style={{ color: "#111" }}>{c.title}</strong>
              <span style={{ color: "#71717a", fontSize: "11px", flexShrink: 0 }}>{c.code}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function SearchableDepartmentFilter({
  value,
  departments,
  onChange,
}: {
  value: string;
  departments: string[];
  onChange: (next: string) => void;
}) {
  const [query, setQuery] = useState(value === "All" ? "" : value);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setQuery(value === "All" ? "" : value);
  }, [value]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return departments.slice(0, 12);
    return departments.filter((d) => d.toLowerCase().includes(q)).slice(0, 12);
  }, [departments, query]);

  return (
    <div style={{ position: "relative", minWidth: "200px", flex: "1 1 200px", maxWidth: "280px" }}>
      <input
        type="search"
        className="spreadsheet-filter-input"
        placeholder="Filter department (type to search)..."
        value={query}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 160)}
        onChange={(e) => {
          const val = e.target.value;
          setQuery(val);
          setOpen(true);
          if (!val.trim()) onChange("All");
        }}
        aria-label="Search department filter"
      />
      {open && matches.length > 0 && (
        <div className="filter-autocomplete-menu">
          <button
            type="button"
            className="filter-autocomplete-item"
            onMouseDown={(e) => {
              e.preventDefault();
              setQuery("");
              onChange("All");
              setOpen(false);
            }}
          >
            <strong>All Departments</strong>
          </button>
          {matches.map((dept) => (
            <button
              key={dept}
              type="button"
              className={`filter-autocomplete-item ${value === dept ? "is-selected" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                setQuery(dept);
                onChange(dept);
                setOpen(false);
              }}
            >
              {dept}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function CourseSpreadsheetManager({
  courses,
  setCourses,
  academicProgrammes,
  electiveTracks,
  studentPopulationRecords,
  academicYear,
  currentSemester,
  rooms = [],
  setRooms,
  events,
  setEvents,
  departmentOptions,
  facultyMembers,
  setFacultyMembers,
  defaultOpenLecturers,
  onClearOpenLecturers,
  onNotify,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
}: CourseSpreadsheetManagerProps) {
  const [activeSubTab, setActiveSubTab] = useState<"courses" | "lecturers" | "classrooms">(
    defaultOpenLecturers ? "lecturers" : "courses",
  );
  const [search, setSearch] = useState("");
  const [lecturerSearch, setLecturerSearch] = useState("");
  const [selectedLevelFilter, setSelectedLevelFilter] = useState<string>("All");
  const [selectedCoreFilter, setSelectedCoreFilter] = useState<"All" | "Core" | "Elective">("All");
  const [selectedSemesterFilter, setSelectedSemesterFilter] = useState<"All" | "1" | "2">("All");
  const [selectedUniversalFilter, setSelectedUniversalFilter] = useState<
    "All" | "Universal" | "Major"
  >("All");
  const [selectedCourseDeptFilter, setSelectedCourseDeptFilter] = useState<string>("All");
  const [selectedLecturerDeptFilter, setSelectedLecturerDeptFilter] = useState<string>("All");
  const [selectedLecturerAvailFilter, setSelectedLecturerAvailFilter] = useState<
    "All" | "Unavailable" | "Available"
  >("All");
  const [editingRowKey, setEditingRowKey] = useState<string | null>(null);
  const [editingLecturerId, setEditingLecturerId] = useState<string | null>(null);
  const [deleteConfirmation, setDeleteConfirmation] = useState<CourseData | null>(null);
  const [lecturerDeleteConfirmation, setLecturerDeleteConfirmation] =
    useState<FacultyMember | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [pendingImport, setPendingImport] = useState<
    | {
        kind: "courses";
        fileName: string;
        rows: string[][];
        result: ReturnType<typeof parseCoursesFromSpreadsheetRows>;
      }
    | {
        kind: "lecturers";
        fileName: string;
        rows: string[][];
        result: ReturnType<typeof parseLecturersFromSpreadsheetRows>;
      }
    | null
  >(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lecturerFileInputRef = useRef<HTMLInputElement>(null);

  // New course draft for quick-add row (all 16 spreadsheet columns)
  const [newRowDraft, setNewRowDraft] = useState<Partial<CourseData>>({
    code: "",
    title: "",
    semester: 1,
    isCore: true,
    electiveTrack: "",
    level: "100",
    levels: ["100"],
    cohort: "",
    academicFaculty: ACADEMIC_FACULTY_OPTIONS[2],
    department: departmentOptions[0] || "Informatics",
    universal: false,
    programmes: "BSC-CS",
    sections: 1,
    lectureHours: 3,
    labHours: 0,
    sessionSplit: "3",
    totalScheduledPeriods: 3,
    credits: 0,
    faculty: facultyMembers[0]?.name || "Unassigned",
    groupLecturers: {},
    enrollment: 0,
    scheduled: true,
    notes: "",
  });
  const [isAddingRow, setIsAddingRow] = useState(false);
  const newCourseEnrollmentPlan = calculateCourseEnrollmentPlan(
    {
      ...newRowDraft,
      code: newRowDraft.code || "DRAFT",
      title: newRowDraft.title || "Draft course",
      department: newRowDraft.department || "Unassigned",
      credits: 0,
      lectureHours: newRowDraft.lectureHours ?? 3,
      labHours: 0,
      enrollment: 0,
      faculty: newRowDraft.faculty || "Unassigned",
      requiresSplit: false,
      examPaperStatus: "Draft",
    } as CourseData,
    academicProgrammes,
    electiveTracks,
    studentPopulationRecords,
    rooms,
    academicYear,
    currentSemester === "Semester 1" ? 1 : 2,
  );

  // Lecturer management state (Add / Edit / Delete stored in facultyMembers)
  const [isAddingLecturer, setIsAddingLecturer] = useState(false);
  const [isManagingLecturers, setIsManagingLecturers] = useState(Boolean(defaultOpenLecturers));

  useEffect(() => {
    if (defaultOpenLecturers) {
      setActiveSubTab("lecturers");
      onClearOpenLecturers?.();
    }
  }, [defaultOpenLecturers, onClearOpenLecturers]);

  const getLecturerCourseNames = (m: FacultyMember): string[] => {
    return courses
      .filter((course) => isLecturerAssignedToCourse(course, m.name))
      .map((course) => course.title);
  };

  const courseDepartments = useMemo(() => {
    const set = new Set<string>();
    courses.forEach((c) => {
      (c.department || "")
        .split(";")
        .map((d) => d.trim())
        .filter(Boolean)
        .forEach((d) => set.add(d));
    });
    return Array.from(set).sort();
  }, [courses]);

  const lecturerDepartments = useMemo(() => {
    const set = new Set<string>();
    facultyMembers.forEach((m) => {
      (m.department || "")
        .split(";")
        .map((d) => d.trim())
        .filter(Boolean)
        .forEach((d) => set.add(d));
    });
    return Array.from(set).sort();
  }, [facultyMembers]);

  const filteredLecturers = useMemo(() => {
    const q = lecturerSearch.trim().toLowerCase();
    return facultyMembers.filter((m) => {
      const matchesSearch =
        !q ||
        m.name.toLowerCase().includes(q) ||
        m.department.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        getLecturerCourseNames(m).some((c) => c.toLowerCase().includes(q));
      const matchesDept =
        selectedLecturerDeptFilter === "All" ||
        m.department.toLowerCase().includes(selectedLecturerDeptFilter.toLowerCase());
      const hasUnavail = m.unavailability && m.unavailability.length > 0;
      const matchesAvail =
        selectedLecturerAvailFilter === "All" ||
        (selectedLecturerAvailFilter === "Unavailable" && hasUnavail) ||
        (selectedLecturerAvailFilter === "Available" && !hasUnavail);
      return matchesSearch && matchesDept && matchesAvail;
    });
  }, [
    facultyMembers,
    lecturerSearch,
    courses,
    selectedLecturerDeptFilter,
    selectedLecturerAvailFilter,
  ]);
  const [newLecturerDraft, setNewLecturerDraft] = useState({
    name: "",
    department: departmentOptions[0] || "Informatics",
    email: "",
    coursesHandled: "",
  });

  // Filtered courses
  const filteredCourses = useMemo(() => {
    return courses.filter((c) => {
      const q = search.trim().toLowerCase();
      const matchesSearch =
        !q ||
        c.title.toLowerCase().includes(q) ||
        c.code.toLowerCase().includes(q) ||
        c.faculty.toLowerCase().includes(q) ||
        c.department.toLowerCase().includes(q) ||
        (c.programmes || "").toLowerCase().includes(q);

      const courseLevels = getCourseLevels(c);
      const matchesLevel =
        selectedLevelFilter === "All" || courseLevels.includes(selectedLevelFilter);

      const isCore = c.isCore !== false;
      const matchesCore =
        selectedCoreFilter === "All" ||
        (selectedCoreFilter === "Core" && isCore) ||
        (selectedCoreFilter === "Elective" && !isCore);

      const semStr = String(c.semester || 1);
      const matchesSem = selectedSemesterFilter === "All" || semStr === selectedSemesterFilter;

      const isAllMajorCourse = Boolean(c.universal) || !c.programmes?.trim();
      const matchesUniversal =
        selectedUniversalFilter === "All" ||
        (selectedUniversalFilter === "Universal" && isAllMajorCourse) ||
        (selectedUniversalFilter === "Major" && !isAllMajorCourse);

      const matchesDept =
        selectedCourseDeptFilter === "All" ||
        c.department.toLowerCase().includes(selectedCourseDeptFilter.toLowerCase());

      return (
        matchesSearch &&
        matchesLevel &&
        matchesCore &&
        matchesSem &&
        matchesUniversal &&
        matchesDept
      );
    });
  }, [
    courses,
    search,
    selectedLevelFilter,
    selectedCoreFilter,
    selectedSemesterFilter,
    selectedUniversalFilter,
    selectedCourseDeptFilter,
  ]);

  // Handle cell edit
  const handleCellChange = (
    code: string,
    field: keyof CourseData,
    value: string | number | boolean | string[] | CourseData["groupLecturers"],
  ) => {
    const isLecturerAssignment = field === "faculty" || field === "groupLecturers";

    if (isLecturerAssignment || field === "title") {
      const course = courses.find((item) => item.code === code);
      if (!course) return;

      const nextCourse: CourseData =
        field === "title"
          ? course
          : {
              ...course,
              ...(field === "faculty"
                ? { faculty: String(value), groupLecturers: {} }
                : {
                    faculty: "Unassigned",
                    groupLecturers: value as CourseData["groupLecturers"],
                  }),
            };
      const courseCode = course.code.toUpperCase().replace(/[^A-Z0-9]/g, "");

      const assignmentUpdated = setEvents((previousEvents) =>
        previousEvents.map((event) => {
          const eventCode = event.code.toUpperCase().replace(/[^A-Z0-9]/g, "");
          if (eventCode !== courseCode) return event;

          if (field === "title") {
            const oldTitle = course.title.replace(/\s*\(Elective\)$/i, "");
            const titleIndex = event.title.toLowerCase().indexOf(oldTitle.toLowerCase());
            return {
              ...event,
              title:
                titleIndex < 0
                  ? event.title
                  : `${event.title.slice(0, titleIndex)}${String(value).replace(/\s*\(Elective\)$/i, "")}${event.title.slice(titleIndex + oldTitle.length)}`,
            };
          }

          const group = event.group && event.group !== "All" ? event.group : undefined;
          return {
            ...event,
            person: getCourseLecturerForGroup(nextCourse, group),
          };
        }),
      );

      if (!assignmentUpdated) {
        onNotify(
          "Lecturer assignment blocked because it overlaps another scheduled class.",
          "error",
        );
        return;
      }
    }

    setCourses((prev) =>
      prev.map((course) => {
        if (course.code === code) {
          const updated = { ...course, [field]: value };
          if (field === "faculty") updated.groupLecturers = {};
          if (field === "groupLecturers") updated.faculty = "Unassigned";
          // If enrollment changed, auto-check requiresSplit
          if (field === "enrollment") {
            const num = Number(value);
            updated.enrollment = num;
            updated.requiresSplit = num >= 60;
            updated.groupAllocation = num >= 60 ? "Group A + Group B" : undefined;
          }
          if (field === "lectureHours" || field === "labHours") {
            const total = Number(updated.lectureHours) + Number(updated.labHours);
            const distribution = deriveSessionDistribution(total);
            updated.weeklySessionHours = distribution;
            updated.sessionSplit = distribution.join("+");
            updated.sections = 1;
            updated.totalScheduledPeriods = total;
          }
          if (field === "sections") {
            const sec = Math.max(0, Number(value));
            const perSec = Number(updated.lectureHours) + Number(updated.labHours);
            updated.sections = sec;
            updated.totalScheduledPeriods = perSec * sec;
            updated.requiresSplit = sec > 1 || updated.enrollment >= 60;
          }
          return updated;
        }
        return course;
      }),
    );
  };

  const applyLecturerCourseSelection = (lecturerName: string, selectedNames: string[]) => {
    const selectedCourseCodes = new Set(
      selectedNames
        .map(
          (entry) =>
            courses.find(
              (course) =>
                course.code.toLowerCase() === entry.trim().toLowerCase() ||
                course.title.toLowerCase() === entry.trim().toLowerCase(),
            )?.code,
        )
        .filter((code): code is string => Boolean(code))
        .map((code) => code.toUpperCase().replace(/[^A-Z0-9]/g, "")),
    );
    let changed = false;
    const nextCourses = courses.map((course) => {
      const courseCode = course.code.toUpperCase().replace(/[^A-Z0-9]/g, "");
      const selected = selectedCourseCodes.has(courseCode);
      const currentlyAssigned = isLecturerAssignedToCourse(course, lecturerName);
      if (selected === currentlyAssigned) return course;

      changed = true;
      const semester = course.semester ?? (currentSemester === "Semester 1" ? 1 : 2);
      const plan = calculateCourseEnrollmentPlan(
        course,
        academicProgrammes,
        electiveTracks,
        studentPopulationRecords,
        rooms ?? [],
        academicYear,
        semester,
      );

      if (selected) {
        return plan.requiresSplit
          ? {
              ...course,
              faculty: "Unassigned",
              groupLecturers: {
                "Group A": [lecturerName],
                "Group B": [lecturerName],
              },
            }
          : { ...course, faculty: lecturerName, groupLecturers: {} };
      }

      const remainingGroupLecturers = Object.fromEntries(
        Object.entries(course.groupLecturers ?? {}).map(([group, names]) => [
          group,
          (names ?? []).filter(
            (name) => name.trim().toLowerCase() !== lecturerName.trim().toLowerCase(),
          ),
        ]),
      ) as CourseData["groupLecturers"];
      const hasGroupAssignments = Object.values(remainingGroupLecturers ?? {}).some((names) =>
        names?.some(Boolean),
      );
      return {
        ...course,
        faculty: "Unassigned",
        groupLecturers: hasGroupAssignments ? remainingGroupLecturers : {},
      };
    });

    if (!changed) return true;

    const courseByCode = new Map(
      nextCourses.map((course) => [course.code.toUpperCase().replace(/[^A-Z0-9]/g, ""), course]),
    );
    const eventsUpdated = setEvents((previousEvents) =>
      previousEvents.map((event) => {
        const eventCourseCode = event.code.toUpperCase().replace(/[^A-Z0-9]/g, "");
        const course = courseByCode.get(eventCourseCode);
        if (!course) return event;
        const group = event.group && event.group !== "All" ? event.group : undefined;
        return { ...event, person: getCourseLecturerForGroup(course, group) };
      }),
    );
    if (!eventsUpdated) {
      onNotify("Lecturer assignment blocked because it overlaps another scheduled class.", "error");
      return false;
    }

    setCourses(nextCourses);
    return true;
  };

  const handleCourseLevelsChange = (code: string, levels: AcademicLevel[]) => {
    setCourses((prev) =>
      prev.map((course) => {
        if (course.code !== code) return course;
        const selectedMajors = getSelectedCourseMajors(
          { ...course, levels, level: levels[0] },
          academicProgrammes,
        );
        return {
          ...course,
          levels,
          level: levels[0],
          programmes: course.universal
            ? course.programmes
            : getProgrammeListValue(selectedMajors, academicProgrammes),
        };
      }),
    );
  };

  const handleCourseAudienceChange = (code: string, universal: boolean, programmes: string) => {
    setCourses((prev) =>
      prev.map((course) => (course.code === code ? { ...course, universal, programmes } : course)),
    );
  };

  // Delete course with timetable session cleanup
  const handleConfirmDelete = (course: CourseData) => {
    // Check if course has active events
    const matchingEvents = events.filter(
      (ev) =>
        ev.code.toLowerCase().replace(/\s+/g, "") === course.code.toLowerCase().replace(/\s+/g, ""),
    );

    // Remove from courses
    setCourses((prev) => prev.filter((c) => c.code !== course.code));

    // Remove any scheduled timetable events for this course
    if (matchingEvents.length > 0) {
      setEvents((prev) =>
        prev.filter(
          (ev) =>
            ev.code.toLowerCase().replace(/\s+/g, "") !==
            course.code.toLowerCase().replace(/\s+/g, ""),
        ),
      );
      onNotify(
        `Course ${course.code} removed from catalog and ${matchingEvents.length} scheduled session(s) cleared from timetable.`,
        "info",
      );
    } else {
      onNotify(`Course ${course.code} (${course.title}) removed successfully.`, "success");
    }

    setDeleteConfirmation(null);
  };

  // Add new course from row (validating all key columns)
  const handleSaveNewRow = () => {
    if (!newRowDraft.code?.trim() || !newRowDraft.title?.trim()) {
      onNotify("Course Code and Course Name are required.", "error");
      return;
    }

    const code = newRowDraft.code.trim().toUpperCase();
    if (courses.some((c) => c.code.toUpperCase() === code)) {
      onNotify(`Course code "${code}" already exists in the catalog.`, "error");
      return;
    }
    if (newRowDraft.isCore === false && !newRowDraft.electiveTrack?.trim()) {
      onNotify("Select an elective track for this course.", "error");
      return;
    }

    const lectureHours = Number(newRowDraft.lectureHours ?? 3);
    const labHours = Number(newRowDraft.labHours ?? 0);
    const totalHours = lectureHours + labHours;
    const sections = 1;
    const levels = getCourseLevels({
      level: newRowDraft.level,
      levels: newRowDraft.levels,
    }).filter((level): level is AcademicLevel =>
      ACADEMIC_LEVEL_OPTIONS.includes(level as AcademicLevel),
    );
    const sessionSplit = deriveSessionDistribution(totalHours).join("+");
    const totalScheduledPeriods = totalHours;

    const newCourse: CourseData = {
      code,
      title: newRowDraft.title.trim(),
      semester: newRowDraft.semester === 2 ? 2 : 1,
      isCore: newRowDraft.isCore ?? true,
      ...(newRowDraft.isCore === false
        ? {
            electiveTrack: newRowDraft.electiveTrack?.trim(),
            electiveMajor: electiveTracks.find(
              (track) => track.name === newRowDraft.electiveTrack?.trim(),
            )?.major,
            electiveSemester: newRowDraft.semester === 2 ? 2 : 1,
          }
        : {}),
      level: levels[0] || inferCourseLevel(code),
      levels: levels.length > 0 ? levels : [inferCourseLevel(code)],
      cohort: newRowDraft.cohort?.trim() || "",
      academicFaculty: newRowDraft.academicFaculty || ACADEMIC_FACULTY_OPTIONS[2],
      department: newRowDraft.department || departmentOptions[0] || "Informatics",
      universal: Boolean(newRowDraft.universal),
      programmes: newRowDraft.programmes?.trim() || "",
      sections,
      sessionSplit,
      totalScheduledPeriods,
      scheduled: newRowDraft.scheduled ?? totalHours > 0,
      notes: newRowDraft.notes?.trim() || "",
      credits: 0,
      lectureHours,
      labHours,
      weeklySessionHours: deriveSessionDistribution(totalHours),
      enrollment: 0,
      faculty:
        Object.values(newRowDraft.groupLecturers ?? {}).some((names) => names?.some(Boolean))
          ? "Unassigned"
          : newRowDraft.faculty?.trim() || "Unassigned",
      groupLecturers: newRowDraft.groupLecturers,
      requiresSplit: false,
      groupAllocation: undefined,
      examPaperStatus: "Draft",
    };

    setCourses((prev) => [newCourse, ...prev]);
    setIsAddingRow(false);
    setNewRowDraft({
      code: "",
      title: "",
      semester: 1,
      isCore: true,
      electiveTrack: "",
      level: "100",
      levels: ["100"],
      cohort: "",
      academicFaculty: ACADEMIC_FACULTY_OPTIONS[2],
      department: departmentOptions[0] || "Informatics",
      universal: false,
      programmes: "BSC-CS",
      sections: 1,
      lectureHours: 3,
      labHours: 0,
      sessionSplit: "3",
      totalScheduledPeriods: 3,
      credits: 0,
      faculty: facultyMembers[0]?.name || "Unassigned",
      groupLecturers: {},
      enrollment: 0,
      scheduled: true,
      notes: "",
    });
    onNotify(`Course ${code} added and saved to storage.`, "success");
  };

  // Add / Edit / Delete Lecturers in facultyMembers storage
  const handleSaveNewLecturer = () => {
    const name = newLecturerDraft.name.trim();
    if (!name) {
      onNotify("Lecturer name is required.", "error");
      return;
    }
    if (facultyMembers.some((f) => f.name.trim().toLowerCase() === name.toLowerCase())) {
      onNotify(`Lecturer "${name}" already exists.`, "error");
      return;
    }
    if (!setFacultyMembers) {
      onNotify("Lecturer storage handler is not connected.", "error");
      return;
    }
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ".")
      .replace(/^\.+|\.+$/g, "");
    const coursesHandled = newLecturerDraft.coursesHandled
      .split(/[;,]/)
      .map((course) => course.trim())
      .filter(Boolean);
    if (!applyLecturerCourseSelection(name, coursesHandled)) return;

    const newMember: FacultyMember = {
      id: `fac-${Date.now()}`,
      name,
      department: newLecturerDraft.department || departmentOptions[0] || "Informatics",
      email: newLecturerDraft.email.trim() || `${slug}@acity.edu.gh`,
      confirmed: false,
      confirmedAt: null,
      loadHours: 0,
      coursesHandled,
      unavailability: [],
    };
    setFacultyMembers((prev) => [newMember, ...prev]);
    setNewLecturerDraft({
      name: "",
      department: departmentOptions[0] || "Informatics",
      email: "",
      coursesHandled: "",
    });
    setIsAddingLecturer(false);
    onNotify(`Lecturer "${name}" added to storage and available for course assignment.`, "success");
  };

  const handleUpdateLecturer = (
    id: string,
    field: "name" | "department" | "email",
    value: string,
  ) => {
    if (!setFacultyMembers) return;
    if (field === "name") {
      const lecturer = facultyMembers.find((member) => member.id === id);
      const nextName = value.trim();
      if (!lecturer || !nextName) {
        onNotify("Enter a lecturer name before saving.", "error");
        return;
      }
      if (
        facultyMembers.some(
          (member) =>
            member.id !== id && member.name.trim().toLowerCase() === nextName.toLowerCase(),
        )
      ) {
        onNotify(`Lecturer "${nextName}" already exists.`, "error");
        return;
      }

      const previousName = lecturer.name.trim().toLowerCase();
      const nextCourses = courses.map((course) => ({
        ...course,
        faculty: course.faculty
          .split(/[;,]/)
          .map((name) => (name.trim().toLowerCase() === previousName ? nextName : name.trim()))
          .join("; "),
        groupLecturers: Object.fromEntries(
          Object.entries(course.groupLecturers ?? {}).map(([group, names]) => [
            group,
            (names ?? []).map((name) =>
              name.trim().toLowerCase() === previousName ? nextName : name,
            ),
          ]),
        ) as CourseData["groupLecturers"],
      }));
      const eventsUpdated = setEvents((previousEvents) =>
        previousEvents.map((event) => ({
          ...event,
          person: event.person
            .split(/[;,]/)
            .map((name) => (name.trim().toLowerCase() === previousName ? nextName : name.trim()))
            .join("; "),
        })),
      );
      if (!eventsUpdated) {
        onNotify(
          "Lecturer name change blocked because it would create a timetable overlap.",
          "error",
        );
        return;
      }
      setCourses(nextCourses);
    }
    setFacultyMembers((prev) => prev.map((m) => (m.id === id ? { ...m, [field]: value } : m)));
  };

  const handleUpdateLecturerCourseList = (id: string, nextNames: string[]) => {
    if (!setFacultyMembers) return;
    const lecturer = facultyMembers.find((member) => member.id === id);
    if (!lecturer || !applyLecturerCourseSelection(lecturer.name, nextNames)) return;
    setFacultyMembers((prev) =>
      prev.map((m) => (m.id === id ? { ...m, coursesHandled: nextNames } : m)),
    );
  };

  const handleExportLecturersCSV = () => {
    downloadCSV(
      `lecturers_directory_${new Date().toISOString().slice(0, 10)}.csv`,
      [
        "Teacher Name",
        "Department",
        "Email",
        "Courses Handled",
        "Weekly Periods",
        "Unavailable Days",
      ],
      facultyMembers.map((m) => [
        m.name,
        m.department,
        m.email,
        getLecturerCourseNames(m).join("; "),
        m.loadHours,
        formatUnavailabilityString(m.unavailability),
      ]),
    );
  };

  const handleDownloadLecturersTemplate = () => {
    downloadCSV(
      "lecturers_template.csv",
      [
        "Teacher Name",
        "Department",
        "Email",
        "Courses Handled",
        "Weekly Periods",
        "Unavailable Days",
      ],
      [
        [
          "Sample Lecturer One",
          "Academic Department",
          "lecturer.one@example.invalid",
          "CS4134; CS1230",
          12,
          "Fri (Committee)",
        ],
        [
          "Sample Lecturer Two",
          "Academic Department",
          "lecturer.two@example.invalid",
          "CS4135; CS3120",
          14,
          "Mon P1; Wed",
        ],
      ],
    );
  };

  const handleDeleteLecturer = (member: FacultyMember) => {
    if (!setFacultyMembers) return;
    setLecturerDeleteConfirmation(member);
  };

  const confirmDeleteLecturer = (member: FacultyMember) => {
    if (!setFacultyMembers) return;
    setFacultyMembers((prev) => prev.filter((m) => m.id !== member.id));
    onNotify(`Lecturer "${member.name}" removed from storage.`, "info");
  };

  // Template download
  const handleDownloadTemplate = () => {
    downloadCSV(
      "course_master_template.csv",
      [
        "Course Code",
        "Course Name",
        "Semester",
        "Core",
        "Levels",
        "Faculty",
        "Department",
        "Universal",
        "Majors",
        "Sections",
        "Periods / Week (per Section)",
        "Session Split",
        "Credits",
        "Students",
        "Teachers",
        "Group A Lecturers",
        "Group B Lecturers",
      ],
      [
        [
          "CS1230",
          "Emerging Technologies",
          "Semester 1",
          "Core",
          "100",
          "Faculty of Computational Science & Informatics",
          "Computational Sciences",
          "No",
          "BSC-IT, BSC-CS",
          1,
          4,
          "2+2",
          3,
          45,
          "Faculty Member 045",
        ],
      ],
    );
  };

  // Export current courses (reflects all UI edits)
  const handleExportCSV = () => {
    downloadCSV(
      `courses_master_${new Date().toISOString().slice(0, 10)}.csv`,
      [
        "Course Code",
        "Course Name",
        "Semester",
        "Core",
        "Levels",
        "Faculty",
        "Department",
        "Universal",
        "Majors",
        "Sections",
        "Periods / Week (per Section)",
        "Session Split",
        "Credits",
        "Students",
        "Teachers",
        "Room Requirement",
        "Group A Lecturers",
        "Group B Lecturers",
      ],
      courses.map((c) => {
        const perSec = c.lectureHours + c.labHours;
        return [
          c.code,
          c.title,
          `Semester ${c.semester || 1}`,
          c.isCore === false ? "Elective" : "Core",
          getCourseLevels(c).join("; "),
          c.academicFaculty || "",
          c.department,
          c.universal ? "Yes" : "No",
          c.programmes || "",
          c.sections ?? (c.requiresSplit ? 2 : 1),
          perSec,
          deriveSessionDistribution(perSec).join("+"),
          c.credits,
          c.enrollment,
          c.faculty,
          c.groupLecturers?.["Group A"]?.join("; ") || "",
          c.groupLecturers?.["Group B"]?.join("; ") || "",
        ];
      }),
    );
  };

  // Upload spreadsheet (CSV or Excel: supports both courses_updated.xlsx and teachers_courses_faculty.xlsx)
  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setIsImporting(true);
    try {
      const rows = await readSpreadsheetFile(file);

      if (rows.length < 2) {
        throw new Error("Spreadsheet must contain at least a header row and 1 data row.");
      }

      const headers = rows[0].map((h) => h.toLowerCase().trim());

      // Check if user uploaded teachers_courses_faculty.xlsx/csv
      if (
        !headers.some((h) => h.includes("code")) &&
        headers.some((h) => h.includes("teacher") || h.includes("lecturer")) &&
        setFacultyMembers
      ) {
        const facResult = parseLecturersFromSpreadsheetRows(rows, facultyMembers);
        setPendingImport({ kind: "lecturers", fileName: file.name, rows, result: facResult });
        return;
      }

      const result = parseCoursesFromSpreadsheetRows(rows, courses);
      setPendingImport({ kind: "courses", fileName: file.name, rows, result });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify(`Spreadsheet import failed: ${msg}`, "error");
    } finally {
      setIsImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const confirmPendingImport = () => {
    if (!pendingImport) return;
    if (pendingImport.kind === "lecturers") {
      if (!setFacultyMembers) {
        onNotify("Lecturer storage handler is not connected.", "error");
        return;
      }
      setFacultyMembers(pendingImport.result.mergedFaculty);
      onNotify(
        `Lecturers imported: ${pendingImport.result.addedCount} added, ${pendingImport.result.updatedCount} updated.`,
        "success",
      );
    } else {
      setCourses(pendingImport.result.mergedCourses);
      if (setFacultyMembers && pendingImport.result.extractedLecturers.length > 0) {
        const lecturerRows = [
          ["Teacher Name", "Department"],
          ...pendingImport.result.extractedLecturers.map((lecturer) => [
            lecturer.name,
            lecturer.department,
          ]),
        ];
        const lecturerResult = parseLecturersFromSpreadsheetRows(lecturerRows, facultyMembers);
        setFacultyMembers(lecturerResult.mergedFaculty);
      }
      onNotify(
        `Courses imported: ${pendingImport.result.importedCount} added, ${pendingImport.result.updatedCount} updated.`,
        "success",
      );
    }
    setPendingImport(null);
  };

  return (
    <div className="course-spreadsheet-manager">
      {/* Clean 3-Tab Switcher: Courses | Lecturers | Classrooms */}
      <div
        style={{
          display: "flex",
          gap: "8px",
          flexWrap: "wrap",
          marginBottom: "16px",
          padding: "6px",
          background: "#f4f4f5",
          borderRadius: "12px",
          border: "1px solid var(--border)",
        }}
        role="tablist"
        aria-label="Curriculum and resource sections"
      >
        {[
          { id: "courses" as const, label: `Courses (${courses.length})` },
          { id: "lecturers" as const, label: `Lecturers (${facultyMembers.length})` },
          { id: "classrooms" as const, label: `Classrooms (${rooms.length})` },
        ].map((tab) => {
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => {
                setActiveSubTab(tab.id);
                setIsAddingRow(false);
                setIsAddingLecturer(false);
              }}
              style={{
                flex: "1 1 140px",
                padding: "9px 14px",
                borderRadius: "8px",
                border: active ? "1px solid #000" : "1px solid transparent",
                background: active ? "#000" : "transparent",
                color: active ? "#fff" : "#3f3f46",
                fontWeight: 700,
                fontSize: "13px",
                cursor: "pointer",
                transition: "all 0.15s ease",
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* =====================================================================
          TAB 1: COURSES
          ===================================================================== */}
      {activeSubTab === "courses" && (
        <>
          <div className="course-spreadsheet-toolbar">
            <div className="toolbar-left">
              <div className="spreadsheet-search-wrap">
                <input
                  type="search"
                  placeholder="Filter courses by name, code, lecturer, or department..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="spreadsheet-search-input"
                />
              </div>

              <div className="spreadsheet-level-filter">
                <span className="filter-label">Level:</span>
                {["All", "100", "200", "300", "400", "500", "600"].map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    className={`level-pill-btn ${selectedLevelFilter === lvl ? "is-active" : ""}`}
                    onClick={() => setSelectedLevelFilter(lvl)}
                  >
                    {lvl === "All" ? "All Levels" : `L${lvl}`}
                  </button>
                ))}
              </div>

              <div className="course-filter-controls-row">
                <select
                  value={selectedCoreFilter}
                  onChange={(e) =>
                    setSelectedCoreFilter(e.target.value as "All" | "Core" | "Elective")
                  }
                  className="spreadsheet-filter-select"
                  aria-label="Filter by Core or Elective"
                >
                  <option value="All">Core &amp; Elective</option>
                  <option value="Core">Core Only</option>
                  <option value="Elective">Elective Only</option>
                </select>

                <select
                  value={selectedSemesterFilter}
                  onChange={(e) => setSelectedSemesterFilter(e.target.value as "All" | "1" | "2")}
                  className="spreadsheet-filter-select"
                  aria-label="Filter by Semester"
                >
                  <option value="All">All Semesters</option>
                  <option value="1">Semester 1</option>
                  <option value="2">Semester 2</option>
                </select>

                <select
                  value={selectedUniversalFilter}
                  onChange={(e) =>
                    setSelectedUniversalFilter(e.target.value as "All" | "Universal" | "Major")
                  }
                  className="spreadsheet-filter-select"
                  aria-label="Filter by Universal or Major"
                >
                  <option value="All">Universal &amp; Major</option>
                  <option value="Universal">Universal Only</option>
                  <option value="Major">Major-Specific</option>
                </select>

                <SearchableDepartmentFilter
                  value={selectedCourseDeptFilter}
                  departments={courseDepartments}
                  onChange={setSelectedCourseDeptFilter}
                />

                {(selectedLevelFilter !== "All" ||
                  selectedCoreFilter !== "All" ||
                  selectedSemesterFilter !== "All" ||
                  selectedUniversalFilter !== "All" ||
                  selectedCourseDeptFilter !== "All" ||
                  search) && (
                  <button
                    type="button"
                    className="spreadsheet-btn"
                    onClick={() => {
                      setSearch("");
                      setSelectedLevelFilter("All");
                      setSelectedCoreFilter("All");
                      setSelectedSemesterFilter("All");
                      setSelectedUniversalFilter("All");
                      setSelectedCourseDeptFilter("All");
                    }}
                  >
                    Clear Filters
                  </button>
                )}
              </div>
            </div>

            <div className="toolbar-right">
              <input
                type="file"
                ref={fileInputRef}
                style={{ display: "none" }}
                accept=".csv, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel"
                onChange={handleFileUpload}
              />

              <button
                type="button"
                className="spreadsheet-btn"
                onClick={handleDownloadTemplate}
                title="Download CSV course template"
              >
                Template
              </button>

              <button
                type="button"
                className="spreadsheet-btn"
                onClick={() => fileInputRef.current?.click()}
                disabled={isImporting}
                title="Upload Courses CSV or Excel file"
              >
                {isImporting ? "Importing..." : "Upload Courses"}
              </button>

              <button
                type="button"
                className="spreadsheet-btn"
                onClick={handleExportCSV}
                title="Export all courses to CSV"
              >
                Export CSV
              </button>

              <button
                type="button"
                className="spreadsheet-btn spreadsheet-btn--primary"
                onClick={() => setIsAddingRow((prev) => !prev)}
              >
                {isAddingRow ? "Close Form" : "+ Add Course"}
              </button>
            </div>
          </div>

          {/* Inline Quick Add Course Row */}
          {isAddingRow && (
            <div className="spreadsheet-quick-add-card">
              <div className="quick-add-title">Add New Course Row to Spreadsheet Storage</div>
              <div className="quick-add-grid">
                <div>
                  <label>Course Code *</label>
                  <input
                    type="text"
                    placeholder="e.g. CS1230"
                    value={newRowDraft.code || ""}
                    onChange={(e) => setNewRowDraft((p) => ({ ...p, code: e.target.value }))}
                    maxLength={32}
                  />
                </div>
                <div>
                  <label>Course Name / Title *</label>
                  <input
                    type="text"
                    placeholder="e.g. Operating Systems"
                    value={newRowDraft.title || ""}
                    onChange={(e) => setNewRowDraft((p) => ({ ...p, title: e.target.value }))}
                    maxLength={100}
                  />
                </div>
                <div>
                  <label>Semester</label>
                  <select
                    value={newRowDraft.semester === 2 ? "2" : "1"}
                    onChange={(e) =>
                      setNewRowDraft((p) => ({ ...p, semester: e.target.value === "2" ? 2 : 1 }))
                    }
                  >
                    <option value="1">Semester 1</option>
                    <option value="2">Semester 2</option>
                  </select>
                </div>
                <div>
                  <label>Core / Type</label>
                  <select
                    value={newRowDraft.isCore === false ? "Elective" : "Core"}
                    onChange={(e) =>
                      setNewRowDraft((p) => ({ ...p, isCore: e.target.value === "Core" }))
                    }
                  >
                    <option value="Core">Core</option>
                    <option value="Elective">Elective</option>
                  </select>
                </div>
                {newRowDraft.isCore === false && (
                  <div>
                    <label>Elective Track *</label>
                    <select
                      value={newRowDraft.electiveTrack ?? ""}
                      onChange={(e) =>
                        setNewRowDraft((p) => ({ ...p, electiveTrack: e.target.value }))
                      }
                      required
                    >
                      <option value="">Select a track</option>
                      {electiveTracks
                        .filter(
                          (track) =>
                            Boolean(newRowDraft.universal) ||
                            getCourseMajorCodes(
                              newRowDraft.programmes,
                              Boolean(newRowDraft.universal),
                            ).includes(track.major),
                        )
                        .map((track) => (
                          <option key={`${track.major}-${track.name}`} value={track.name}>
                            {track.name} ({track.major})
                          </option>
                        ))}
                    </select>
                  </div>
                )}
                <div className="course-audience-field">
                  <label>Academic level</label>
                  <CourseLevelSelector
                    selectedLevels={getCourseLevels(newRowDraft)}
                    onChange={(levels) =>
                      setNewRowDraft((previous) => {
                        const selectedMajors = getSelectedCourseMajors(
                          { ...previous, levels, level: levels[0] },
                          academicProgrammes,
                        );
                        return {
                          ...previous,
                          levels,
                          level: levels[0],
                          programmes: previous.universal
                            ? previous.programmes
                            : getProgrammeListValue(selectedMajors, academicProgrammes),
                        };
                      })
                    }
                  />
                </div>
                {newCourseEnrollmentPlan.requiresSplit ? (
                  <>
                    <p className="course-enrollment-warning">
                      Choose the same lecturer for both groups to assign one lecturer to the whole
                      class, or choose one lecturer for each group.
                    </p>
                    <div className="course-audience-field">
                      <label>Group A Lecturers</label>
                      <FacultySearchPicker
                        selectedNames={
                          getGroupLecturerAssignments(
                            newRowDraft.faculty,
                            newRowDraft.groupLecturers,
                          )["Group A"] ?? []
                        }
                        facultyMembers={facultyMembers}
                        maxSelections={1}
                        onChange={(names) =>
                          setNewRowDraft((p) => ({
                            ...p,
                            groupLecturers: {
                              ...getGroupLecturerAssignments(p.faculty, p.groupLecturers),
                              "Group A": names,
                            },
                          }))
                        }
                      />
                    </div>
                    <div className="course-audience-field">
                      <label>Group B Lecturers</label>
                      <FacultySearchPicker
                        selectedNames={
                          getGroupLecturerAssignments(
                            newRowDraft.faculty,
                            newRowDraft.groupLecturers,
                          )["Group B"] ?? []
                        }
                        facultyMembers={facultyMembers}
                        maxSelections={1}
                        onChange={(names) =>
                          setNewRowDraft((p) => ({
                            ...p,
                            groupLecturers: {
                              ...getGroupLecturerAssignments(p.faculty, p.groupLecturers),
                              "Group B": names,
                            },
                          }))
                        }
                      />
                    </div>
                  </>
                ) : (
                  <div className="course-audience-field">
                    <label>Course Lecturer</label>
                    <FacultySearchPicker
                      selectedNames={getLecturerNames(newRowDraft.faculty)}
                      facultyMembers={facultyMembers}
                      maxSelections={1}
                      onChange={(names) =>
                        setNewRowDraft((p) => ({
                          ...p,
                          faculty: names.join("; ") || "Unassigned",
                        }))
                      }
                    />
                  </div>
                )}
                {!newCourseEnrollmentPlan.groupingPossible && (
                  <p className="course-enrollment-warning">
                    A valid two-group arrangement cannot be made with the available classroom
                    capacities.
                  </p>
                )}
                <div className="course-audience-field course-audience-field--wide">
                  <label>Majors taking this course</label>
                  <CourseMajorSelector
                    universal={Boolean(newRowDraft.universal)}
                    selectedMajors={getSelectedCourseMajors(newRowDraft, academicProgrammes)}
                    selectedLevels={getCourseLevels(newRowDraft)}
                    academicProgrammes={academicProgrammes}
                    onUniversalChange={(universal) =>
                      setNewRowDraft((p) => ({
                        ...p,
                        universal,
                        programmes: universal ? "" : p.programmes?.trim() || "BSC-CS",
                      }))
                    }
                    onMajorsChange={(majors) =>
                      setNewRowDraft((p) => ({
                        ...p,
                        universal: false,
                        programmes: getProgrammeListValue(majors, academicProgrammes),
                      }))
                    }
                  />
                </div>
                <div>
                  <label>Teaching Periods per Week</label>
                  <input
                    type="number"
                    min={1}
                    max={9}
                    value={
                      Number(newRowDraft.lectureHours ?? 3) + Number(newRowDraft.labHours ?? 0)
                    }
                    onChange={(e) => {
                      const periods = Number(e.target.value);
                      setNewRowDraft((p) => ({
                        ...p,
                        lectureHours: periods,
                        labHours: 0,
                        sessionSplit: deriveSessionDistribution(periods).join("+"),
                        totalScheduledPeriods: periods,
                      }));
                    }}
                  />
                </div>
                <p className="auto-gen-room-capacity-note">
                  Session lengths, enrollment, and Group A/B assignments are calculated
                  automatically from teaching periods and the selected term populations.
                </p>
                <div style={{ display: "flex", alignItems: "flex-end", gap: "8px" }}>
                  <button
                    type="button"
                    className="spreadsheet-btn spreadsheet-btn--primary"
                    onClick={handleSaveNewRow}
                    style={{ flex: 1 }}
                  >
                    Save Row
                  </button>
                  <button
                    type="button"
                    className="spreadsheet-btn"
                    onClick={() => setIsAddingRow(false)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Responsive Course List (fits full, half-window, and mobile views) */}
          <div className="course-list-stack">
            {filteredCourses.length > 0 ? (
              filteredCourses.map((c, index) => {
                const isEditing = editingRowKey === c.code;
                const levels = getCourseLevels(c);
                const perSec = c.lectureHours + c.labHours;
                const splitStr = deriveSessionDistribution(perSec).join("+");
                const enrollmentPlan = calculateCourseEnrollmentPlan(
                  c,
                  academicProgrammes,
                  electiveTracks,
                  studentPopulationRecords,
                  rooms,
                  academicYear,
                  currentSemester === "Semester 1" ? 1 : 2,
                );

                return (
                  <article
                    key={getCourseRowKey(c, index)}
                    className={`course-list-card ${isEditing ? "is-editing" : ""}`}
                  >
                    <div className="course-list-card__top">
                      <div className="course-list-card__title-block">
                        <div className="course-list-card__badges">
                          <strong className="course-list-card__code">{c.code}</strong>
                          <span className="level-badge">
                            {levels.map((level) => `L${level}`).join(" + ")}
                          </span>
                          <span className="course-pill">Sem {c.semester || 1}</span>
                          <span className="course-pill">
                            {c.isCore === false ? "Elective" : "Core"}
                          </span>
                          {(c.universal || !c.programmes?.trim()) && (
                            <span className="course-pill course-pill--dark">Universal</span>
                          )}
                          <span className="course-pill">Grouping automatic</span>
                          <span className="course-pill">
                            {perSec}h/wk ({splitStr})
                          </span>
                          <span className="course-pill">Enrollment from population</span>
                        </div>
                        <h4 className="course-list-card__title">{c.title}</h4>
                        <div className="course-list-card__meta">
                          <span>
                            <b>Lecturer assignment:</b> {getCourseLecturerSummary(c)}
                          </span>
                          <span>
                            <b>Dept:</b> {c.department}
                          </span>
                          {c.programmes && (
                            <span>
                              <b>Programmes:</b> {c.programmes}
                            </span>
                          )}
                          {c.academicFaculty && (
                            <span>
                              <b>Faculty:</b> {c.academicFaculty}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="course-list-card__actions">
                        <button
                          type="button"
                          className={`spreadsheet-btn ${isEditing ? "spreadsheet-btn--primary" : ""}`}
                          onClick={() => setEditingRowKey(isEditing ? null : c.code)}
                        >
                          {isEditing ? "Done" : "Edit"}
                        </button>
                        <button
                          type="button"
                          className="spreadsheet-delete-btn"
                          onClick={() => setDeleteConfirmation(c)}
                          title={`Remove ${c.code} from spreadsheet`}
                          aria-label={`Remove course ${c.code}`}
                        >
                          Remove
                        </button>
                      </div>
                    </div>

                    {isEditing && (
                      <div className="course-list-edit">
                        <section className="course-list-edit__section">
                          <div className="course-list-edit__heading">
                            <strong>Course details</strong>
                            <span>Identify the course and when it is taught.</span>
                          </div>
                          <div className="course-list-edit__grid">
                            <label>
                              <span>Course name</span>
                              <input
                                type="text"
                                value={c.title}
                                onChange={(e) =>
                                  handleCellChange(c.code, "title", e.target.value)
                                }
                              />
                            </label>
                            <label>
                              <span>Semester</span>
                              <select
                                value={c.semester === 2 ? "2" : "1"}
                                onChange={(e) =>
                                  handleCellChange(
                                    c.code,
                                    "semester",
                                    e.target.value === "2" ? 2 : 1,
                                  )
                                }
                              >
                                <option value="1">Semester 1</option>
                                <option value="2">Semester 2</option>
                              </select>
                            </label>
                            <label>
                              <span>Course classification</span>
                              <select
                                value={c.isCore === false ? "Elective" : "Core"}
                                onChange={(e) =>
                                  handleCellChange(c.code, "isCore", e.target.value === "Core")
                                }
                              >
                                <option value="Core">Core course</option>
                                <option value="Elective">Elective course</option>
                              </select>
                            </label>
                            {c.isCore === false && (
                              <label>
                                <span>Elective track</span>
                                <select
                                  value={c.electiveTrack ?? ""}
                                  onChange={(e) =>
                                    handleCellChange(c.code, "electiveTrack", e.target.value)
                                  }
                                >
                                  <option value="">Select a track</option>
                                  {electiveTracks
                                    .filter((track) =>
                                      c.universal ||
                                      getCourseMajorCodes(c.programmes, c.universal).includes(
                                        track.major,
                                      ),
                                    )
                                    .map((track) => (
                                      <option
                                        key={`${track.major}-${track.name}`}
                                        value={track.name}
                                      >
                                        {track.name} ({track.major})
                                      </option>
                                    ))}
                                </select>
                              </label>
                            )}
                          </div>
                        </section>

                        <section className="course-list-edit__section">
                          <div className="course-list-edit__heading">
                            <strong>Academic association</strong>
                            <span>Select the levels and majors that take this course.</span>
                          </div>
                          <div className="course-list-edit__grid">
                            <div className="course-audience-field">
                              <span>Academic level</span>
                              <CourseLevelSelector
                                selectedLevels={levels}
                                onChange={(nextLevels) =>
                                  handleCourseLevelsChange(c.code, nextLevels)
                                }
                              />
                            </div>
                            <div className="course-audience-field course-audience-field--wide">
                              <span>Majors taking this course</span>
                              <CourseMajorSelector
                                universal={Boolean(c.universal) || !c.programmes?.trim()}
                                selectedMajors={getSelectedCourseMajors(c, academicProgrammes)}
                                selectedLevels={getCourseLevels(c)}
                                academicProgrammes={academicProgrammes}
                                onUniversalChange={(universal) =>
                                  handleCourseAudienceChange(
                                    c.code,
                                    universal,
                                    universal ? "" : c.programmes?.trim() || "BSC-CS",
                                  )
                                }
                                onMajorsChange={(majors) =>
                                  handleCourseAudienceChange(
                                    c.code,
                                    false,
                                    getProgrammeListValue(majors, academicProgrammes),
                                  )
                                }
                              />
                            </div>
                          </div>
                        </section>

                        <section className="course-list-edit__section">
                          <div className="course-list-edit__heading">
                            <strong>Teaching and staffing</strong>
                            <span>Periods are calculated; lecturer assignments remain editable.</span>
                          </div>
                          <div className="course-list-edit__grid">
                            <label>
                              <span>Teaching periods per week</span>
                              <input
                                type="number"
                                min={1}
                                max={9}
                                value={perSec}
                                onChange={(e) =>
                                  handleCellChange(
                                    c.code,
                                    "lectureHours",
                                    Math.max(0, Number(e.target.value) - c.labHours),
                                  )
                                }
                              />
                            </label>
                            {enrollmentPlan.requiresSplit ? (
                              <>
                                <p className="course-enrollment-warning">
                                  Choose the same lecturer for both groups to assign one lecturer to
                                  the whole class, or choose one lecturer for each group.
                                </p>
                                <div className="course-audience-field">
                                  <span>Group A lecturers</span>
                                  <FacultySearchPicker
                                    selectedNames={
                                      getGroupLecturerAssignments(c.faculty, c.groupLecturers)[
                                        "Group A"
                                      ] ?? []
                                    }
                                    facultyMembers={facultyMembers}
                                    maxSelections={1}
                                    onChange={(names) =>
                                      handleCellChange(c.code, "groupLecturers", {
                                        ...getGroupLecturerAssignments(
                                          c.faculty,
                                          c.groupLecturers,
                                        ),
                                        "Group A": names,
                                      })
                                    }
                                  />
                                </div>
                                <div className="course-audience-field">
                                  <span>Group B lecturers</span>
                                  <FacultySearchPicker
                                    selectedNames={
                                      getGroupLecturerAssignments(c.faculty, c.groupLecturers)[
                                        "Group B"
                                      ] ?? []
                                    }
                                    facultyMembers={facultyMembers}
                                    maxSelections={1}
                                    onChange={(names) =>
                                      handleCellChange(c.code, "groupLecturers", {
                                        ...getGroupLecturerAssignments(
                                          c.faculty,
                                          c.groupLecturers,
                                        ),
                                        "Group B": names,
                                      })
                                    }
                                  />
                                </div>
                              </>
                            ) : (
                              <div className="course-audience-field">
                                <span>Course lecturer</span>
                                <FacultySearchPicker
                                  selectedNames={getLecturerNames(c.faculty)}
                                  facultyMembers={facultyMembers}
                                  maxSelections={1}
                                  onChange={(names) =>
                                    handleCellChange(
                                      c.code,
                                      "faculty",
                                      names.join("; ") || "Unassigned",
                                    )
                                  }
                                />
                              </div>
                            )}
                          </div>
                          {!enrollmentPlan.groupingPossible && (
                            <p className="course-enrollment-warning">
                              A valid two-group arrangement cannot be made with the available
                              classroom capacities.
                            </p>
                          )}
                        </section>
                      </div>
                    )}
                  </article>
                );
              })
            ) : (
              <div className="empty-spreadsheet-msg">
                No courses found matching &ldquo;{search}&rdquo;. You can add courses by uploading a
                spreadsheet or clicking &ldquo;+ Add Course&rdquo;.
              </div>
            )}
          </div>

          {/* Footer Info Bar */}
          <div className="spreadsheet-footer-bar">
            <span>
              Showing <strong>{filteredCourses.length}</strong> of <strong>{courses.length}</strong>{" "}
              courses in master curriculum.
            </span>
            <span style={{ color: "#666", fontSize: "11.5px" }}>
              Click Edit on any course card to update fields inline.
            </span>
          </div>
        </>
      )}

      {/* =====================================================================
          TAB 2: LECTURERS
          ===================================================================== */}
      {activeSubTab === "lecturers" && (
        <>
          <div className="course-spreadsheet-toolbar">
            <div className="toolbar-left">
              <div className="spreadsheet-search-wrap">
                <input
                  type="search"
                  placeholder="Filter lecturers by name, department, or course name..."
                  value={lecturerSearch}
                  onChange={(e) => setLecturerSearch(e.target.value)}
                  className="spreadsheet-search-input"
                />
              </div>
              <div className="course-filter-controls-row">
                <SearchableDepartmentFilter
                  value={selectedLecturerDeptFilter}
                  departments={lecturerDepartments}
                  onChange={setSelectedLecturerDeptFilter}
                />
                <select
                  value={selectedLecturerAvailFilter}
                  onChange={(e) =>
                    setSelectedLecturerAvailFilter(
                      e.target.value as "All" | "Unavailable" | "Available",
                    )
                  }
                  className="spreadsheet-filter-select"
                  aria-label="Filter lecturers by availability"
                >
                  <option value="All">All Availability</option>
                  <option value="Unavailable">Has Unavailable Days</option>
                  <option value="Available">Fully Available</option>
                </select>
              </div>
            </div>

            <div className="toolbar-right">
              <input
                type="file"
                ref={lecturerFileInputRef}
                style={{ display: "none" }}
                accept=".csv, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel"
                onChange={handleFileUpload}
              />
              <button
                type="button"
                className="spreadsheet-btn"
                onClick={handleDownloadLecturersTemplate}
              >
                Template
              </button>
              <button
                type="button"
                className="spreadsheet-btn"
                onClick={() => lecturerFileInputRef.current?.click()}
                disabled={isImporting}
              >
                {isImporting ? "Importing..." : "Upload Lecturers"}
              </button>
              <button type="button" className="spreadsheet-btn" onClick={handleExportLecturersCSV}>
                Export CSV
              </button>
              <button
                type="button"
                className="spreadsheet-btn spreadsheet-btn--primary"
                onClick={() => setIsAddingLecturer((prev) => !prev)}
              >
                {isAddingLecturer ? "Close Form" : "+ Add Lecturer"}
              </button>
            </div>
          </div>

          {isAddingLecturer && (
            <div className="spreadsheet-quick-add-card">
              <div className="quick-add-title">Add New Lecturer</div>
              <div className="quick-add-grid">
                <div>
                  <label>Lecturer Name *</label>
                  <input
                    type="text"
                    placeholder="e.g. Dr. Kwame Mensah"
                    value={newLecturerDraft.name}
                    onChange={(e) => setNewLecturerDraft((p) => ({ ...p, name: e.target.value }))}
                  />
                </div>
                <div>
                  <label>Department</label>
                  <select
                    value={newLecturerDraft.department}
                    onChange={(e) =>
                      setNewLecturerDraft((p) => ({ ...p, department: e.target.value }))
                    }
                  >
                    {departmentOptions.map((dept) => (
                      <option key={dept} value={dept}>
                        {dept}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label>School Email (@acity.edu.gh)</label>
                  <input
                    type="email"
                    placeholder="e.g. lecturer@example.invalid (auto-generated if blank)"
                    value={newLecturerDraft.email}
                    onChange={(e) => setNewLecturerDraft((p) => ({ ...p, email: e.target.value }))}
                  />
                </div>
                <div>
                  <label>Courses Handled (Course Name)</label>
                  <CourseNameSearchPicker
                    selectedNames={newLecturerDraft.coursesHandled
                      .split(/[;,]/)
                      .map((c) => c.trim())
                      .filter(Boolean)}
                    allCourses={courses}
                    onChange={(nextNames) =>
                      setNewLecturerDraft((p) => ({
                        ...p,
                        coursesHandled: nextNames.join("; "),
                      }))
                    }
                  />
                </div>
                <div style={{ display: "flex", alignItems: "flex-end", gap: "8px" }}>
                  <button
                    type="button"
                    className="spreadsheet-btn spreadsheet-btn--primary"
                    onClick={handleSaveNewLecturer}
                    style={{ flex: 1 }}
                  >
                    Save Lecturer
                  </button>
                  <button
                    type="button"
                    className="spreadsheet-btn"
                    onClick={() => setIsAddingLecturer(false)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="course-list-stack">
            {filteredLecturers.length > 0 ? (
              filteredLecturers.map((m) => {
                const isEditing = editingLecturerId === m.id;
                const unavailStr = formatUnavailabilityString(m.unavailability);
                const assignedCourseNames = getLecturerCourseNames(m);
                return (
                  <article
                    key={m.id}
                    className={`course-list-card ${isEditing ? "is-editing" : ""}`}
                  >
                    <div className="course-list-card__top">
                      <div className="course-list-card__title-block">
                        <div className="course-list-card__badges">
                          <strong className="course-list-card__code">{m.name}</strong>
                          <span className="course-pill">{m.department}</span>
                          {m.loadHours > 0 && (
                            <span className="course-pill">{m.loadHours} hrs/wk</span>
                          )}
                          {unavailStr && (
                            <span className="course-pill course-pill--dark">
                              Unavailable: {unavailStr}
                            </span>
                          )}
                          <span className="course-pill">
                            {assignedCourseNames.length}{" "}
                            {assignedCourseNames.length === 1 ? "course" : "courses"} assigned
                          </span>
                          {pendingImport &&
                            createPortal(
                              <div
                                role="dialog"
                                aria-modal="true"
                                aria-label="Spreadsheet import preview"
                                style={{
                                  position: "fixed",
                                  inset: 0,
                                  zIndex: 1000,
                                  background: "rgba(15,23,42,.55)",
                                  display: "grid",
                                  placeItems: "center",
                                  padding: "20px",
                                }}
                              >
                                <div
                                  style={{
                                    width: "min(920px, 100%)",
                                    maxHeight: "80vh",
                                    overflow: "auto",
                                    background: "#fff",
                                    borderRadius: "14px",
                                    padding: "20px",
                                    boxShadow: "0 24px 60px rgba(15,23,42,.25)",
                                  }}
                                >
                                  <h3 style={{ marginTop: 0 }}>Preview spreadsheet import</h3>
                                  <p style={{ color: "#475569", fontSize: "13px" }}>
                                    {pendingImport.fileName}:{" "}
                                    {pendingImport.kind === "courses"
                                      ? `${pendingImport.result.importedCount} new courses and ${pendingImport.result.updatedCount} updates`
                                      : `${pendingImport.result.addedCount} new lecturers and ${pendingImport.result.updatedCount} updates`}
                                    . Existing records are updated only after you confirm.
                                  </p>
                                  <div style={{ overflowX: "auto",
                                      border: "1px solid #e2e8f0",
                                      borderRadius: "8px",
                                    }}
                                  >
                                    <table
                                      style={{
                                        width: "100%",
                                        borderCollapse: "collapse",
                                        fontSize: "12px",
                                      }}
                                    >
                                      <tbody>
                                        {pendingImport.rows.slice(0, 6).map((row, rowIndex) => (
                                          <tr key={`${row.join("-")}-${rowIndex}`}>
                                            {row.slice(0, 10).map((cell, cellIndex) => (
                                              <td
                                                key={`${cell}-${cellIndex}`}
                                                style={{
                                                  padding: "8px",
                                                  borderBottom: "1px solid #e2e8f0",
                                                  fontWeight: rowIndex === 0 ? 700 : 400,
                                                  whiteSpace: "nowrap",
                                                }}
                                              >
                                                {cell || "-"}
                                              </td>
                                            ))}
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                  <div
                                    style={{
                                      display: "flex",
                                      justifyContent: "flex-end",
                                      gap: "8px",
                                      marginTop: "16px",
                                    }}
                                  >
                                    <button
                                      type="button"
                                      className="spreadsheet-btn"
                                      onClick={() => setPendingImport(null)}
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      className="spreadsheet-btn spreadsheet-btn--primary"
                                      onClick={confirmPendingImport}
                                    >
                                      Confirm Import
                                    </button>
                                  </div>
                                </div>
                              </div>,
                              document.body,
                            )}
                        </div>
                        <div className="course-list-card__meta">
                          <span>
                            <b>Email:</b> {m.email}
                          </span>
                          <span>
                            <b>Courses Handled:</b>{" "}
                            {assignedCourseNames.length > 0
                              ? assignedCourseNames.join("; ")
                              : "—"}
                          </span>
                        </div>
                      </div>

                      <div className="course-list-card__actions">
                        <button
                          type="button"
                          className={`spreadsheet-btn ${isEditing ? "spreadsheet-btn--primary" : ""}`}
                          onClick={() => setEditingLecturerId(isEditing ? null : m.id)}
                        >
                          {isEditing ? "Done" : "Edit"}
                        </button>
                        <button
                          type="button"
                          className="spreadsheet-delete-btn"
                          onClick={() => handleDeleteLecturer(m)}
                        >
                          Remove
                        </button>
                      </div>
                    </div>

                    {isEditing && (
                      <section className="lecturer-edit-panel">
                        <div className="lecturer-edit-panel__heading">
                          <strong>Lecturer details</strong>
                          <span>Update profile details and manage course assignments.</span>
                        </div>
                        <div className="lecturer-edit-panel__grid">
                          <label>
                            <span>Lecturer name</span>
                            <input
                              type="text"
                              value={m.name}
                              onChange={(e) => handleUpdateLecturer(m.id, "name", e.target.value)}
                            />
                          </label>
                          <label>
                            <span>Department</span>
                            <select
                              value={m.department}
                              onChange={(e) =>
                                handleUpdateLecturer(m.id, "department", e.target.value)
                              }
                            >
                              {departmentOptions.map((dept) => (
                                <option key={dept} value={dept}>
                                  {dept}
                                </option>
                              ))}
                              {!departmentOptions.includes(m.department) && (
                                <option value={m.department}>{m.department}</option>
                              )}
                            </select>
                          </label>
                          <label>
                            <span>Email</span>
                            <input
                              type="email"
                              value={m.email}
                              onChange={(e) => handleUpdateLecturer(m.id, "email", e.target.value)}
                            />
                          </label>
                          <div className="lecturer-course-assignment">
                            <div className="lecturer-course-assignment__heading">
                              <strong>Assigned courses</strong>
                              <span>
                                {assignedCourseNames.length} currently linked to this lecturer.
                                Changes also update the course and timetable.
                              </span>
                            </div>
                            <CourseNameSearchPicker
                              selectedNames={assignedCourseNames}
                              allCourses={courses}
                              onChange={(nextNames) =>
                                handleUpdateLecturerCourseList(m.id, nextNames)
                              }
                            />
                          </div>
                        </div>
                      </section>
                    )}
                  </article>
                );
              })
            ) : (
              <div className="empty-spreadsheet-msg">
                No lecturers found. Upload a lecturers spreadsheet or click &ldquo;+ Add
                Lecturer&rdquo;.
              </div>
            )}
          </div>
        </>
      )}

      {/* =====================================================================
          TAB 3: CLASSROOMS
          ===================================================================== */}
      {activeSubTab === "classrooms" && setRooms && (
        <RoomFacilityManager
          rooms={rooms}
          setRooms={setRooms}
          courses={courses}
          events={events}
          setEvents={setEvents}
          onNotify={onNotify}
          onUndo={onUndo}
          onRedo={onRedo}
          canUndo={canUndo}
          canRedo={canRedo}
        />
      )}

      {deleteConfirmation && (
        <ActionConfirmModal
          title="Remove course from catalog?"
          description={
            <>
              <p>
                Remove <strong>{deleteConfirmation.code}</strong> (<em>{deleteConfirmation.title}</em>)?
                Type the course code to continue.
              </p>
              {events.some(
                (event) =>
                  event.code.toLowerCase().replace(/\s+/g, "") ===
                  deleteConfirmation.code.toLowerCase().replace(/\s+/g, ""),
              ) && (
                <div className="modal-warning-box">
                  <strong>Timetable notice:</strong> This course has scheduled sessions. Removing it
                  also clears those sessions from the timetable. Type the course code to continue.
                </div>
              )}
            </>
          }
          confirmationText={deleteConfirmation.code}
          confirmLabel="Remove course"
          onCancel={() => setDeleteConfirmation(null)}
          onConfirm={() => handleConfirmDelete(deleteConfirmation)}
        />
      )}
      {lecturerDeleteConfirmation && (
        <ActionConfirmModal
          title="Remove lecturer?"
          description={
            <p>
              This permanently removes <strong>{lecturerDeleteConfirmation.name}</strong> from
              lecturer records. Any course assignment references should be reviewed afterward.
            </p>
          }
          confirmationText={lecturerDeleteConfirmation.name}
          confirmLabel="Remove lecturer"
          onCancel={() => setLecturerDeleteConfirmation(null)}
          onConfirm={() => {
            const member = lecturerDeleteConfirmation;
            setLecturerDeleteConfirmation(null);
            confirmDeleteLecturer(member);
          }}
        />
      )}
    </div>
  );
}
