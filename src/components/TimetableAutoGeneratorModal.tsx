import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import type {
  CourseData,
  TimetableEvent,
  RoomFacility,
  FacultyMember,
  AcademicLevel,
  IntakeCohort,
  Programme,
} from "../App";
import { inferCourseLevel, parseSessionSplit } from "../lib/csvSpreadsheetUtils";
import { ACADEMIC_PROGRAMMES } from "../lib/academicProgrammes";
import { getActiveTimingGrid } from "../lib/timingTemplate";

interface TimetableAutoGeneratorModalProps {
  isOpen: boolean;
  onClose: () => void;
  courses: CourseData[];
  rooms: RoomFacility[];
  faculty: FacultyMember[];
  events: TimetableEvent[];
  setEvents: React.Dispatch<React.SetStateAction<TimetableEvent[]>>;
  currentSemester: "Semester 1" | "Semester 2";
  academicYear: string;
  cohortOneEnabled?: boolean;
  cohortTwoEnabled?: boolean;
  onNotify: (message: string, type: "success" | "error" | "info") => void;
}

export default function TimetableAutoGeneratorModal({
  isOpen,
  onClose,
  courses,
  rooms,
  faculty,
  events,
  setEvents,
  currentSemester,
  academicYear,
  cohortOneEnabled = true,
  cohortTwoEnabled = true,
  onNotify,
}: TimetableAutoGeneratorModalProps) {
  const [selectedLevel, setSelectedLevel] = useState<AcademicLevel | "All">("All");
  const [selectedCohort, setSelectedCohort] = useState<IntakeCohort>("Both");
  const [replaceExisting, setReplaceExisting] = useState(true);
  const [includeSaturdays, setIncludeSaturdays] = useState(false);

  // Max capacity of standard classrooms before triggering a whole-major Group A / Group B split
  const largestLectureRoomCap = Math.max(
    45,
    ...rooms
      .filter((r) => r.status !== "Maintenance" && r.type !== "Hall")
      .map((r) => r.capacity),
  );
  const [maxClassCapacity, setMaxClassCapacity] = useState<number>(() => {
    try {
      const saved = localStorage.getItem("ac_max_class_capacity");
      if (saved) return Math.max(10, Number(saved));
    } catch { }
    return largestLectureRoomCap;
  });

  useEffect(() => {
    try {
      localStorage.setItem("ac_max_class_capacity", String(maxClassCapacity));
    } catch { }
  }, [maxClassCapacity]);

  const [majorSizes, setMajorSizes] = useState<Record<string, number>>(() => {
    const defaults: Record<string, number> = {};
    ACADEMIC_PROGRAMMES.forEach((p) => {
      defaults[p.code] = 30;
    });
    try {
      const saved = localStorage.getItem("ac_major_cohort_sizes");
      if (saved) return { ...defaults, ...(JSON.parse(saved) as Record<string, number>) };
    } catch { }
    return defaults;
  });

  useEffect(() => {
    try {
      localStorage.setItem("ac_major_cohort_sizes", JSON.stringify(majorSizes));
    } catch { }
  }, [majorSizes]);

  // Selected courses map — sync whenever courses change or modal opens
  const [selectedCourseCodes, setSelectedCourseCodes] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setSelectedCourseCodes((prev) => {
      const next: Record<string, boolean> = {};
      courses.forEach((c) => {
        next[c.code] = c.code in prev ? prev[c.code] : true;
      });
      return next;
    });
  }, [courses, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const getCourseLevel = (c: CourseData): AcademicLevel => {
    if (c.level === "100" || c.level === "200" || c.level === "300" || c.level === "400") {
      return c.level;
    }
    return inferCourseLevel(c.code);
  };

  const activeSemesterNum: 1 | 2 = currentSemester === "Semester 1" ? 1 : 2;
  const isCohort2SummerPhase =
    activeSemesterNum === 2 && cohortTwoEnabled && !cohortOneEnabled;

  // Filter courses by active semester and level:
  // In Semester 2 (Jan-May), Cohort 1 takes Sem 2 courses while Cohort 2 (Jan intake) takes Sem 1 courses.
  // In Cohort 2 Summer (Cohort 1 disabled), Cohort 2 takes Sem 2 courses.
  const levelCourses = courses.filter((c) => {
    const courseLevel = getCourseLevel(c);
    if (selectedLevel !== "All" && courseLevel !== selectedLevel) return false;

    const courseSem = c.semester ?? activeSemesterNum;
    if (
      activeSemesterNum === 2 &&
      !isCohort2SummerPhase &&
      courseLevel === "100" &&
      cohortTwoEnabled
    ) {
      if (selectedCohort === "Cohort 2 (Jan)") return courseSem === 1;
      if (selectedCohort === "Cohort 1 (Sept)") return courseSem === 2;
      return courseSem === 1 || courseSem === 2;
    }

    return courseSem === activeSemesterNum;
  });

  const toggleCourseSelection = (code: string) => {
    setSelectedCourseCodes((prev) => ({
      ...prev,
      [code]: !prev[code],
    }));
  };

  const selectAll = () => {
    const updated = { ...selectedCourseCodes };
    levelCourses.forEach((c) => {
      updated[c.code] = true;
    });
    setSelectedCourseCodes(updated);
  };

  const deselectAll = () => {
    const updated = { ...selectedCourseCodes };
    levelCourses.forEach((c) => {
      updated[c.code] = false;
    });
    setSelectedCourseCodes(updated);
  };

  // Execution: Conflict-free auto scheduler algorithm
  const handleExecuteAutoGenerate = () => {
    const coursesToSchedule = levelCourses.filter((c) => selectedCourseCodes[c.code]);

    if (coursesToSchedule.length === 0) {
      onNotify("Please select at least one course to schedule.", "error");
      return;
    }

    const availableRooms = rooms.filter((r) => r.status !== "Maintenance");
    if (availableRooms.length === 0) {
      onNotify("No active rooms available in the institution.", "error");
      return;
    }

    // Days: 0=Mon, 1=Tue, 2=Wed, 3=Thu, 4=Fri (5=Sat if enabled)
    const availableDays = includeSaturdays ? [0, 1, 2, 3, 4, 5] : [0, 1, 2, 3, 4];
    const totalSlotsPerDay = getActiveTimingGrid().slots.length;

    // Existing events we keep if not replacing (always preserve events from the other semester)
    const baseEvents = replaceExisting
      ? events.filter((ev) => {
        if (ev.semester !== activeSemesterNum) return true;
        if (selectedLevel === "All") return false;
        return ev.level !== selectedLevel;
      })
      : [...events];

    const generatedEvents: TimetableEvent[] = [];

    // Helper: is slot available for room, faculty, and major+level+cohort+group
    const isSlotAvailable = (
      day: number,
      slot: number,
      span: number,
      roomCode: string,
      facultyName: string,
      level: AcademicLevel,
      unitMajors: Programme[],
      cohort: IntakeCohort,
      group: "Group A" | "Group B" | "All",
    ) => {
      if (slot + span > totalSlotsPerDay) return false;

      const allActive = [...baseEvents, ...generatedEvents].filter(
        (ev) => ev.semester === activeSemesterNum,
      );

      for (let s = slot; s < slot + span; s++) {
        // 0. Lecturer unavailability check (days/slots they cannot attend)
        const targetLecturer = faculty.find(
          (f) => f.name.trim().toLowerCase() === facultyName.trim().toLowerCase(),
        );
        if (
          targetLecturer &&
          targetLecturer.unavailability.some((u) => u.day === day && u.slot === s)
        ) {
          return false;
        }

        const hasConflict = allActive.some((ev) => {
          if (ev.day !== day) return false;
          const evSpan = ev.span || 1;
          const evStart = ev.start;
          const evEnd = evStart + evSpan;
          const overlapsTime = s >= evStart && s < evEnd;
          if (!overlapsTime) return false;

          // 1. Room conflict
          if (ev.room === roomCode) return true;

          // 2. Faculty conflict
          if (
            ev.person.trim().toLowerCase() === facultyName.trim().toLowerCase() &&
            facultyName.trim().toLowerCase() !== "unassigned"
          ) {
            return true;
          }

          // 3. Level & Major & Cohort conflict (whole majors never overlap with themselves)
          if (ev.level === level) {
            const evMajors: (Programme | "ALL")[] =
              ev.majors && ev.majors.length > 0 ? ev.majors : [ev.major];
            const sameMajor =
              evMajors.includes("ALL") || unitMajors.some((m) => evMajors.includes(m));
            const sameCohort =
              ev.cohort === "Both" || cohort === "Both" || ev.cohort === cohort;
            const sameGroup =
              ev.group === "All" || group === "All" || ev.group === group;
            if (sameMajor && sameCohort && sameGroup) return true;
          }

          return false;
        });

        if (hasConflict) return false;
      }

      return true;
    };

    const ALL_MAJORS: Programme[] = ACADEMIC_PROGRAMMES.map((p) => p.code);

    // Every Academic City major is parsed and kept completely separate (e.g. CS, IT, AI, CE, EE, BE, RE, AC, BF, EP, etc.)
    const parseCourseMajors = (c: CourseData): Programme[] => {
      const raw = (c.programmes || "").toUpperCase();
      if (!raw || raw.includes("ALL") || c.universal) {
        return ALL_MAJORS;
      }
      const tokens = raw
        .split(/[,;/|\s]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const matched = new Set<string>();
      for (const tok of tokens) {
        // Strip prefixes like BSC-, BBA-, BA-
        const code = tok.replace(/^(BSC|BBA|BA)-/, "");
        if (ALL_MAJORS.includes(code)) {
          matched.add(code);
        } else if (code === "CPE") {
          matched.add("CE");
        } else if (code === "EEE") {
          matched.add("EE");
        } else if (code === "BME") {
          matched.add("BE");
        } else if (code === "DS") {
          matched.add("AI");
        }
      }
      if (matched.size > 0) return Array.from(matched);
      return [c.electiveMajor || "CS"];
    };

    /**
     * Partitions multiple majors into Group A and Group B as evenly as possible
     * by whole majors using the admin's configured major sizes (never splitting a major).
     */
    const partitionMajorsBalanced = (
      majors: Programme[],
    ): { groupA: Programme[]; groupB: Programme[] } => {
      const sorted = [...majors].sort(
        (a, b) => (majorSizes[b] || 0) - (majorSizes[a] || 0),
      );
      const groupA: Programme[] = [];
      const groupB: Programme[] = [];
      let sumA = 0;
      let sumB = 0;
      for (const m of sorted) {
        const weight = majorSizes[m] || 1;
        if (sumA <= sumB) {
          groupA.push(m);
          sumA += weight;
        } else {
          groupB.push(m);
          sumB += weight;
        }
      }
      return { groupA, groupB };
    };

    let scheduledSessionCount = 0;
    const unscheduledCourses: string[] = [];

    const resolveCourseCohort = (c: CourseData, courseLevel: AcademicLevel): IntakeCohort => {
      const raw = (c.cohort || "").toUpperCase();
      const hasC1 = raw.includes("C1") || raw.includes("COHORT 1");
      const hasC2 = raw.includes("C2") || raw.includes("COHORT 2");
      if (hasC1 && !hasC2) return "Cohort 1 (Sept)";
      if (hasC2 && !hasC1) return "Cohort 2 (Jan)";
      if (hasC1 && hasC2) return "Both";

      // In regular Semester 2 (Jan-May), L100 Sem 1 courses belong to Cohort 2 while L100 Sem 2 courses belong to Cohort 1
      if (
        activeSemesterNum === 2 &&
        !isCohort2SummerPhase &&
        courseLevel === "100" &&
        cohortTwoEnabled
      ) {
        if ((c.semester ?? 2) === 1) return "Cohort 2 (Jan)";
        if (cohortOneEnabled && selectedCohort === "Both") return "Cohort 1 (Sept)";
      }
      if (isCohort2SummerPhase && courseLevel === "100") return "Cohort 2 (Jan)";

      return selectedCohort;
    };

    // Schedule each course
    coursesToSchedule.forEach((course) => {
      const courseLevel = getCourseLevel(course);
      const courseCohort = resolveCourseCohort(course, courseLevel);
      const targetMajors = parseCourseMajors(course);

      // Grouping rule:
      // Calculate total students taking this course: use admin-entered course.enrollment if > 0,
      // otherwise sum the admin's major sizes for the participating majors.
      // If totalStudents > maxClassCapacity (cannot fit in one classroom) OR sections > 1 OR universal,
      // split into Group A and Group B by whole majors (never splitting a major internally).
      const sumMajorWeights = targetMajors.reduce((acc, m) => acc + (majorSizes[m] || 30), 0);
      const totalCourseStudents =
        course.enrollment && course.enrollment > 0 ? course.enrollment : sumMajorWeights;
      const exceedsRoomCapacity = totalCourseStudents > maxClassCapacity;

      const sectionUnits: { majors: Programme[]; group: "Group A" | "Group B" | "All"; estStudents: number }[] = [];
      const wantsSplit =
        exceedsRoomCapacity ||
        Boolean(course.universal) ||
        Boolean(course.requiresSplit) ||
        (course.sections !== undefined && course.sections > 1);

      if (targetMajors.length > 1 && wantsSplit) {
        const { groupA, groupB } = partitionMajorsBalanced(targetMajors);
        const weightA = groupA.reduce((acc, m) => acc + (majorSizes[m] || 1), 0);
        const weightB = groupB.reduce((acc, m) => acc + (majorSizes[m] || 1), 0);
        const totalW = Math.max(1, weightA + weightB);
        if (groupA.length > 0) {
          sectionUnits.push({
            majors: groupA,
            group: "Group A",
            estStudents: Math.round((totalCourseStudents * weightA) / totalW),
          });
        }
        if (groupB.length > 0) {
          sectionUnits.push({
            majors: groupB,
            group: "Group B",
            estStudents: Math.round((totalCourseStudents * weightB) / totalW),
          });
        }
      } else {
        // Every major sticks together in one group — never split a single major internally
        sectionUnits.push({
          majors: targetMajors,
          group: "All",
          estStudents: totalCourseStudents,
        });
      }

      // Determine sessions breakdown from sessionSplit / weeklySessionHours / totalHours
      let sessionSpans: number[] = [];
      if (course.sessionSplit) {
        const fallbackHours = course.lectureHours + course.labHours || 2;
        sessionSpans = parseSessionSplit(course.sessionSplit, fallbackHours);
      } else if (course.weeklySessionHours && course.weeklySessionHours.length > 0) {
        sessionSpans = course.weeklySessionHours;
      }
      if (sessionSpans.length === 0) {
        const totalHours = course.lectureHours + course.labHours;
        sessionSpans = totalHours === 4 ? [2, 2] : totalHours >= 3 ? [3] : [totalHours || 2];
      }

      sectionUnits.forEach(({ majors: unitMajors, group: grp, estStudents }, unitIdx) => {
        const suitableRooms = availableRooms
          .filter((r) => r.capacity >= estStudents)
          .sort((a, b) => a.capacity - b.capacity);
        const selectedRoomList = suitableRooms.length > 0 ? suitableRooms : availableRooms;

        let lastScheduledDay = -2;

        sessionSpans.forEach((span, sessionIdx) => {
          let placed = false;

          for (const day of availableDays) {
            if (sessionSpans.length > 1 && Math.abs(day - lastScheduledDay) < 2) {
              continue;
            }

            for (let slot = 0; slot <= totalSlotsPerDay - span; slot++) {
              for (const room of selectedRoomList) {
                if (
                  isSlotAvailable(
                    day,
                    slot,
                    span,
                    room.code,
                    course.faculty,
                    courseLevel,
                    unitMajors,
                    courseCohort,
                    grp,
                  )
                ) {
                  generatedEvents.push({
                    id: `gen-${course.code}-${grp}-${unitIdx}-${day}-${slot}-${Date.now()}`,
                    code: course.code,
                    title:
                      grp !== "All" && unitMajors.length > 0
                        ? `${course.title} (${grp}: ${unitMajors.join(", ")})`
                        : course.title,
                    person: course.faculty,
                    room: room.code,
                    day,
                    start: slot,
                    span,
                    major: unitMajors[0] || "CS",
                    majors: unitMajors,
                    level: courseLevel,
                    semester: activeSemesterNum,
                    group: grp,
                    cohort: courseCohort,
                    type: span >= 3 || sessionIdx > 0 ? "Practical" : "Lecture",
                  });
                  lastScheduledDay = day;
                  placed = true;
                  scheduledSessionCount++;
                  break;
                }
              }
              if (placed) break;
            }
            if (placed) break;
          }

          if (!placed) {
            unscheduledCourses.push(`${course.code} (${grp}: ${unitMajors.join(",")})`);
          }
        });
      });
    });

    // Update timetable events
    setEvents([...baseEvents, ...generatedEvents]);

    if (unscheduledCourses.length > 0) {
      onNotify(
        `Auto-generated ${scheduledSessionCount} sessions with 0 clashes. Notice: ${unscheduledCourses.length} sessions could not find free room/lecturer slots.`,
        "info",
      );
    } else {
      onNotify(
        `Timetable Auto-Generated Successfully! Created ${scheduledSessionCount} conflict-free sessions across ${availableDays.length} days for ${currentSemester}.`,
        "success",
      );
    }

    onClose();
  };

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-sheet timetable-auto-generator-modal"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: "780px" }}
      >
        <div className="modal-header">
          <div>
            <h3>Auto-Generate Timetable by Level & Cohort</h3>
            <span style={{ fontSize: "12px", color: "#666" }}>
              {currentSemester} · Academic Year {academicYear}
            </span>
          </div>
          <button type="button" className="modal-close" onClick={onClose}>
            &times;
          </button>
        </div>

        <div className="modal-body" style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          {/* Controls: Level and Cohort */}
          <div className="auto-gen-controls-grid">
            <div>
              <label className="filter-label">Assign Target Level:</label>
              <select
                value={selectedLevel}
                onChange={(e) => setSelectedLevel(e.target.value as AcademicLevel | "All")}
                className="modal-select-input"
              >
                <option value="All">All Levels (100, 200, 300, 400)</option>
                <option value="100">Level 100 (First Year)</option>
                <option value="200">Level 200 (Second Year)</option>
                <option value="300">Level 300 (Third Year)</option>
                <option value="400">Level 400 (Final Year)</option>
              </select>
            </div>

            <div>
              <label className="filter-label">Intake Cohort:</label>
              <select
                value={selectedCohort}
                onChange={(e) => setSelectedCohort(e.target.value as IntakeCohort)}
                className="modal-select-input"
              >
                <option value="Both">Both (Cohort 1 & Cohort 2)</option>
                <option value="Cohort 1 (Sept)">Cohort 1 (Sept Intake)</option>
                <option value="Cohort 2 (Jan)">Cohort 2 (Jan Intake)</option>
              </select>
            </div>

            <div style={{ display: "flex", flexDirection: "column", justifyContent: "flex-end", gap: "8px" }}>
              <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "12.5px", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={replaceExisting}
                  onChange={(e) => setReplaceExisting(e.target.checked)}
                />
                Replace existing scheduled sessions for this level
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "12.5px", cursor: "pointer" }}>
                <input
                  type="checkbox"
                  checked={includeSaturdays}
                  onChange={(e) => setIncludeSaturdays(e.target.checked)}
                />
                Include Saturday sessions if needed
              </label>
            </div>
          </div>

          {/* Students per Major (used for balanced whole-major Group A / Group B split) */}
          <div
            style={{
              background: "#fafafc",
              border: "1px solid #e5e5e9",
              borderRadius: "8px",
              padding: "10px 14px",
              display: "grid",
              gap: "8px",
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
              <strong style={{ fontSize: "12px" }}>
                Class Capacity &amp; Students per Major (Whole-Major Group A / B Split)
              </strong>
              <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "11.5px", fontWeight: 700 }}>
                <span>Max Single-Class Capacity:</span>
                <input
                  type="number"
                  min={10}
                  max={500}
                  value={maxClassCapacity}
                  onChange={(e) =>
                    setMaxClassCapacity(Math.max(10, Number(e.target.value) || largestLectureRoomCap))
                  }
                  style={{
                    width: "70px",
                    padding: "4px 6px",
                    border: "1px solid #d4d4d8",
                    borderRadius: "6px",
                    fontSize: "12px",
                    background: "#fff",
                  }}
                />
                <span style={{ fontWeight: 500, color: "#666" }}>
                  (Rooms max: {largestLectureRoomCap})
                </span>
              </label>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(76px, 1fr))", gap: "8px", maxHeight: "140px", overflowY: "auto" }}>
              {ACADEMIC_PROGRAMMES.map((prog) => (
                <label key={prog.code} title={prog.name} style={{ display: "grid", gap: "3px", fontSize: "11px", fontWeight: 700 }}>
                  <span>{prog.code}</span>
                  <input
                    type="number"
                    min={1}
                    max={500}
                    value={majorSizes[prog.code] ?? 30}
                    onChange={(e) =>
                      setMajorSizes((prev) => ({
                        ...prev,
                        [prog.code]: Math.max(1, Number(e.target.value) || 1),
                      }))
                    }
                    style={{
                      padding: "6px 8px",
                      border: "1px solid #d4d4d8",
                      borderRadius: "6px",
                      fontSize: "12px",
                      background: "#fff",
                    }}
                  />
                </label>
              ))}
            </div>
          </div>

          {/* Institutional Compliance Notice */}
          <div className="split-box" style={{ margin: 0, padding: "10px 14px" }}>
            <span className="split-badge-pill">AUTOMATED CONSTRAINTS</span>
            <span style={{ fontSize: "12px", color: "#333", marginLeft: "10px" }}>
              Zero room clashes &bull; Zero lecturer overlaps &bull; 4h courses split into two 2h
              blocks on non-consecutive days &bull; Cohorts &ge; 60 split into Group A & B.
            </span>
          </div>

          {/* Course Checklist */}
          <div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: "8px",
              }}
            >
              <strong style={{ fontSize: "13px" }}>
                Courses to Schedule for {selectedLevel === "All" ? "All Levels" : `Level ${selectedLevel}`} (
                {levelCourses.filter((c) => selectedCourseCodes[c.code]).length} of{" "}
                {levelCourses.length} selected):
              </strong>
              <div style={{ display: "flex", gap: "8px" }}>
                <button
                  type="button"
                  className="spreadsheet-btn"
                  style={{ padding: "3px 8px", fontSize: "11px" }}
                  onClick={selectAll}
                >
                  Select All
                </button>
                <button
                  type="button"
                  className="spreadsheet-btn"
                  style={{ padding: "3px 8px", fontSize: "11px" }}
                  onClick={deselectAll}
                >
                  Deselect All
                </button>
              </div>
            </div>

            <div className="auto-gen-course-list">
              {levelCourses.length > 0 ? (
                levelCourses.map((c) => {
                  const isChecked = !!selectedCourseCodes[c.code];
                  const hours = c.lectureHours + c.labHours;
                  return (
                    <label
                      key={c.code}
                      className={`auto-gen-course-item ${isChecked ? "is-checked" : ""}`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleCourseSelection(c.code)}
                      />
                      <div className="course-item-meta">
                        <strong>
                          {c.code} &bull; {c.title}
                        </strong>
                        <small>
                          {c.faculty} &bull; {c.department} &bull; {hours}h/wk &bull;{" "}
                          {c.enrollment} students{" "}
                          {c.enrollment >= 60 && (
                            <span style={{ color: "#b42318", fontWeight: 700 }}>(Group A + B)</span>
                          )}
                        </small>
                      </div>
                    </label>
                  );
                })
              ) : (
                <div style={{ padding: "16px", color: "#666", textAlign: "center", fontSize: "12.5px" }}>
                  No courses found for Level {selectedLevel}. You can add courses via the Course
                  Spreadsheet.
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="modal-footer" style={{ justifyContent: "space-between" }}>
          <span style={{ fontSize: "11.5px", color: "#666" }}>
            Available lecture halls & rooms: <strong>{rooms.length}</strong>
          </span>
          <div style={{ display: "flex", gap: "8px" }}>
            <button type="button" className="spreadsheet-btn" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="spreadsheet-btn spreadsheet-btn--accent"
              onClick={handleExecuteAutoGenerate}
            >
              Generate Timetable Now
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
