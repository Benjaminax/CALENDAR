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
  ElectiveTrack,
  TimetableEventsSetter,
} from "../App";
import { inferCourseLevel } from "../lib/csvSpreadsheetUtils";
import {
  ALL_ACADEMIC_LEVELS,
  getDefaultLevelsForDegreeType,
  getProgrammeDurationInfo,
  isMastersDegreeType,
  type AcademicProgrammeRecord,
  type ProgrammeDegreeType,
} from "../lib/academicProgrammes";
import {
  hasElectiveTrackPopulation,
  hasProgrammeLevelPopulation,
  getElectiveTrackPopulation,
  getProgrammeLevelPopulation,
  setElectiveTrackPopulation,
  setProgrammeLevelPopulation,
  type StudentPopulationRecord,
} from "../lib/academicPopulations";
import { partitionMajorEnrollments } from "../lib/majorGrouping";
import { deriveSessionDistribution } from "../lib/sessionDistribution";
import { getCourseLevels as getCourseLevelsFromData, getCourseMajorCodes } from "../lib/courseProgrammes";
import { getActiveTimingGrid } from "../lib/timingTemplate";
import { eventsConflictForStudent, getElectiveTracksForEvent } from "../lib/timetableConflicts";
import { isRoomCompatibleWithCourse } from "../lib/roomAvailability";
import ActionConfirmModal from "./ActionConfirmModal";
import {
  findSharedCohortEvent,
  preserveEventsOutsideReplacementScope,
} from "../lib/timetableReplacement";

