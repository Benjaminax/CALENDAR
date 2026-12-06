import React, { useState, useMemo, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import RoomFacilityManager from "./RoomFacilityManager";
import type {
  CourseData,
  FacultyMember,
  RoomFacility,
  TimetableEvent,
} from "../App";
import {
  readSpreadsheetFile,
  downloadCSV,
  inferCourseLevel,
  parseCoursesFromSpreadsheetRows,
  parseLecturersFromSpreadsheetRows,
  parseSessionSplit,
  parseUnavailabilityString,
  formatUnavailabilityString,
} from "../lib/csvSpreadsheetUtils";

interface CourseSpreadsheetManagerProps {
  courses: CourseData[];
  setCourses: React.Dispatch<React.SetStateAction<CourseData[]>>;
  rooms?: RoomFacility[];
  setRooms?: React.Dispatch<React.SetStateAction<RoomFacility[]>>;
  events: TimetableEvent[];
  setEvents: React.Dispatch<React.SetStateAction<TimetableEvent[]>>;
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
        return (
          c.title.toLowerCase().includes(q) ||
          c.code.toLowerCase().includes(q)
        );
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
          {matches.map((c) => (
            <button
              key={c.code}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                addCourseName(c.title);
              }}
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
  const [isImporting, setIsImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lecturerFileInputRef = useRef<HTMLInputElement>(null);

  // New course draft for quick-add row (all 16 spreadsheet columns)
  const [newRowDraft, setNewRowDraft] = useState<Partial<CourseData>>({
    code: "",
    title: "",
    semester: 1,
    isCore: true,
    level: "100",
    cohort: "",
    academicFaculty: ACADEMIC_FACULTY_OPTIONS[2],
    department: departmentOptions[0] || "Informatics",
    universal: false,
    programmes: "",
    sections: 1,
    lectureHours: 3,
    labHours: 0,
    sessionSplit: "3",
    totalScheduledPeriods: 3,
    credits: 3,
    faculty: facultyMembers[0]?.name || "Unassigned",
    enrollment: 45,
    scheduled: true,
    notes: "",
  });
  const [isAddingRow, setIsAddingRow] = useState(false);

  // Lecturer management state (Add / Edit / Delete stored in facultyMembers)
  const [isAddingLecturer, setIsAddingLecturer] = useState(false);
  const [isManagingLecturers, setIsManagingLecturers] = useState(Boolean(defaultOpenLecturers));

  useEffect(() => {
    if (defaultOpenLecturers) {
      setActiveSubTab("lecturers");
      onClearOpenLecturers?.();
    }
  }, [defaultOpenLecturers, onClearOpenLecturers]);

  const resolveCourseName = (entry: string): string => {
    const clean = entry.trim();
    if (!clean) return "";
    const match = courses.find(
      (c) =>
        c.code.toLowerCase() === clean.toLowerCase() ||
        c.title.toLowerCase() === clean.toLowerCase(),
    );
    return match ? match.title : clean;
  };

  const getLecturerCourseNames = (m: FacultyMember): string[] => {
    const names = (m.coursesHandled || []).map(resolveCourseName).filter(Boolean);
    return Array.from(new Set(names));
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
    unavailableDays: "",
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

      const courseLevel = c.level || inferCourseLevel(c.code);
      const matchesLevel =
        selectedLevelFilter === "All" || courseLevel.includes(selectedLevelFilter);

      const isCore = c.isCore !== false;
      const matchesCore =
        selectedCoreFilter === "All" ||
        (selectedCoreFilter === "Core" && isCore) ||
        (selectedCoreFilter === "Elective" && !isCore);

      const semStr = String(c.semester || 1);
      const matchesSem =
        selectedSemesterFilter === "All" || semStr === selectedSemesterFilter;

      const matchesUniversal =
        selectedUniversalFilter === "All" ||
        (selectedUniversalFilter === "Universal" && Boolean(c.universal)) ||
        (selectedUniversalFilter === "Major" && !c.universal);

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
    value: string | number | boolean,
  ) => {
    setCourses((prev) =>
      prev.map((course) => {
        if (course.code === code) {
          const updated = { ...course, [field]: value };
          // If enrollment changed, auto-check requiresSplit
          if (field === "enrollment") {
            const num = Number(value);
            updated.enrollment = num;
            updated.requiresSplit = num >= 60;
            updated.groupAllocation = num >= 60 ? "Group A + Group B" : undefined;
          }
          if (field === "lectureHours" || field === "labHours") {
            const total = Number(updated.lectureHours) + Number(updated.labHours);
            updated.weeklySessionHours = parseSessionSplit(
              updated.sessionSplit || "",
              total,
            );
            updated.sessionSplit =
              updated.sessionSplit && updated.sessionSplit !== "0"
                ? updated.sessionSplit
                : total === 4
                  ? "2+2"
                  : String(total);
            updated.totalScheduledPeriods =
              total * Math.max(Number(updated.sections ?? 1), 1);
          }
          if (field === "sections") {
            const sec = Math.max(0, Number(value));
            const perSec = Number(updated.lectureHours) + Number(updated.labHours);
            updated.sections = sec;
            updated.totalScheduledPeriods = perSec * sec;
            updated.requiresSplit = sec > 1 || updated.enrollment >= 60;
          }
          if (field === "sessionSplit") {
            const splitStr = String(value);
            updated.sessionSplit = splitStr;
            updated.weeklySessionHours = parseSessionSplit(
              splitStr,
              Number(updated.lectureHours) + Number(updated.labHours),
            );
          }
          return updated;
        }
        return course;
      }),
    );
  };

  // Delete course with timetable session cleanup
  const handleConfirmDelete = (course: CourseData) => {
    // Check if course has active events
    const matchingEvents = events.filter(
      (ev) =>
        ev.code.toLowerCase().replace(/\s+/g, "") ===
        course.code.toLowerCase().replace(/\s+/g, ""),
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

    const enrollment = Number(newRowDraft.enrollment ?? 45);
    const lectureHours = Number(newRowDraft.lectureHours ?? 3);
    const labHours = Number(newRowDraft.labHours ?? 0);
    const totalHours = lectureHours + labHours;
    const sections = Number(newRowDraft.sections ?? (enrollment >= 60 ? 2 : 1));
    const sessionSplit =
      newRowDraft.sessionSplit?.trim() || (totalHours === 4 ? "2+2" : String(totalHours));
    const totalScheduledPeriods =
      newRowDraft.totalScheduledPeriods !== undefined
        ? Number(newRowDraft.totalScheduledPeriods)
        : totalHours * Math.max(sections, 0);

    const newCourse: CourseData = {
      code,
      title: newRowDraft.title.trim(),
      semester: newRowDraft.semester === 2 ? 2 : 1,
      isCore: newRowDraft.isCore ?? true,
      level: newRowDraft.level?.trim() || inferCourseLevel(code),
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
      credits: Number(newRowDraft.credits ?? 3),
      lectureHours,
      labHours,
      weeklySessionHours: parseSessionSplit(sessionSplit, totalHours),
      enrollment,
      faculty: newRowDraft.faculty?.trim() || "Unassigned",
      requiresSplit: enrollment >= 60 || sections > 1,
      groupAllocation: enrollment >= 60 || sections > 1 ? "Group A + Group B" : undefined,
      examPaperStatus: "Draft",
    };

    setCourses((prev) => [newCourse, ...prev]);
    setIsAddingRow(false);
    setNewRowDraft({
      code: "",
      title: "",
      semester: 1,
      isCore: true,
      level: "100",
      cohort: "",
      academicFaculty: ACADEMIC_FACULTY_OPTIONS[2],
      department: departmentOptions[0] || "Informatics",
      universal: false,
      programmes: "",
      sections: 1,
      lectureHours: 3,
      labHours: 0,
      sessionSplit: "3",
      totalScheduledPeriods: 3,
      credits: 3,
      faculty: facultyMembers[0]?.name || "Unassigned",
      enrollment: 45,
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
    const newMember: FacultyMember = {
      id: `fac-${Date.now()}`,
      name,
      department: newLecturerDraft.department || departmentOptions[0] || "Informatics",
      email: newLecturerDraft.email.trim() || `${slug}@acity.edu.gh`,
      confirmed: false,
      confirmedAt: null,
      loadHours: 0,
      coursesHandled: newLecturerDraft.coursesHandled
        .split(/[;,]/)
        .map((c) => c.trim())
        .filter(Boolean),
      unavailability: parseUnavailabilityString(newLecturerDraft.unavailableDays),
    };
    setFacultyMembers((prev) => [newMember, ...prev]);
    setNewLecturerDraft({
      name: "",
      department: departmentOptions[0] || "Informatics",
      email: "",
      coursesHandled: "",
      unavailableDays: "",
    });
    setIsAddingLecturer(false);
    onNotify(`Lecturer "${name}" added to storage and available for course assignment.`, "success");
  };

  const handleUpdateLecturer = (id: string, field: "name" | "department" | "email", value: string) => {
    if (!setFacultyMembers) return;
    setFacultyMembers((prev) =>
      prev.map((m) => (m.id === id ? { ...m, [field]: value } : m)),
    );
  };

  const handleUpdateLecturerCourseList = (id: string, nextNames: string[]) => {
    if (!setFacultyMembers) return;
    setFacultyMembers((prev) =>
      prev.map((m) => (m.id === id ? { ...m, coursesHandled: nextNames } : m)),
    );
  };

  const handleUpdateLecturerUnavailability = (id: string, raw: string) => {
    if (!setFacultyMembers) return;
    const parsed = parseUnavailabilityString(raw);
    setFacultyMembers((prev) =>
      prev.map((m) => (m.id === id ? { ...m, unavailability: parsed } : m)),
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
          "Kwesi Crankson",
          "Informatics & Computer Science",
          "k.crankson@acity.edu.gh",
          "CS4134; CS1230",
          12,
          "Fri (Committee)",
        ],
        [
          "Dr. Grace Oletu",
          "Cyber Security & Networks",
          "g.oletu@acity.edu.gh",
          "CS4135; CS3120",
          14,
          "Mon P1; Wed",
        ],
      ],
    );
  };

  const handleDeleteLecturer = (member: FacultyMember) => {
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
        "Level",
        "Faculty",
        "Department",
        "Universal",
        "Programmes / Groups",
        "Sections",
        "Periods / Week (per Section)",
        "Session Split",
        "Credits",
        "Students",
        "Teachers",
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
          "Mr. Bismark Budu",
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
        "Level",
        "Faculty",
        "Department",
        "Universal",
        "Programmes / Groups",
        "Sections",
        "Periods / Week (per Section)",
        "Session Split",
        "Credits",
        "Students",
        "Teachers",
      ],
      courses.map((c) => {
        const perSec = c.lectureHours + c.labHours;
        const sec = c.sections ?? (c.requiresSplit ? 2 : 1);
        return [
          c.code,
          c.title,
          `Semester ${c.semester || 1}`,
          c.isCore === false ? "Elective" : "Core",
          c.level || inferCourseLevel(c.code),
          c.academicFaculty || "",
          c.department,
          c.universal ? "Yes" : "No",
          c.programmes || "",
          sec,
          perSec,
          c.sessionSplit || (perSec === 4 ? "2+2" : String(perSec)),
          c.credits,
          c.enrollment,
          c.faculty,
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
        setFacultyMembers(facResult.mergedFaculty);
        onNotify(
          `Lecturers imported! ${facResult.addedCount} added, ${facResult.updatedCount} updated (total ${facResult.mergedFaculty.length}).`,
          "success",
        );
        return;
      }

      const result = parseCoursesFromSpreadsheetRows(rows, courses);
      setCourses(result.mergedCourses);

      if (setFacultyMembers && result.extractedLecturers.length > 0) {
        const facRows = [
          ["Teacher Name", "Department"],
          ...result.extractedLecturers.map((l) => [l.name, l.department]),
        ];
        const facResult = parseLecturersFromSpreadsheetRows(facRows, facultyMembers);
        setFacultyMembers(facResult.mergedFaculty);
      }

      onNotify(
        `Spreadsheet imported! ${result.importedCount} courses added, ${result.updatedCount} updated. Saved to storage.`,
        "success",
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify(`Spreadsheet import failed: ${msg}`, "error");
    } finally {
      setIsImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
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
                {["All", "100", "200", "300", "400"].map((lvl) => (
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
                  onChange={(e) =>
                    setSelectedSemesterFilter(e.target.value as "All" | "1" | "2")
                  }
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
              {onUndo && onRedo && (
                <>
                  <button
                    type="button"
                    className="spreadsheet-btn"
                    onClick={onUndo}
                    disabled={!canUndo}
                    title="Undo last change (Ctrl+Z)"
                    style={{ opacity: canUndo ? 1 : 0.45 }}
                  >
                    ↶ Undo
                  </button>
                  <button
                    type="button"
                    className="spreadsheet-btn"
                    onClick={onRedo}
                    disabled={!canRedo}
                    title="Redo last undone change (Ctrl+Y)"
                    style={{ opacity: canRedo ? 1 : 0.45 }}
                  >
                    ↷ Redo
                  </button>
                </>
              )}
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
            <div>
              <label>Level</label>
              <input
                type="text"
                placeholder="100, 200, 300, 400"
                value={newRowDraft.level || ""}
                onChange={(e) => setNewRowDraft((p) => ({ ...p, level: e.target.value }))}
              />
            </div>
            <div>
              <label>Cohort (L100 only)</label>
              <select
                value={newRowDraft.cohort || ""}
                onChange={(e) => setNewRowDraft((p) => ({ ...p, cohort: e.target.value }))}
              >
                <option value="">None</option>
                <option value="C1">C1</option>
                <option value="C2">C2</option>
              </select>
            </div>
            <div>
              <label>Academic Faculty</label>
              <select
                value={newRowDraft.academicFaculty || ACADEMIC_FACULTY_OPTIONS[2]}
                onChange={(e) =>
                  setNewRowDraft((p) => ({ ...p, academicFaculty: e.target.value }))
                }
              >
                {ACADEMIC_FACULTY_OPTIONS.map((fac) => (
                  <option key={fac} value={fac}>
                    {fac}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label>Department</label>
              <select
                value={newRowDraft.department || departmentOptions[0]}
                onChange={(e) => setNewRowDraft((p) => ({ ...p, department: e.target.value }))}
              >
                {departmentOptions.map((dept) => (
                  <option key={dept} value={dept}>
                    {dept}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label>Teachers / Lecturer</label>
              <select
                value={newRowDraft.faculty || facultyMembers[0]?.name}
                onChange={(e) => setNewRowDraft((p) => ({ ...p, faculty: e.target.value }))}
              >
                <option value="Unassigned">Unassigned</option>
                {facultyMembers.map((m) => (
                  <option key={m.id} value={m.name}>
                    {m.name} ({m.department})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label>Universal</label>
              <select
                value={newRowDraft.universal ? "Yes" : "No"}
                onChange={(e) =>
                  setNewRowDraft((p) => ({ ...p, universal: e.target.value === "Yes" }))
                }
              >
                <option value="No">No</option>
                <option value="Yes">Yes</option>
              </select>
            </div>
            <div>
              <label>Programmes / Groups</label>
              <input
                type="text"
                placeholder="e.g. BSC-IT, BSC-CS"
                value={newRowDraft.programmes || ""}
                onChange={(e) => setNewRowDraft((p) => ({ ...p, programmes: e.target.value }))}
              />
            </div>
            <div>
              <label>Sections</label>
              <input
                type="number"
                min={0}
                max={10}
                value={newRowDraft.sections ?? 1}
                onChange={(e) => {
                  const sec = Number(e.target.value);
                  const perSec = Number(newRowDraft.lectureHours ?? 3);
                  setNewRowDraft((p) => ({
                    ...p,
                    sections: sec,
                    totalScheduledPeriods: sec * perSec,
                  }));
                }}
              />
            </div>
            <div>
              <label>Periods / Week (per Sec)</label>
              <input
                type="number"
                min={0}
                max={9}
                value={newRowDraft.lectureHours ?? 3}
                onChange={(e) => {
                  const perSec = Number(e.target.value);
                  const sec = Number(newRowDraft.sections ?? 1);
                  setNewRowDraft((p) => ({
                    ...p,
                    lectureHours: perSec,
                    sessionSplit: perSec === 4 ? "2+2" : String(perSec),
                    totalScheduledPeriods: sec * perSec,
                  }));
                }}
              />
            </div>
            <div>
              <label>Session Split</label>
              <input
                type="text"
                placeholder="e.g. 2+2 or 3"
                value={newRowDraft.sessionSplit ?? "3"}
                onChange={(e) => setNewRowDraft((p) => ({ ...p, sessionSplit: e.target.value }))}
              />
            </div>
            <div>
              <label>Total Scheduled Periods</label>
              <input
                type="number"
                min={0}
                max={30}
                value={newRowDraft.totalScheduledPeriods ?? 3}
                onChange={(e) =>
                  setNewRowDraft((p) => ({ ...p, totalScheduledPeriods: Number(e.target.value) }))
                }
              />
            </div>
            <div>
              <label>Credits</label>
              <input
                type="number"
                min={0}
                max={12}
                value={newRowDraft.credits ?? 3}
                onChange={(e) => setNewRowDraft((p) => ({ ...p, credits: Number(e.target.value) }))}
              />
            </div>
            <div>
              <label>Expected Enrollment</label>
              <input
                type="number"
                min={1}
                value={newRowDraft.enrollment ?? 45}
                onChange={(e) =>
                  setNewRowDraft((p) => ({ ...p, enrollment: Number(e.target.value) }))
                }
              />
            </div>
            <div>
              <label>Scheduled</label>
              <select
                value={newRowDraft.scheduled === false ? "No" : "Yes"}
                onChange={(e) =>
                  setNewRowDraft((p) => ({ ...p, scheduled: e.target.value === "Yes" }))
                }
              >
                <option value="Yes">Yes</option>
                <option value="No">No</option>
              </select>
            </div>
            <div>
              <label>Notes</label>
              <input
                type="text"
                placeholder="Sections, co-teaching, etc."
                value={newRowDraft.notes || ""}
                onChange={(e) => setNewRowDraft((p) => ({ ...p, notes: e.target.value }))}
              />
            </div>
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
          filteredCourses.map((c) => {
            const isEditing = editingRowKey === c.code;
            const level = c.level || inferCourseLevel(c.code);
            const perSec = c.lectureHours + c.labHours;
            const sec = c.sections ?? (c.requiresSplit ? 2 : 1);
            const splitStr = c.sessionSplit || (perSec === 4 ? "2+2" : String(perSec));

            return (
              <article
                key={c.code}
                className={`course-list-card ${isEditing ? "is-editing" : ""}`}
              >
                <div className="course-list-card__top">
                  <div className="course-list-card__title-block">
                    <div className="course-list-card__badges">
                      <strong className="course-list-card__code">{c.code}</strong>
                      <span className="level-badge">
                        {level.includes(";") ? level : `L${level}`}
                      </span>
                      <span className="course-pill">Sem {c.semester || 1}</span>
                      <span className="course-pill">
                        {c.isCore === false ? "Elective" : "Core"}
                      </span>
                      {c.universal && (
                        <span className="course-pill course-pill--dark">Universal</span>
                      )}
                      <span className="course-pill">
                        {sec} sec · {perSec}h/wk ({splitStr})
                      </span>
                      <span className="course-pill">{c.enrollment} students</span>
                      <span className="course-pill">{c.credits} cr</span>
                    </div>
                    <h4 className="course-list-card__title">{c.title}</h4>
                    <div className="course-list-card__meta">
                      <span>
                        <b>Lecturer:</b> {c.faculty || "Unassigned"}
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
                  <div className="course-list-edit-grid">
                    <label>
                      <span>Course Name</span>
                      <input
                        type="text"
                        value={c.title}
                        onChange={(e) => handleCellChange(c.code, "title", e.target.value)}
                      />
                    </label>
                    <label>
                      <span>Semester</span>
                      <select
                        value={c.semester === 2 ? "2" : "1"}
                        onChange={(e) =>
                          handleCellChange(c.code, "semester", e.target.value === "2" ? 2 : 1)
                        }
                      >
                        <option value="1">Semester 1</option>
                        <option value="2">Semester 2</option>
                      </select>
                    </label>
                    <label>
                      <span>Core / Elective</span>
                      <select
                        value={c.isCore === false ? "Elective" : "Core"}
                        onChange={(e) =>
                          handleCellChange(c.code, "isCore", e.target.value === "Core")
                        }
                      >
                        <option value="Core">Core</option>
                        <option value="Elective">Elective</option>
                      </select>
                    </label>
                    <label>
                      <span>Level</span>
                      <input
                        type="text"
                        value={level}
                        onChange={(e) => handleCellChange(c.code, "level", e.target.value)}
                      />
                    </label>
                    <label>
                      <span>Lecturer(s)</span>
                      <input
                        type="text"
                        value={c.faculty}
                        list="lecturer-options-list"
                        onChange={(e) => handleCellChange(c.code, "faculty", e.target.value)}
                      />
                    </label>
                    <label>
                      <span>Department</span>
                      <select
                        value={c.department}
                        onChange={(e) => handleCellChange(c.code, "department", e.target.value)}
                      >
                        {departmentOptions.map((dept) => (
                          <option key={dept} value={dept}>
                            {dept}
                          </option>
                        ))}
                        {!departmentOptions.includes(c.department) && (
                          <option value={c.department}>{c.department}</option>
                        )}
                      </select>
                    </label>
                    <label>
                      <span>Faculty</span>
                      <select
                        value={c.academicFaculty || ""}
                        onChange={(e) =>
                          handleCellChange(c.code, "academicFaculty", e.target.value)
                        }
                      >
                        <option value="">—</option>
                        {ACADEMIC_FACULTY_OPTIONS.map((fac) => (
                          <option key={fac} value={fac}>
                            {fac}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span>Universal</span>
                      <select
                        value={c.universal ? "Yes" : "No"}
                        onChange={(e) =>
                          handleCellChange(c.code, "universal", e.target.value === "Yes")
                        }
                      >
                        <option value="No">No</option>
                        <option value="Yes">Yes</option>
                      </select>
                    </label>
                    <label>
                      <span>Programmes / Groups</span>
                      <input
                        type="text"
                        value={c.programmes || ""}
                        onChange={(e) => handleCellChange(c.code, "programmes", e.target.value)}
                      />
                    </label>
                    <label>
                      <span>Sections</span>
                      <input
                        type="number"
                        min={0}
                        value={sec}
                        onChange={(e) =>
                          handleCellChange(c.code, "sections", Number(e.target.value))
                        }
                      />
                    </label>
                    <label>
                      <span>Periods / Week</span>
                      <input
                        type="number"
                        min={0}
                        value={perSec}
                        onChange={(e) =>
                          handleCellChange(c.code, "lectureHours", Number(e.target.value))
                        }
                      />
                    </label>
                    <label>
                      <span>Session Split</span>
                      <input
                        type="text"
                        value={splitStr}
                        onChange={(e) => handleCellChange(c.code, "sessionSplit", e.target.value)}
                      />
                    </label>
                    <label>
                      <span>Credits</span>
                      <input
                        type="number"
                        value={c.credits}
                        onChange={(e) =>
                          handleCellChange(c.code, "credits", Number(e.target.value))
                        }
                      />
                    </label>
                    <label>
                      <span>Students Taking Course</span>
                      <input
                        type="number"
                        min={1}
                        value={c.enrollment}
                        onChange={(e) =>
                          handleCellChange(c.code, "enrollment", Number(e.target.value))
                        }
                      />
                    </label>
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
        <datalist id="lecturer-options-list">
          {facultyMembers.map((m) => (
            <option key={m.id} value={m.name} />
          ))}
        </datalist>
      </div>

      {/* Footer Info Bar */}
      <div className="spreadsheet-footer-bar">
        <span>
          Showing <strong>{filteredCourses.length}</strong> of <strong>{courses.length}</strong> courses
          in master curriculum.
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
              {onUndo && onRedo && (
                <>
                  <button
                    type="button"
                    className="spreadsheet-btn"
                    onClick={onUndo}
                    disabled={!canUndo}
                    title="Undo last change (Ctrl+Z)"
                    style={{ opacity: canUndo ? 1 : 0.45 }}
                  >
                    ↶ Undo
                  </button>
                  <button
                    type="button"
                    className="spreadsheet-btn"
                    onClick={onRedo}
                    disabled={!canRedo}
                    title="Redo last undone change (Ctrl+Y)"
                    style={{ opacity: canRedo ? 1 : 0.45 }}
                  >
                    ↷ Redo
                  </button>
                </>
              )}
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
              <button
                type="button"
                className="spreadsheet-btn"
                onClick={handleExportLecturersCSV}
              >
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
                  <label>Email (optional)</label>
                  <input
                    type="email"
                    placeholder="auto-generated if blank"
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
                <div>
                  <label>Unavailable Days / Slots</label>
                  <input
                    type="text"
                    placeholder="e.g. Mon, Fri (Committee)"
                    value={newLecturerDraft.unavailableDays}
                    onChange={(e) =>
                      setNewLecturerDraft((p) => ({ ...p, unavailableDays: e.target.value }))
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
                        </div>
                        <div className="course-list-card__meta">
                          <span>
                            <b>Email:</b> {m.email}
                          </span>
                          <span>
                            <b>Courses Handled:</b>{" "}
                            {getLecturerCourseNames(m).length > 0
                              ? getLecturerCourseNames(m).join("; ")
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
                      <div className="course-list-edit-grid">
                        <label>
                          <span>Lecturer Name</span>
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
                            type="text"
                            value={m.email}
                            onChange={(e) => handleUpdateLecturer(m.id, "email", e.target.value)}
                          />
                        </label>
                        <div style={{ display: "grid", gap: "4px" }}>
                          <span style={{ fontSize: "11px", fontWeight: 700, color: "#52525b" }}>
                            Courses Handled (Search by Course Name)
                          </span>
                          <CourseNameSearchPicker
                            selectedNames={getLecturerCourseNames(m)}
                            allCourses={courses}
                            onChange={(nextNames) => handleUpdateLecturerCourseList(m.id, nextNames)}
                          />
                        </div>
                        <label>
                          <span>Unavailable Days / Slots</span>
                          <input
                            type="text"
                            placeholder="e.g. Mon, Fri (Committee)"
                            defaultValue={unavailStr}
                            onBlur={(e) =>
                              handleUpdateLecturerUnavailability(m.id, e.target.value)
                            }
                          />
                        </label>
                      </div>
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
          events={events}
          setEvents={setEvents}
          onNotify={onNotify}
          onUndo={onUndo}
          onRedo={onRedo}
          canUndo={canUndo}
          canRedo={canRedo}
        />
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirmation &&
        createPortal(
          <div className="modal-backdrop" onClick={() => setDeleteConfirmation(null)}>
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Remove Course from Spreadsheet?</h3>
              <button
                type="button"
                className="modal-close"
                onClick={() => setDeleteConfirmation(null)}
              >
                &times;
              </button>
            </div>
            <div className="modal-body">
              <p>
                Are you sure you want to remove <strong>{deleteConfirmation.code}</strong> (
                <em>{deleteConfirmation.title}</em>)?
              </p>
              {events.some(
                (ev) =>
                  ev.code.toLowerCase().replace(/\s+/g, "") ===
                  deleteConfirmation.code.toLowerCase().replace(/\s+/g, ""),
              ) && (
                <div className="modal-warning-box">
                  <strong>Timetable Notice:</strong> This course is currently scheduled in active
                  timetable periods. Removing it will automatically clear those scheduled sessions from
                  the timetable.
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="spreadsheet-btn"
                onClick={() => setDeleteConfirmation(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="spreadsheet-btn spreadsheet-btn--danger"
                onClick={() => handleConfirmDelete(deleteConfirmation)}
              >
                Confirm Remove
              </button>
            </div>
          </div>
        </div>,
          document.body,
        )}
    </div>
  );
}