interface TimetableAutoGeneratorModalProps {
  isOpen: boolean;
  onClose: () => void;
  courses: CourseData[];
  rooms: RoomFacility[];
  faculty: FacultyMember[];
  electiveTracks: ElectiveTrack[];
  events: TimetableEvent[];
  setEvents: TimetableEventsSetter;
  currentSemester: "Semester 1" | "Semester 2";
  academicYear: string;
  academicProgrammes: AcademicProgrammeRecord[];
  setAcademicProgrammes: React.Dispatch<React.SetStateAction<AcademicProgrammeRecord[]>>;
  studentPopulationRecords: StudentPopulationRecord[];
  setStudentPopulationRecords: React.Dispatch<React.SetStateAction<StudentPopulationRecord[]>>;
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
  electiveTracks,
  events,
  setEvents,
  currentSemester,
  academicYear,
  academicProgrammes,
  setAcademicProgrammes,
  studentPopulationRecords,
  setStudentPopulationRecords,
  cohortOneEnabled = true,
  cohortTwoEnabled = true,
  onNotify,
}: TimetableAutoGeneratorModalProps) {
  const [selectedLevel, setSelectedLevel] = useState<AcademicLevel | "All">("All");
  const [selectedCohort, setSelectedCohort] = useState<IntakeCohort>("Both");
  const [replaceExisting, setReplaceExisting] = useState(true);
  const [includeSaturdays, setIncludeSaturdays] = useState(false);
  const [populationLevel, setPopulationLevel] = useState<AcademicLevel>("100");
  const [populationDrafts, setPopulationDrafts] = useState<Record<string, string>>({});
  const [electivePopulationDrafts, setElectivePopulationDrafts] = useState<
    Record<string, string>
  >({});
  const [editingMajorCode, setEditingMajorCode] = useState<string | null>(null);
  const [pendingMajorDelete, setPendingMajorDelete] =
    useState<AcademicProgrammeRecord | null>(null);
  const [replacementConfirmationOpen, setReplacementConfirmationOpen] = useState(false);
  const [majorDraft, setMajorDraft] = useState<{
    code: string;
    name: string;
    degreeType: ProgrammeDegreeType;
    department: string;
    levels: AcademicLevel[];
    durationYears: number;
    semestersPerYear: number;
    structureMode: "Repeat" | "Progressive";
    startingLevel: AcademicLevel;
  } | null>(null);
  const activeSemesterNum: 1 | 2 = currentSemester === "Semester 1" ? 1 : 2;

  // Capacity limit used to decide when major-preserving Group A/B placement is required.
  const largestLectureRoomCap = Math.max(
    45,
    ...rooms.filter((r) => r.status !== "Maintenance" && r.type !== "Hall").map((r) => r.capacity),
  );
  const [maxClassCapacity, setMaxClassCapacity] = useState<number>(() => {
    try {
      const saved = localStorage.getItem("ac_max_class_capacity");
      if (saved) return Math.max(10, Number(saved));
    } catch {}
    return largestLectureRoomCap;
  });

  useEffect(() => {
    try {
      localStorage.setItem("ac_max_class_capacity", String(maxClassCapacity));
    } catch {}
  }, [maxClassCapacity]);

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

  const startAddingMajor = () => {
    setEditingMajorCode("__new__");
    setMajorDraft({
      code: "",
      name: "",
      degreeType: "BSC",
      department: "",
      levels: ["100", "200", "300", "400"],
      durationYears: 4,
      semestersPerYear: 2,
      structureMode: "Progressive",
      startingLevel: "100",
    });
  };

  const startEditingMajor = (programme: AcademicProgrammeRecord) => {
    const durationInfo = getProgrammeDurationInfo(programme);
    setEditingMajorCode(programme.code);
    setMajorDraft({
      code: programme.code,
      name: programme.name,
      degreeType: programme.degreeType,
      department: programme.department,
      levels: [...programme.levels],
      durationYears: durationInfo.years,
      semestersPerYear: durationInfo.semestersPerYear,
      structureMode: programme.structureMode ?? "Progressive",
      startingLevel: programme.startingLevel ?? durationInfo.startingLevel,
    });
  };

  const saveMajor = () => {
    if (!majorDraft) return;
    const code = majorDraft.code.trim().toUpperCase();
    const name = majorDraft.name.trim();
    const department = majorDraft.department.trim();
    if (!/^[A-Z]{2,6}$/.test(code) || !name || !department) {
      onNotify("Enter a valid major code, name, and department.", "error");
      return;
    }
    if (majorDraft.levels.length === 0) {
      onNotify("Select at least one level for this major.", "error");
      return;
    }
    if (
      academicProgrammes.some(
        (programme) => programme.code === code && programme.code !== editingMajorCode,
      )
    ) {
      onNotify(`Major code "${code}" is already in use.`, "error");
      return;
    }

    const existing = academicProgrammes.find(
      (programme) => programme.code === editingMajorCode,
    );
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const sortedLevels = [...majorDraft.levels].sort((a, b) => Number(a) - Number(b));
    const updatedMajor: AcademicProgrammeRecord = {
      code,
      name,
      department,
      degreeType: majorDraft.degreeType,
      catalogueId: existing?.catalogueId ?? `${majorDraft.degreeType.toLowerCase()}-${slug}`,
      levels: sortedLevels,
      durationYears: Math.max(1, Math.min(6, Math.round(majorDraft.durationYears) || 1)),
      semestersPerYear: Math.max(1, Math.min(3, Math.round(majorDraft.semestersPerYear) || 2)),
      structureMode: majorDraft.structureMode,
      startingLevel: majorDraft.startingLevel,
      levelCourseCodes: existing?.levelCourseCodes ?? {},
      studentCounts: existing?.studentCounts ?? {},
    };

    setAcademicProgrammes((previous) =>
      existing
        ? previous.map((programme) =>
            programme.code === existing.code ? updatedMajor : programme,
          )
        : [...previous, updatedMajor],
    );
    setEditingMajorCode(null);
    setMajorDraft(null);
    onNotify(`${name} (${code}) saved.`, "success");
  };

  const deleteMajor = (programme: AcademicProgrammeRecord) => {
    const referenced = courses.some((course) => {
      const majorCodes = getCourseMajorCodes(course.programmes, course.universal);
      return course.universal || majorCodes.includes("ALL") || majorCodes.includes(programme.code);
    });
    if (referenced) {
      onNotify(
        `Cannot delete ${programme.name} because courses are associated with it. Remove those associations first.`,
        "error",
      );
      return;
    }
    setPendingMajorDelete(programme);
  };

  const confirmDeleteMajor = (programme: AcademicProgrammeRecord) => {
    setAcademicProgrammes((previous) =>
      previous.filter((item) => item.code !== programme.code),
    );
    onNotify(`${programme.name} (${programme.code}) deleted.`, "success");
  };

  const updateMajorPopulation = (code: string, level: AcademicLevel, value: number) => {
    setStudentPopulationRecords((previous) =>
      setProgrammeLevelPopulation(
        previous,
        academicYear,
        activeSemesterNum,
        code,
        level,
        value,
      ),
    );
    if (
      events.some(
        (event) =>
          event.semester === activeSemesterNum &&
          (event.major === code || event.majors?.some((major) => major === code)) &&
          (event.level === level || event.levels?.includes(level)),
      )
    ) {
      onNotify(
        "Population saved. Existing timetable sessions may need validation or regeneration.",
        "info",
      );
    }
  };

  const updateTrackPopulation = (track: ElectiveTrack, value: number) => {
    setStudentPopulationRecords((previous) =>
      setElectiveTrackPopulation(
        previous,
        academicYear,
        activeSemesterNum,
        track.major,
        track.name,
        value,
      ),
    );
    if (
      events.some(
        (event) =>
          event.semester === activeSemesterNum && event.electiveTracks?.includes(track.name),
      )
    ) {
      onNotify(
        "Elective population saved. Existing timetable sessions may need validation or regeneration.",
        "info",
      );
    }
  };

  if (!isOpen) return null;
  const getMajorPopulation = (programme: AcademicProgrammeRecord, level: AcademicLevel) =>
    getProgrammeLevelPopulation(
      studentPopulationRecords,
      academicYear,
      activeSemesterNum,
      programme.code,
      level,
      programme.studentCounts[level] ?? 0,
    );
  const getTrackPopulation = (track: ElectiveTrack) =>
    getElectiveTrackPopulation(
      studentPopulationRecords,
      academicYear,
      activeSemesterNum,
      track.major,
      track.name,
    ) ?? 0;
  const populationProgrammes = academicProgrammes.filter((programme) =>
    programme.levels.includes(populationLevel),
  );
  const populationLevelTotal = populationProgrammes.reduce(
    (total, programme) => total + getMajorPopulation(programme, populationLevel),
    0,
  );
  const populationTracks = electiveTracks.filter((track) =>
    (activeSemesterNum === 1 ? track.semester1 : track.semester2).length > 0,
  );
  const electivePopulationTotal = populationTracks.reduce(
    (total, track) =>
      total +
      (getElectiveTrackPopulation(
        studentPopulationRecords,
        academicYear,
        activeSemesterNum,
        track.major,
        track.name,
      ) ?? 0),
    0,
  );

  const getCourseLevels = (course: CourseData): AcademicLevel[] => {
    const levels = getCourseLevelsFromData(course).filter((level): level is AcademicLevel =>
      ALL_ACADEMIC_LEVELS.includes(level as AcademicLevel),
    );
    return levels.length > 0 ? levels : [inferCourseLevel(course.code)];
  };

  const isCohort2SummerPhase = activeSemesterNum === 2 && cohortTwoEnabled && !cohortOneEnabled;

  // Filter courses by active semester and level:
  // In Semester 2 (Jan-May), Cohort 1 takes Sem 2 courses while Cohort 2 (Jan intake) takes Sem 1 courses.
  // In Cohort 2 Summer (Cohort 1 disabled), Cohort 2 takes Sem 2 courses.
  const levelCourses = courses.filter((c) => {
    const courseLevels = getCourseLevels(c);
    if (selectedLevel !== "All" && !courseLevels.includes(selectedLevel)) return false;

    const courseSem = c.semester ?? activeSemesterNum;
    if (
      activeSemesterNum === 2 &&
      !isCohort2SummerPhase &&
      courseLevels.includes("100") &&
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

  const getCourseElectiveTracks = (course: CourseData, majors: Programme[]): string[] => {
    const courseCode = course.code.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const semesterCodes = (track: ElectiveTrack) =>
      activeSemesterNum === 1 ? track.semester1 : track.semester2;
    const matchingTracks = electiveTracks
      .filter(
        (track) =>
          majors.includes(track.major) &&
          semesterCodes(track).some((code) =>
            courseCode.includes(code.toUpperCase().replace(/[^A-Z0-9]/g, "")),
          ),
      )
      .map((track) => track.name);

    if (course.electiveTrack && !matchingTracks.includes(course.electiveTrack)) {
      matchingTracks.push(course.electiveTrack);
    }

    return matchingTracks;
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
  const handleExecuteAutoGenerate = (replacementConfirmed = false) => {
    const coursesToSchedule = levelCourses.filter((c) => selectedCourseCodes[c.code]);

    if (coursesToSchedule.length === 0) {
      onNotify("Please select at least one course to schedule.", "error");
      return;
    }

    const replacementScope = {
      semester: activeSemesterNum,
      selectedCourseCodes: coursesToSchedule.map((course) => course.code),
      selectedLevel,
      selectedCohort,
      replaceExisting,
    };
    const sharedCohortEvent = findSharedCohortEvent(events, replacementScope);
    if (sharedCohortEvent) {
      onNotify(
        `Cannot replace only ${selectedCohort} for ${sharedCohortEvent.code} because its existing session serves both cohorts. Choose Both cohorts or deselect this course.`,
        "error",
      );
      return;
    }

    const replacedSessionCount = replaceExisting
      ? events.length - preserveEventsOutsideReplacementScope(events, replacementScope).length
      : 0;
    if (replacedSessionCount > 0 && !replacementConfirmed) {
      setReplacementConfirmationOpen(true);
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

    const baseEvents = preserveEventsOutsideReplacementScope(events, replacementScope);
    const baseActiveEvents = baseEvents.filter((ev) => ev.semester === activeSemesterNum);

    let generatedEvents: TimetableEvent[] = [];

    // Helper: is slot available for room, faculty, and major+level+cohort+group
    const isSlotAvailable = (
      day: number,
      slot: number,
      span: number,
      roomCode: string,
      facultyNames: string[],
      level: AcademicLevel,
      levels: AcademicLevel[],
      unitMajors: Programme[],
      cohort: IntakeCohort,
      group: "Group A" | "Group B" | "All",
      courseElectiveTracks: string[],
      isCourseElective: boolean,
    ) => {
      if (slot + span > totalSlotsPerDay) return false;

      const allActive =
        baseActiveEvents.length > 0 ? [...baseActiveEvents, ...generatedEvents] : generatedEvents;

      for (let s = slot; s < slot + span; s++) {
        // 0. Lecturer unavailability check (days/slots they cannot attend)
        const unavailableLecturer = facultyNames.some((facultyName) => {
          const targetLecturer = faculty.find(
            (f) => f.name.trim().toLowerCase() === facultyName.trim().toLowerCase(),
          );
          return targetLecturer?.unavailability.some((u) => u.day === day && u.slot === s);
        });
        if (unavailableLecturer) {
          return false;
        }

        const exceedsTeachingLoad = facultyNames.some((facultyName) => {
          const targetLecturer = faculty.find(
            (member) => member.name.trim().toLowerCase() === facultyName.trim().toLowerCase(),
          );
          if (!targetLecturer || targetLecturer.loadHours <= 0) return false;
          const assignedHours = allActive
            .filter((event) =>
              event.person
                .split(/[;,]/)
                .some(
                  (name) =>
                    name.trim().toLowerCase() === facultyName.trim().toLowerCase(),
                ),
            )
            .reduce((total, event) => total + (event.span || 1), 0);
          return assignedHours + span > targetLecturer.loadHours;
        });
        if (exceedsTeachingLoad) return false;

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
          const eventLecturers = ev.person
            .split(/[;,]/)
            .map((name) => name.trim().toLowerCase())
            .filter(Boolean);
          if (
            facultyNames.some(
              (facultyName) =>
                facultyName.trim().toLowerCase() !== "unassigned" &&
                eventLecturers.includes(facultyName.trim().toLowerCase()),
            )
          ) {
            return true;
          }

          const candidate: TimetableEvent = {
            id: "",
            code: "",
            title: isCourseElective ? "(Elective)" : "",
            isCore: !isCourseElective,
            person: facultyNames.join("; "),
            room: "",
            day,
            start: s,
            span: 1,
            major: unitMajors[0] || "CS",
            majors: unitMajors,
            level,
            levels,
            semester: activeSemesterNum,
            group,
            cohort,
            type: "Lecture",
            electiveTracks: courseElectiveTracks,
          };
          if (
            eventsConflictForStudent(
              candidate,
              ev,
              courseElectiveTracks,
              getElectiveTracksForEvent(ev, electiveTracks),
            )
          ) {
            return true;
          }

          return false;
        });

        if (hasConflict) return false;
      }

      return true;
    };

    const parseCourseMajors = (c: CourseData): Programme[] => {
      const courseLevels = getCourseLevels(c);
      const availableCodes = [
        ...new Set(
          academicProgrammes
            .filter((programme) =>
              courseLevels.some((level) => programme.levels.includes(level)),
            )
            .map((programme) => programme.code),
        ),
      ];
      if (c.electiveMajor && !c.universal && !c.programmes?.trim()) return [c.electiveMajor];
      if (c.universal || !c.programmes?.trim()) return availableCodes;
      const majorCodes = [
        ...new Set(
          courseLevels.flatMap((level) =>
            getCourseMajorCodes(c.programmes, c.universal, level),
          ),
        ),
      ];
      if (majorCodes.includes("ALL")) return availableCodes;
      const selected = majorCodes.filter((code) => availableCodes.includes(code));
      return selected.length > 0 ? selected : [c.electiveMajor || "CS"];
    };

    const getMajorCoursePopulation = (
      course: CourseData,
      major: Programme,
      level: AcademicLevel,
    ) => {
      const trackNames = getCourseElectiveTracks(course, [major]);
      const isElective =
        course.isCore === false ||
        trackNames.length > 0 ||
        /\(Elective\)/i.test(course.title);
      if (isElective) {
        const matchingTracks = electiveTracks.filter(
          (track) => track.major === major && trackNames.includes(track.name),
        );
        return matchingTracks.reduce((total, track) => total + getTrackPopulation(track), 0);
      }

      const programme = academicProgrammes.find(
        (candidate) => candidate.code === major && candidate.levels.includes(level),
      );
      return programme ? getMajorPopulation(programme, level) : 0;
    };

    const getCourseEnrollment = (course: CourseData, majors: Programme[]) => {
      const courseLevels = getCourseLevels(course);
      const trackNames = getCourseElectiveTracks(course, majors);
      const isElective =
        course.isCore === false ||
        trackNames.length > 0 ||
        /\(Elective\)/i.test(course.title);
      if (isElective) {
        return majors.reduce(
          (total, major) => total + getMajorCoursePopulation(course, major, courseLevels[0]),
          0,
        );
      }
      return courseLevels.reduce(
        (total, level) =>
          total +
          majors.reduce(
            (levelTotal, major) =>
              levelTotal + getMajorCoursePopulation(course, major, level),
            0,
          ),
        0,
      );
    };

    const missingPopulationEntries = new Set<string>();
    coursesToSchedule.forEach((course) => {
      const levels = getCourseLevels(course);
      const majors = parseCourseMajors(course);
      const trackNames = getCourseElectiveTracks(course, majors);
      const isElective =
        course.isCore === false ||
        trackNames.length > 0 ||
        /\(Elective\)/i.test(course.title);

      if (isElective) {
        const matchingTracks = electiveTracks.filter(
          (track) => majors.includes(track.major) && trackNames.includes(track.name),
        );
        if (matchingTracks.length === 0) {
          missingPopulationEntries.add(`${course.code}: assign an elective track`);
        }
        matchingTracks.forEach((track) => {
          if (
            !hasElectiveTrackPopulation(
              studentPopulationRecords,
              academicYear,
              activeSemesterNum,
              track.major,
              track.name,
            )
          ) {
            missingPopulationEntries.add(`${track.name} (${track.major})`);
          }
        });
        return;
      }

      levels.forEach((level) => {
        majors.forEach((major) => {
          const programme = academicProgrammes.find(
            (candidate) => candidate.code === major && candidate.levels.includes(level),
          );
          if (
            programme &&
            !hasProgrammeLevelPopulation(
              studentPopulationRecords,
              academicYear,
              activeSemesterNum,
              major,
              level,
            )
          ) {
            missingPopulationEntries.add(`${major} Level ${level}`);
          }
        });
      });
    });
    if (missingPopulationEntries.size > 0) {
      const missing = [...missingPopulationEntries];
      onNotify(
        `Enter current-term student populations before generating: ${missing.slice(0, 5).join(", ")}${missing.length > 5 ? `, and ${missing.length - 5} more` : ""}.`,
        "error",
      );
      return;
    }

    const getCourseSessionSpans = (course: CourseData): number[] => {
      return deriveSessionDistribution(course.lectureHours + course.labHours);
    };

    let scheduledSessionCount = 0;
    let unscheduledSessions: { label: string; reason: "room" | "slot" }[] = [];
    const getCoursePressure = (course: CourseData) => {
      const majors = parseCourseMajors(course);
      const enrollment = getCourseEnrollment(course, majors);
      const roomOptions = availableRooms.filter(
        (room) =>
          room.capacity >= enrollment &&
          (course.labHours > 0 || room.type !== "Lab"),
      ).length;
      return {
        roomOptions,
        sessions: getCourseSessionSpans(course).length,
        enrollment,
      };
    };
    const constrainedCourseOrder = [...coursesToSchedule].sort((first, second) => {
      const firstPressure = getCoursePressure(first);
      const secondPressure = getCoursePressure(second);
      return (
        firstPressure.roomOptions - secondPressure.roomOptions ||
        secondPressure.sessions - firstPressure.sessions ||
        secondPressure.enrollment - firstPressure.enrollment
      );
    });
    const courseOrders = [constrainedCourseOrder, coursesToSchedule];
    for (const seed of [17, 31, 53, 79, 101, 127, 149, 173]) {
      const shuffledCourses = [...constrainedCourseOrder];
      let randomState = seed;
      for (let index = shuffledCourses.length - 1; index > 0; index--) {
        randomState = (randomState * 48271) % 2147483647;
        const swapIndex = randomState % (index + 1);
        [shuffledCourses[index], shuffledCourses[swapIndex]] = [
          shuffledCourses[swapIndex],
          shuffledCourses[index],
        ];
      }
      courseOrders.push(shuffledCourses);
    }

    let bestGeneratedEvents: TimetableEvent[] = [];
    let bestUnscheduledSessions: { label: string; reason: "room" | "slot" }[] = [];
    let bestScheduledSessionCount = 0;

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

    // Try deterministic course orderings and keep the most complete valid placement.
    for (const courseOrder of courseOrders) {
      generatedEvents = [];
      unscheduledSessions = [];
      scheduledSessionCount = 0;

      courseOrder.forEach((course) => {
        const courseLevels = getCourseLevels(course);
        const courseLevel = courseLevels[0];
        const targetMajors = parseCourseMajors(course);
        const courseElectiveTracks = getCourseElectiveTracks(course, targetMajors);
        const isCourseElective =
          course.isCore === false ||
          courseElectiveTracks.length > 0 ||
          /\(Elective\)/i.test(course.title);
        const defaultCourseFacultyNames = course.faculty
          .split(/[;,]/)
          .map((name) => name.trim())
          .filter((name) => name && name.toLowerCase() !== "unassigned");
        if (defaultCourseFacultyNames.length === 0) defaultCourseFacultyNames.push("Unassigned");

        const totalCourseStudents = getCourseEnrollment(course, targetMajors);
        const hasRoomForEntireClass = availableRooms.some(
          (room) => room.capacity >= totalCourseStudents,
        );
        const exceedsRoomCapacity =
          totalCourseStudents > maxClassCapacity || !hasRoomForEntireClass;

        const sectionUnits: {
          majors: Programme[];
          levels: AcademicLevel[];
          group: "Group A" | "Group B" | "All";
          estStudents: number;
        }[] = [];
        const wantsSplit = exceedsRoomCapacity;
        const groupCapacity = Math.min(
          maxClassCapacity,
          ...availableRooms.map((room) => room.capacity),
        );
        let groupingFailure = false;

        if (wantsSplit) {
          const majorEnrollments = targetMajors.map((major) => {
            const students = isCourseElective
              ? getMajorCoursePopulation(course, major, courseLevels[0])
              : courseLevels.reduce(
                  (total, level) => total + getMajorCoursePopulation(course, major, level),
                  0,
                );
            return {
              major,
              students,
            };
          });
          const groups = partitionMajorEnrollments(majorEnrollments, groupCapacity);
          if (groups) {
            sectionUnits.push({
              majors: groups.groupA.map((item) => item.major),
              levels: courseLevels,
              group: "Group A",
              estStudents: groups.enrollmentA,
            });
            sectionUnits.push({
              majors: groups.groupB.map((item) => item.major),
              levels: courseLevels,
              group: "Group B",
              estStudents: groups.enrollmentB,
            });
          } else {
            groupingFailure = true;
          }
        } else {
          sectionUnits.push({
            majors: targetMajors,
            levels: courseLevels,
            group: "All",
            estStudents: totalCourseStudents,
          });
        }

        if (groupingFailure) {
          unscheduledSessions.push({
            label: `${course.code}: no valid two-group split keeps each major together within ${groupCapacity} seats.`,
            reason: "room",
          });
          return;
        }

        // Determine sessions breakdown from sessionSplit / weeklySessionHours / totalHours
        const sessionSpans = getCourseSessionSpans(course);

        sectionUnits.forEach(({ majors: unitMajors, levels: unitLevels, group: grp, estStudents }, unitIdx) => {
          const unitLevel = unitLevels[0] || courseLevel;
          const courseCohort = resolveCourseCohort(course, unitLevel);
          const courseFacultyNames =
            grp === "All"
              ? defaultCourseFacultyNames
              : course.groupLecturers?.[grp]?.filter(Boolean) ?? [];
          const assignedFacultyNames =
            courseFacultyNames.length > 0 ? courseFacultyNames : defaultCourseFacultyNames;
          const capacitySuitableRooms = availableRooms
            .filter((room) => room.capacity >= estStudents)
            .sort((a, b) => a.capacity - b.capacity);

          let lastScheduledDay = -2;
          let scheduledHours = 0;

          sessionSpans.forEach((span) => {
            const sessionType =
              course.labHours > 0 && scheduledHours + span > course.lectureHours
                ? "Practical"
                : "Lecture";
            scheduledHours += span;
            const sessionCompatibleRooms = capacitySuitableRooms.filter((room) =>
              isRoomCompatibleWithCourse(room, course, sessionType),
            );
            const selectedRoomList =
              sessionType === "Practical"
                ? [
                    ...sessionCompatibleRooms.filter((room) => room.type === "Lab"),
                    ...sessionCompatibleRooms.filter((room) => room.type !== "Lab"),
                  ]
                : sessionCompatibleRooms.filter((room) => room.type !== "Lab");
            let placed = false;

            for (let slot = 0; slot <= totalSlotsPerDay - span; slot++) {
              for (const day of availableDays) {
                if (sessionSpans.length > 1 && Math.abs(day - lastScheduledDay) < 2) {
                  continue;
                }

                for (const room of selectedRoomList) {
                  if (
                    isSlotAvailable(
                      day,
                      slot,
                      span,
                      room.code,
                      assignedFacultyNames,
                      unitLevel,
                      unitLevels,
                      unitMajors,
                      courseCohort,
                      grp,
                      courseElectiveTracks,
                      isCourseElective,
                    )
                  ) {
                    generatedEvents.push({
                      id: `gen-${course.code}-${grp}-${unitIdx}-${day}-${slot}-${Date.now()}`,
                      code: course.code,
                      title:
                        grp !== "All" && unitMajors.length > 0
                          ? `${course.title} (${grp}: ${unitMajors.join(", ")})`
                          : course.title,
                      isCore:
                        !isCourseElective,
                      person: assignedFacultyNames.join("; "),
                      room: room.code,
                      day,
                      start: slot,
                      span,
                      major: unitMajors[0] || "CS",
                      majors: unitMajors,
                      level: unitLevel,
                      levels: unitLevels,
                      semester: activeSemesterNum,
                      group: grp,
                      cohort: courseCohort,
                      enrollment: estStudents,
                      electiveTracks:
                        courseElectiveTracks.length > 0 ? courseElectiveTracks : undefined,
                      type: sessionType,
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
              const label = `${course.code} (${grp}: ${unitMajors.join(",")})`;
              const roomIssue =
                capacitySuitableRooms.length === 0
                  ? `no room meets the ${estStudents}-seat capacity for ${sessionType.toLowerCase()}`
                  : `${capacitySuitableRooms.length} rooms meet capacity, but none are ${sessionType.toLowerCase()} rooms`;
              unscheduledSessions.push({
                label: selectedRoomList.length === 0 ? `${label}: ${roomIssue}` : label,
                reason: selectedRoomList.length === 0 ? "room" : "slot",
              });
            }
          });
        });
      });

      if (
        unscheduledSessions.length < bestUnscheduledSessions.length ||
        bestGeneratedEvents.length === 0
      ) {
        bestGeneratedEvents = [...generatedEvents];
        bestUnscheduledSessions = [...unscheduledSessions];
        bestScheduledSessionCount = scheduledSessionCount;
      }

      if (unscheduledSessions.length === 0) break;
    }

    generatedEvents = bestGeneratedEvents;
    unscheduledSessions = bestUnscheduledSessions;
    scheduledSessionCount = bestScheduledSessionCount;

    if (unscheduledSessions.length > 0) {
      const roomFailures = unscheduledSessions.filter(
        (session) => session.reason === "room",
      ).length;
      const slotFailures = unscheduledSessions.length - roomFailures;
      const roomExample = unscheduledSessions.find((session) => session.reason === "room");
      const slotExample = unscheduledSessions.find((session) => session.reason === "slot");
      const examples = [
        roomExample ? `Room issue: ${roomExample.label}` : "",
        slotExample ? `Time issue: ${slotExample.label}` : "",
      ]
        .filter(Boolean)
        .join(". ");
      onNotify(
        `No conflict-free timetable placement was found after ${courseOrders.length} course orderings: ${unscheduledSessions.length} sessions remain (${roomFailures} lack a suitable room; ${slotFailures} have no conflict-free time slot). ${examples}. This search result does not prove that no valid arrangement exists. No changes were saved.`,
        "error",
      );
      return;
    }

    // Update timetable events
    if (!setEvents([...baseEvents, ...generatedEvents])) return;

    onNotify(
      `Timetable Auto-Generated Successfully! Created ${scheduledSessionCount} conflict-free sessions across ${availableDays.length} days for ${currentSemester}.`,
      "success",
    );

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

        <div
          className="modal-body"
          style={{ display: "flex", flexDirection: "column", gap: "16px" }}
        >
          {/* Controls: Level and Cohort */}
          <div className="auto-gen-controls-grid">
            <div>
              <label className="filter-label">Assign Target Level:</label>
              <select
                value={selectedLevel}
                onChange={(e) => setSelectedLevel(e.target.value as AcademicLevel | "All")}
                className="modal-select-input"
              >
                <option value="All">All Levels (100–600)</option>
                <option value="100">Level 100 (First Year)</option>
                <option value="200">Level 200 (Second Year)</option>
                <option value="300">Level 300 (Third Year)</option>
                <option value="400">Level 400 (Final Year)</option>
                <option value="500">Level 500 (Masters Year 1)</option>
                <option value="600">Level 600 (Masters Year 2)</option>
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

            <div
              style={{
                display: "flex",
                flexDirection: "column",
                justifyContent: "flex-end",
                gap: "8px",
              }}
            >
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  fontSize: "12.5px",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={replaceExisting}
                  onChange={(e) => setReplaceExisting(e.target.checked)}
                />
                Replace existing sessions for selected courses in this level and cohort
              </label>
              <p className="auto-gen-room-capacity-note">
                Unselected courses and other cohorts are preserved. A session shared by both
                cohorts must be regenerated with Both selected.
              </p>
              <label
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  fontSize: "12.5px",
                  cursor: "pointer",
                }}
              >
                <input
                  type="checkbox"
                  checked={includeSaturdays}
                  onChange={(e) => setIncludeSaturdays(e.target.checked)}
                />
                Include Saturday sessions if needed
              </label>
            </div>
          </div>

          {/* Student counts by major and level */}
          <div className="auto-gen-capacity-panel">
            <div className="auto-gen-capacity-heading">
              <strong className="auto-gen-capacity-title">
                Student Enrollment by Major and Level
              </strong>
              <button type="button" className="spreadsheet-btn" onClick={startAddingMajor}>
                + Add Major
              </button>
            </div>
            <p className="auto-gen-room-capacity-note">
              Population entries are saved separately for {academicYear}, {currentSemester}, so
              changing semesters will not overwrite prior records. These are admin-maintained
              figures, not live SIS registrations. Legacy estimates are shown until you enter
              current-term values; generation requires explicit current-term population entries.
              Course enrollment is calculated from these populations.
            </p>
            <div className="auto-gen-population-toolbar">
              <div className="auto-gen-population-levels" aria-label="Enrollment level">
                {ALL_ACADEMIC_LEVELS.map((level) => (
                  <button
                    key={level}
                    type="button"
                    className={populationLevel === level ? "is-selected" : ""}
                    onClick={() => setPopulationLevel(level)}
                  >
                    {level === "500" || level === "600" ? `L${level} (MSc)` : `Level ${level}`}
                  </button>
                ))}
              </div>
              <strong className="auto-gen-population-total">
                Level {populationLevel} total: {populationLevelTotal}
              </strong>
              <label className="auto-gen-max-capacity">
                <span>Max Single-Class Capacity:</span>
                <input
                  type="number"
                  min={10}
                  max={500}
                  value={maxClassCapacity}
                  onChange={(e) =>
                    setMaxClassCapacity(
                      Math.max(10, Number(e.target.value) || largestLectureRoomCap),
                    )
                  }
                />
                <span className="auto-gen-room-capacity-note">
                  (Rooms max: {largestLectureRoomCap})
                </span>
              </label>
            </div>
            {populationProgrammes.length > 0 ? (
              <div className="auto-gen-major-grid">
                {populationProgrammes.map((programme) => {
                  const durationInfo = getProgrammeDurationInfo(programme);
                  return (
                    <div key={programme.code} className="auto-gen-population-card">
                      <div className="auto-gen-population-card-heading">
                        <span title={programme.name}>
                          <strong>{programme.code}</strong>
                          <small>
                            {programme.name} · {durationInfo.years}y / {durationInfo.totalSemesters}{" "}
                            sems
                          </small>
                        </span>
                      <button
                        type="button"
                        className="spreadsheet-btn"
                        aria-label={`Edit ${programme.name}`}
                        onClick={() => startEditingMajor(programme)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="spreadsheet-btn"
                        aria-label={`Delete ${programme.name}`}
                        onClick={() => deleteMajor(programme)}
                      >
                        Delete
                      </button>
                    </div>
                    <label className="auto-gen-major-field">
                      <span>Students in Level {populationLevel}</span>
                      <small>
                        {hasProgrammeLevelPopulation(
                          studentPopulationRecords,
                          academicYear,
                          activeSemesterNum,
                          programme.code,
                          populationLevel,
                        )
                          ? "Entered for this term"
                          : "Legacy estimate — confirm for this term"}
                      </small>
                      <input
                        type="number"
                        min={0}
                        value={
                          populationDrafts[`${programme.code}:${populationLevel}`] ??
                          String(getMajorPopulation(programme, populationLevel))
                        }
                        onChange={(e) =>
                          setPopulationDrafts((previous) => ({
                            ...previous,
                            [`${programme.code}:${populationLevel}`]: e.target.value,
                          }))
                        }
                        onBlur={(e) => {
                          const key = `${programme.code}:${populationLevel}`;
                          updateMajorPopulation(
                            programme.code,
                            populationLevel,
                            Number(e.target.value) || 0,
                          );
                          setPopulationDrafts((previous) => {
                            const next = { ...previous };
                            delete next[key];
                            return next;
                          });
                        }}
                      />
                    </label>
                  </div>
                  );
                })}
              </div>
            ) : (
              <p className="auto-gen-room-capacity-note">
                No majors are active at Level {populationLevel}. Add a major or edit its levels.
              </p>
            )}
            {populationTracks.length > 0 && (
              <div className="auto-gen-elective-populations">
                <div className="auto-gen-population-toolbar">
                  <strong className="auto-gen-population-total">
                    Elective track total: {electivePopulationTotal}
                  </strong>
                </div>
                <div className="auto-gen-major-grid">
                  {populationTracks.map((track) => {
                    const key = `${track.major}:${track.name}`;
                    const value =
                      electivePopulationDrafts[key] ?? String(getTrackPopulation(track));
                    return (
                      <label key={key} className="auto-gen-population-card">
                        <span className="auto-gen-major-field">
                          <span>{track.name}</span>
                          <small>
                            {hasElectiveTrackPopulation(
                              studentPopulationRecords,
                              academicYear,
                              activeSemesterNum,
                              track.major,
                              track.name,
                            )
                              ? `${track.major} - Entered for this term`
                              : `${track.major} - Set this term's population`}
                          </small>
                        </span>
                        <input
                          type="number"
                          min={0}
                          value={value}
                          onChange={(event) =>
                            setElectivePopulationDrafts((previous) => ({
                              ...previous,
                              [key]: event.target.value,
                            }))
                          }
                          onBlur={(event) => {
                            updateTrackPopulation(track, Number(event.target.value) || 0);
                            setElectivePopulationDrafts((previous) => {
                              const next = { ...previous };
                              delete next[key];
                              return next;
                            });
                          }}
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
            {majorDraft && (
              <div className="auto-gen-major-editor">
                <strong>{editingMajorCode === "__new__" ? "Add a Major" : "Edit Major"}</strong>
                <div className="auto-gen-major-form-grid">
                  <label>
                    <span>Major Code</span>
                    <input
                      value={majorDraft.code}
                      disabled={editingMajorCode !== "__new__"}
                      maxLength={6}
                      onChange={(e) =>
                        setMajorDraft((draft) =>
                          draft ? { ...draft, code: e.target.value.toUpperCase() } : draft,
                        )
                      }
                    />
                  </label>
                  <label>
                    <span>Major Name</span>
                    <input
                      value={majorDraft.name}
                      onChange={(e) =>
                        setMajorDraft((draft) =>
                          draft ? { ...draft, name: e.target.value } : draft,
                        )
                      }
                    />
                  </label>
                  <label>
                    <span>Degree Type</span>
                    <select
                      value={majorDraft.degreeType}
                      onChange={(e) => {
                        const nextType = e.target.value as ProgrammeDegreeType;
                        setMajorDraft((draft) => {
                          if (!draft) return draft;
                          if (editingMajorCode !== "__new__") {
                            return { ...draft, degreeType: nextType };
                          }
                          const nextLevels = getDefaultLevelsForDegreeType(nextType);
                          const isMasters = isMastersDegreeType(nextType);
                          return {
                            ...draft,
                            degreeType: nextType,
                            levels: nextLevels,
                            startingLevel: isMasters ? "500" : "100",
                            durationYears: isMasters ? 2 : 4,
                            semestersPerYear: 2,
                          };
                        });
                      }}
                    >
                      <option value="BBA">BBA</option>
                      <option value="BA">BA</option>
                      <option value="BSC">BSc</option>
                      <option value="MSC">MSc (Masters)</option>
                      <option value="MBA">MBA (Masters)</option>
                      <option value="MA">MA (Masters)</option>
                    </select>
                  </label>
                  <label>
                    <span>Department</span>
                    <input
                      value={majorDraft.department}
                      onChange={(e) =>
                        setMajorDraft((draft) =>
                          draft ? { ...draft, department: e.target.value } : draft,
                        )
                      }
                    />
                  </label>
                </div>
                <div className="auto-gen-major-form-grid">
                  <label>
                    <span>Duration (Years)</span>
                    <input
                      type="number"
                      min={1}
                      max={6}
                      value={majorDraft.durationYears}
                      onChange={(e) =>
                        setMajorDraft((draft) =>
                          draft
                            ? {
                                ...draft,
                                durationYears: Math.max(1, Math.min(6, Number(e.target.value) || 1)),
                              }
                            : draft,
                        )
                      }
                    />
                  </label>
                  <label>
                    <span>Semesters per Year</span>
                    <select
                      value={majorDraft.semestersPerYear}
                      onChange={(e) =>
                        setMajorDraft((draft) =>
                          draft ? { ...draft, semestersPerYear: Number(e.target.value) || 2 } : draft,
                        )
                      }
                    >
                      <option value={2}>2 Semesters / Year ({majorDraft.durationYears * 2} total)</option>
                      <option value={3}>3 Semesters / Year ({majorDraft.durationYears * 3} total)</option>
                    </select>
                  </label>
                </div>
                <fieldset className="auto-gen-major-levels">
                  <legend>Active levels</legend>
                  {ALL_ACADEMIC_LEVELS.map((level) => (
                    <label key={level}>
                      <input
                        type="checkbox"
                        checked={majorDraft.levels.includes(level)}
                        onChange={() =>
                          setMajorDraft((draft) => {
                            if (!draft) return draft;
                            const levels = draft.levels.includes(level)
                              ? draft.levels.filter((item) => item !== level)
                              : [...draft.levels, level];
                            return { ...draft, levels };
                          })
                        }
                      />
                      Level {level}
                    </label>
                  ))}
                </fieldset>
                <div className="auto-gen-major-form-grid">
                  <label>
                    <span>Academic Structure</span>
                    <select
                      value={majorDraft.structureMode}
                      onChange={(event) =>
                        setMajorDraft((draft) =>
                          draft
                            ? {
                                ...draft,
                                structureMode: event.target.value as "Repeat" | "Progressive",
                              }
                            : draft,
                        )
                      }
                    >
                      <option value="Repeat">Repeat structure across levels</option>
                      <option value="Progressive">Progressive structure by level</option>
                    </select>
                  </label>
                  <label>
                    <span>Starting Level</span>
                    <select
                      value={majorDraft.startingLevel}
                      onChange={(event) =>
                        setMajorDraft((draft) =>
                          draft
                            ? {
                                ...draft,
                                startingLevel: event.target.value as AcademicLevel,
                              }
                            : draft,
                        )
                      }
                    >
                      {ALL_ACADEMIC_LEVELS.map((level) => (
                        <option key={level} value={level}>
                          Level {level}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="auto-gen-major-editor-actions">
                  <button type="button" className="spreadsheet-btn" onClick={saveMajor}>
                    Save Major
                  </button>
                  <button
                    type="button"
                    className="spreadsheet-btn"
                    onClick={() => {
                      setMajorDraft(null);
                      setEditingMajorCode(null);
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Institutional Compliance Notice */}
          <div className="split-box" style={{ margin: 0, padding: "10px 14px" }}>
            <span className="split-badge-pill">AUTOMATED CONSTRAINTS</span>
            <span style={{ fontSize: "12px", color: "#333", marginLeft: "10px" }}>
              Zero room clashes &bull; Zero lecturer overlaps &bull; Weekly periods derive
              2/3/2+2/2+3/3+3 sessions &bull; Oversized courses preserve whole-major groups.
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
                Courses to Schedule for{" "}
                {selectedLevel === "All" ? "All Levels" : `Level ${selectedLevel}`} (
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
                levelCourses.map((c, index) => {
                  const isChecked = !!selectedCourseCodes[c.code];
                  const hours = c.lectureHours + c.labHours;
                  return (
                    <label
                      key={JSON.stringify([
                        c.code,
                        c.level,
                        c.semester,
                        c.cohort,
                        c.programmes,
                        c.title,
                        index,
                      ])}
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
                          {c.faculty} &bull; {c.department} &bull; {hours}h/wk &bull; enrollment from
                          current-term populations
                        </small>
                      </div>
                    </label>
                  );
                })
              ) : (
                <div
                  style={{
                    padding: "16px",
                    color: "#666",
                    textAlign: "center",
                    fontSize: "12.5px",
                  }}
                >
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
              onClick={() => handleExecuteAutoGenerate()}
            >
              Generate Timetable Now
            </button>
          </div>
        </div>
        {replacementConfirmationOpen && (
          <ActionConfirmModal
            title="Replace existing timetable sessions?"
            description={
              <p>
                Existing sessions for the selected courses, level, semester, and cohort will be
                removed before the new timetable is generated. Sessions outside that scope will be
                preserved.
              </p>
            }
            confirmationText="REPLACE"
            confirmLabel="Replace and generate"
            onCancel={() => setReplacementConfirmationOpen(false)}
            onConfirm={() => {
              setReplacementConfirmationOpen(false);
              handleExecuteAutoGenerate(true);
            }}
          />
        )}
        {pendingMajorDelete && (
          <ActionConfirmModal
            title="Delete academic programme?"
            description={
              <p>
                Delete <strong>{pendingMajorDelete.name}</strong> ({pendingMajorDelete.code}) from
                academic programmes?
              </p>
            }
            confirmationText={pendingMajorDelete.code}
            confirmLabel="Delete programme"
            onCancel={() => setPendingMajorDelete(null)}
            onConfirm={() => {
              const programme = pendingMajorDelete;
              setPendingMajorDelete(null);
              confirmDeleteMajor(programme);
            }}
          />
        )}
      </div>
    </div>,
    document.body,
  );
}
