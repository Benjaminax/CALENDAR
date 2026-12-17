import React, { useCallback, useState, useMemo, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import { toCanvas } from "html-to-image";
import readXlsxFile from "read-excel-file/browser";
import demoTimetableData from "./data/demo-timetable.json";
import CourseSpreadsheetManager, {
  CourseLevelSelector,
  CourseMajorSelector,
  FacultySearchPicker,
  getProgrammeListValue,
} from "./components/CourseSpreadsheetManager";
import TimetableAutoGeneratorModal from "./components/TimetableAutoGeneratorModal";
import AcademicRolloverModal from "./components/AcademicRolloverModal";
import SettingsSpreadsheetUploadCenter from "./components/SettingsSpreadsheetUploadCenter";
import RoomFacilityManager from "./components/RoomFacilityManager";
import ActionConfirmModal from "./components/ActionConfirmModal";
import { academicYearOptions } from "./lib/academicCalendar";
import {
  findCourseForTimetableEvent,
  getCourseLevels,
  getCourseMajorCodes,
  getCoursesForStudent,
  getTimetableEventMajorCodes,
} from "./lib/courseProgrammes";
import { repairDemoSchedule } from "./lib/demoScheduleRepair";
import { deriveSessionDistribution } from "./lib/sessionDistribution";
import { calculateCourseEnrollmentPlan } from "./lib/courseEnrollment";
import {
  approveTimetable,
  invalidateTimetableApproval,
  markLecturerConfirmed,
  requestTimetableRevision,
  type ApprovalAuditEntry,
  type ApprovalStatus,
  type RevisionRequest,
} from "./lib/approvalWorkflow";
import {
  ACADEMIC_PROGRAMMES,
  DEFAULT_ACADEMIC_PROGRAMME_RECORDS,
  type AcademicProgrammeRecord,
} from "./lib/academicProgrammes";
import type { StudentPopulationRecord } from "./lib/academicPopulations";
import {
  readSpreadsheetFile,
  parseCoursesFromSpreadsheetRows,
  parseLecturersFromSpreadsheetRows,
  parseRoomsFromSpreadsheetRows,
  formatUnavailabilityString,
} from "./lib/csvSpreadsheetUtils";
import {
  clearCloudSyncSession,
  fetchWorkspaceFromCloud,
  saveCollectionToCloud,
  subscribeAuthExpired,
  subscribeAutoSaveStatus,
  type AutoSaveStatus,
  type SpreadsheetHistoryEntry,
  type UploadedSpreadsheetsState,
} from "./lib/mongoSync";
import {
  DEFAULT_TIMING_TEMPLATE,
  computeTimingGrid,
  getActiveTimingGrid,
  getActiveTimeSlots,
  sanitizeTimingConfig,
  setActiveTimingTemplate,
  type ComputedTimingGrid,
  type TimingTemplateConfig,
} from "./lib/timingTemplate";
import { getNextClassOccurrence, GHANA_TIME_ZONE } from "./lib/nextClass";
import {
  computeSemesterEndDate,
  computeTeachingWeeksFromDates,
  DEFAULT_TEACHING_WEEKS,
  downloadTimetableICS,
  exportGoogleCalendarSchedule,
  resolveSemesterDateRange,
  type CalendarExportOptions,
} from "./lib/calendarExport";
import { generateTimetablePdfBlob, type VectorTimetablePdfData } from "./lib/timetablePdf";
import {
  eventsConflictForStudent,
  findTimetableScheduleConflict,
  getTimetableScheduleConflicts,
  getTimetableScheduleIntegrity,
  getElectiveTracksForEvent,
} from "./lib/timetableConflicts";
import {
  getPortalRoute,
  getPortalRouteForRole,
  getPortalRoutePath,
  getRequiredPortalRole,
  type PortalRoute,
} from "./lib/portalRoutes";
import { getClassRequiredCapacity, getLiveRoomStatuses } from "./lib/roomAvailability";
import {
  createGoogleTokenClientConfig,
  ensureGoogleGsiScript,
  getGoogleAuthPopupErrorMessage,
  getGoogleOAuth2,
  requestGoogleAccountSelection,
  type GoogleOAuth2Namespace,
} from "./lib/googleAuth";
import { sortFacultyForAdminReview } from "./lib/adminOverview";
import { getAssignedLecturers, getCourseLecturerForGroup } from "./lib/lecturerAssignments";

const AcademicCatalogueBrowser = React.lazy(() =>
  import("./components/AcademicCatalogueBrowser").then(({ AcademicCatalogueBrowser }) => ({
    default: AcademicCatalogueBrowser,
  })),
);

// ============================================================================
// Types & Domain Models
// ============================================================================

export type Role = "Student" | "Teacher" | "Admin";
type Status = "idle" | "loading";

export type Programme = string;
export type AcademicLevel = "100" | "200" | "300" | "400";
export type IntakeCohort = "Cohort 1 (Sept)" | "Cohort 2 (Jan)" | "Both";
type Level100Cohort = Exclude<IntakeCohort, "Both">;
export type StudentGroup = "Group A" | "Group B" | "All";

const level100CohortOptions: Level100Cohort[] = ["Cohort 1 (Sept)", "Cohort 2 (Jan)"];

export interface FacultyMember {
  id: string;
  name: string;
  department: string;
  email: string;
  confirmed: boolean;
  confirmedAt: string | null;
  adminApproved?: boolean;
  adminApprovedAt?: string | null;
  loadHours: number;
  coursesHandled?: string[];
  unavailability: { day: number; slot: number; reason: string }[];
  saturdayOptIn?: boolean;
  approvalStatus?: ApprovalStatus;
  revisionRequests?: RevisionRequest[];
  approvalAudit?: ApprovalAuditEntry[];
}

function ensureUniqueFacultyIds(faculty: FacultyMember[]): FacultyMember[] {
  const usedIds = new Set<string>();

  return faculty.map((member, index) => {
    const baseId = member.id.trim() || `faculty-${index + 1}`;
    let id = baseId;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `${baseId}-${suffix}`;
      suffix += 1;
    }
    usedIds.add(id);
    return id === member.id ? member : { ...member, id };
  });
}

function removeFacultyEmails(faculty: FacultyMember[]): FacultyMember[] {
  return faculty.map((member) => ({ ...member, email: "" }));
}

export interface TimetableEvent {
  id: string;
  code: string;
  title: string;
  person: string;
  room: string;
  day: number; // 0=Mon, 1=Tue, 2=Wed, 3=Thu, 4=Fri, 5=Sat
  start: number; // 0 to 8
  span: number; // 1, 2, or 3
  major: Programme | "ALL";
  majors?: Programme[];
  level: AcademicLevel;
  levels?: AcademicLevel[];
  semester: 1 | 2;
  group?: "Group A" | "Group B" | "All";
  cohort?: "Cohort 1 (Sept)" | "Cohort 2 (Jan)" | "Both";
  enrollment?: number;
  electiveTracks?: string[];
  isCore?: boolean;
  onlineMeeting?: boolean;
  type: "Lecture" | "Practical" | "Workshop" | "Tutorial";
}

export type TimetableEventsSetter = (action: React.SetStateAction<TimetableEvent[]>) => boolean;

export interface RoomFacility {
  code: string;
  building: string;
  capacity: number;
  type: "Lab" | "Lecture" | "Auditorium" | "Hall";
  specialized?: boolean;
  specializedFor?: string;
  assignmentCategory?: "General-purpose" | "Specialized";
  allowGeneralUse?: boolean;
  features: string;
  status: "Available" | "In use" | "Maintenance";
}

export interface CourseData {
  code: string;
  title: string;
  department: string;
  academicFaculty?: string;
  semester?: 1 | 2;
  isCore?: boolean;
  level?: string;
  levels?: AcademicLevel[];
  cohort?: string;
  universal?: boolean;
  programmes?: string;
  sections?: number;
  sessionSplit?: string;
  totalScheduledPeriods?: number;
  scheduled?: boolean;
  notes?: string;
  credits: number;
  lectureHours: number;
  labHours: number;
  weeklySessionHours?: number[];
  electiveTrack?: string;
  electiveMajor?: Programme;
  electiveSemester?: 1 | 2;
  roomRequirement?: string;
  groupLecturers?: Partial<Record<"Group A" | "Group B", string[]>>;
  enrollment: number;
  faculty: string;
  requiresSplit: boolean;
  groupAllocation?: string;
  examPaperStatus: "Draft" | "Submitted" | "Vetted by HOD" | "Approved for Printing";
  prerequisites?: string[];
}

export interface ExamEntry {
  id: string;
  code: string;
  title: string;
  date: string;
  time: string;
  venue: string;
  normalCapacity: number;
  socialDistancingCapacity: number; // 50% density rule
  invigilators: string[];
  studentDesk?: string;
  level: AcademicLevel;
  major: Programme | "ALL";
}

// ============================================================================
// Constants & University Baseline Data
// ============================================================================

const weekDays5 = ["Mon", "Tue", "Wed", "Thu", "Fri"];
const weekDays6 = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ONLINE_MEETING_ROOM = "Online Meeting";

export interface UpcomingEventItem {
  id: string;
  name: string;
  date: string;
  day: string;
  category: "Academic" | "Milestone" | "Exams" | "Holiday" | "Career";
  description?: string;
}

const initialUpcomingEvents: UpcomingEventItem[] = [
  {
    id: "evt-1",
    name: "Mid-Semester Examinations",
    date: "16 Mar 2026 - 20 Mar 2026",
    day: "Mon - Fri",
    category: "Exams",
    description: "Continuous assessment period across all academic departments.",
  },
  {
    id: "evt-2",
    name: "Course Add / Drop Revision Window",
    date: "27 Mar 2026",
    day: "Friday",
    category: "Academic",
    description: "Final deadline for elective changes and tutorial group confirmations.",
  },
  {
    id: "evt-3",
    name: "Faculty & Student Research Showcase",
    date: "10 Apr 2026",
    day: "Friday",
    category: "Milestone",
    description: "Interdisciplinary project exhibitions and technology demonstrations.",
  },
  {
    id: "evt-4",
    name: "Campus Career & Internship Fair",
    date: "24 Apr 2026",
    day: "Friday",
    category: "Career",
    description: "Annual industry networking with tech employers and hiring partners.",
  },
  {
    id: "evt-5",
    name: "Final Capstone Demonstrations",
    date: "08 May 2026",
    day: "Friday",
    category: "Milestone",
    description: "Level 400 thesis, hardware prototypes, and software presentations.",
  },
  {
    id: "evt-6",
    name: "End-of-Semester Examinations",
    date: "18 May 2026 - 29 May 2026",
    day: "Mon - Fri",
    category: "Exams",
    description: "Comprehensive main semester examination session.",
  },
];

const initialRooms: RoomFacility[] = [
  {
    code: "Computer Lab 1",
    building: "Computing Centre",
    capacity: 50,
    type: "Lab",
    features: "50 high-performance workstations, Dual 4K Projectors, UPS",
    status: "In use",
  },
  {
    code: "Computer Lab 2",
    building: "Computing Centre",
    capacity: 50,
    type: "Lab",
    features: "50 workstations, GPU Computing node, Dual Displays",
    status: "Available",
  },
  {
    code: "L1",
    building: "Lecture Block",
    capacity: 45,
    type: "Lecture",
    features: "45-seat lecture room, Projector, Whiteboard",
    status: "Available",
  },
  {
    code: "L2",
    building: "Lecture Block",
    capacity: 45,
    type: "Lecture",
    features: "45-seat lecture room, Projector, Whiteboard",
    status: "Available",
  },
  {
    code: "L3",
    building: "Lecture Block",
    capacity: 45,
    type: "Lecture",
    features: "45-seat lecture room, Projector, Audio system, Whiteboard",
    status: "In use",
  },
  {
    code: "L4",
    building: "Lecture Block",
    capacity: 45,
    type: "Lecture",
    features: "45-seat lecture room, Dual screens, Whiteboard, Hybrid mic",
    status: "In use",
  },
  {
    code: "L5",
    building: "Lecture Block",
    capacity: 45,
    type: "Lecture",
    features: "45-seat lecture room, Projector, Lapel mic, Tiered desks",
    status: "Available",
  },
  {
    code: "L6",
    building: "Lecture Block",
    capacity: 65,
    type: "Lecture",
    features: "65-seat tiered seating, Lecture capture recording",
    status: "In use",
  },
  {
    code: "L7",
    building: "Lecture Block",
    capacity: 45,
    type: "Lecture",
    features: "45-seat lecture room, Projector, Whiteboard",
    status: "Available",
  },
  {
    code: "L8",
    building: "Lecture Block",
    capacity: 45,
    type: "Lecture",
    features: "45-seat lecture room, Dual AV, Full room speakers",
    status: "In use",
  },
  {
    code: "L9",
    building: "Lecture Block",
    capacity: 45,
    type: "Lecture",
    features: "45-seat lecture room, Projector, Whiteboard",
    status: "Available",
  },
  {
    code: "L10",
    building: "Lecture Block",
    capacity: 45,
    type: "Lecture",
    features: "45-seat lecture room, Projector, AC",
    status: "In use",
  },
  {
    code: "L11",
    building: "Lecture Block",
    capacity: 45,
    type: "Lecture",
    features: "45-seat lecture room, Projector, Whiteboard, Movable seminar chairs",
    status: "Available",
  },
  {
    code: "L12",
    building: "Lecture Block",
    capacity: 65,
    type: "Lecture",
    features: "65-seat lecture room, Tiered seating, Lecture capture",
    status: "Available",
  },
  {
    code: "U2",
    building: "University Block",
    capacity: 50,
    type: "Lecture",
    features: "AV system, Whiteboard, Ergonomic desks",
    status: "In use",
  },
  {
    code: "U3",
    building: "University Block",
    capacity: 50,
    type: "Lecture",
    features: "AV system, Whiteboard",
    status: "Maintenance",
  },
  {
    code: "A1",
    building: "Main Academic Complex",
    capacity: 80,
    type: "Auditorium",
    features: "80 seats, Acoustic wall panels, Stage, Dual wireless microphones",
    status: "In use",
  },
  {
    code: "A2",
    building: "Main Academic Complex",
    capacity: 80,
    type: "Auditorium",
    features: "80 seats, Stage, Dual wireless microphones",
    status: "Available",
  },
  {
    code: "A3",
    building: "Main Academic Complex",
    capacity: 80,
    type: "Lecture",
    features: "80 seats, Tiered seating, HD streaming setup, Whiteboard",
    status: "Available",
  },
  {
    code: "Main Hall",
    building: "Central Campus",
    capacity: 350,
    type: "Hall",
    features: "350 seating, Central AV soundstage, Fully accessible",
    status: "Available",
  },
  {
    code: "Robotics Lab",
    building: "Engineering Block",
    capacity: 50,
    type: "Lab",
    features: "50 seats, Robotics workbenches, 3D printers, Oscilloscopes",
    status: "In use",
  },
  {
    code: "Embedded Systems Lab",
    building: "Engineering Block",
    capacity: 50,
    type: "Lab",
    features: "50 workstations, Embedded systems kits, Oscilloscopes",
    status: "Available",
  },
  {
    code: "Biomedical Lab",
    building: "Health Sciences Block",
    capacity: 40,
    type: "Lab",
    features: "40 seats, Biomedical instrumentation",
    status: "Available",
  },
  {
    code: "Data Science Lab",
    building: "Computing Centre",
    capacity: 30,
    type: "Lab",
    features: "30 workstations, Data analysis software",
    status: "Available",
  },
  {
    code: "Media Lab",
    building: "Media Centre",
    capacity: 20,
    type: "Lab",
    features: "20 workstations, Audio and video production equipment",
    status: "Available",
  },
];

// Baseline master timetable matching official Academic City sheet
const initialMasterEvents: TimetableEvent[] = [
  // Monday
  {
    id: "ev-1",
    code: "CS4134",
    title: "Human-Computer Interaction",
    person: "Kwesi Crankson",
    room: "Computer Lab 1",
    day: 0,
    start: 0,
    span: 3, // 08:00 - 11:20
    major: "CS",
    level: "400",
    semester: 2,
    group: "All",
    cohort: "Both",
    type: "Practical",
  },
  {
    id: "ev-2",
    code: "CW400",
    title: "Career Workshop",
    person: "Anna Tetteh",
    room: "A1",
    day: 0,
    start: 3,
    span: 2, // 11:30 - 13:40
    major: "CS",
    level: "400",
    semester: 2,
    group: "All",
    cohort: "Both",
    type: "Workshop",
  },
  {
    id: "ev-3",
    code: "AI3128/CS4232",
    title: "Machine Learning and Data Mining/Machine Learning (Practical Session)",
    person: "Dr. Peter Yamak",
    room: "U2",
    day: 0,
    start: 7,
    span: 2, // 16:10 - 18:20
    major: "CS",
    level: "400",
    semester: 2,
    group: "All",
    cohort: "Both",
    type: "Practical",
  },

  // Tuesday
  {
    id: "ev-4",
    code: "AI4136/CE/CS/IT4135",
    title: "Computer Security (Practical Session) - Group A",
    person: "Faculty Member 018",
    room: "Computer Lab 1",
    day: 1,
    start: 1,
    span: 2, // 09:10 - 11:20
    major: "CS",
    level: "400",
    semester: 2,
    group: "Group A",
    cohort: "Both",
    type: "Practical",
  },
  {
    id: "ev-5",
    code: "CS4134",
    title: "Human-Computer Interaction",
    person: "Kwesi Crankson",
    room: "L3",
    day: 1,
    start: 3,
    span: 2, // 11:30 - 13:40
    major: "CS",
    level: "400",
    semester: 2,
    group: "All",
    cohort: "Both",
    type: "Lecture",
  },
  {
    id: "ev-6",
    code: "CS4140",
    title: "Cryptography and Network Security",
    person: "Roland Mawuli Awuku",
    room: "L4",
    day: 1,
    start: 5,
    span: 2, // 13:50 - 16:00
    major: "CS",
    level: "400",
    semester: 2,
    group: "All",
    cohort: "Both",
    type: "Lecture",
  },
  {
    id: "ev-7",
    code: "RE2141/CS4129 (Elective)",
    title: "Artificial Intelligence and Robotics/Introduction to Robotics (Practical Session)",
    person: "Dr. Peter Yamak",
    room: "L6",
    day: 1,
    start: 7,
    span: 2, // 16:10 - 18:20
    major: "CS",
    level: "400",
    semester: 2,
    group: "All",
    cohort: "Both",
    type: "Practical",
  },

  // Wednesday
  {
    id: "ev-8",
    code: "AI4125/CS4138",
    title: "Computational Neural Networks/Neural Networks (Theory Session)",
    person: "Dr. Peter Yamak",
    room: "L8",
    day: 2,
    start: 0,
    span: 2, // 08:00 - 10:10
    major: "CS",
    level: "400",
    semester: 2,
    group: "Group B",
    cohort: "Both",
    type: "Lecture",
  },
  {
    id: "ev-9",
    code: "RE2141/CS4129 (Elective)",
    title: "Artificial Intelligence and Robotics/Introduction to Robotics (Theory Session)",
    person: "Dr. Peter Yamak",
    room: "A3",
    day: 2,
    start: 2,
    span: 1, // 10:20 - 11:20
    major: "CS",
    level: "400",
    semester: 2,
    group: "All",
    cohort: "Both",
    type: "Lecture",
  },
  {
    id: "ev-10",
    code: "CS4132",
    title: "Mobile Application Development",
    person: "Fredrick Boafo",
    room: "L5",
    day: 2,
    start: 3,
    span: 2, // 11:30 - 13:40
    major: "CS",
    level: "400",
    semester: 2,
    group: "All",
    cohort: "Both",
    type: "Lecture",
  },

  // Thursday
  {
    id: "ev-11",
    code: "AI/CS/IT4192",
    title: "Project Phase I",
    person: "Joseph Danso",
    room: "Computer Lab 2",
    day: 3,
    start: 0,
    span: 2, // 08:00 - 10:10
    major: "CS",
    level: "400",
    semester: 2,
    group: "All",
    cohort: "Both",
    type: "Practical",
  },
  {
    id: "ev-12",
    code: "CS4140",
    title: "Cryptography and Network Security",
    person: "Roland Mawuli Awuku",
    room: "L10",
    day: 3,
    start: 3,
    span: 2, // 11:30 - 13:40
    major: "CS",
    level: "400",
    semester: 2,
    group: "All",
    cohort: "Both",
    type: "Lecture",
  },
  {
    id: "ev-13",
    code: "AI4136/CE/CS/IT4135",
    title: "Computer Security (Theory Session) - Group A",
    person: "Faculty Member 018",
    room: "U3",
    day: 3,
    start: 5,
    span: 2, // 13:50 - 16:00
    major: "CS",
    level: "400",
    semester: 2,
    group: "Group A",
    cohort: "Both",
    type: "Lecture",
  },
  {
    id: "ev-14",
    code: "CS/IT4131",
    title: "Cloud Application (Elective)",
    person: "Prince Yanum",
    room: "U3",
    day: 3,
    start: 7,
    span: 2, // 16:10 - 18:20
    major: "CS",
    level: "400",
    semester: 2,
    group: "All",
    cohort: "Both",
    type: "Lecture",
  },

  // Friday
  {
    id: "ev-15",
    code: "CS4132",
    title: "Mobile Application Development",
    person: "Fredrick Boafo",
    room: "Computer Lab 1",
    day: 4,
    start: 1,
    span: 2, // 09:10 - 11:20
    major: "CS",
    level: "400",
    semester: 2,
    group: "All",
    cohort: "Both",
    type: "Practical",
  },
  {
    id: "ev-16",
    code: "AI4125/CS4138",
    title: "Computational Neural Networks/Neural Networks (Practical Session)",
    person: "Dr. Peter Yamak",
    room: "L10",
    day: 4,
    start: 3,
    span: 2, // 11:30 - 13:40
    major: "CS",
    level: "400",
    semester: 2,
    group: "Group B",
    cohort: "Both",
    type: "Practical",
  },
  {
    id: "ev-17",
    code: "CS/IT4131",
    title: "Cloud Application (Elective)",
    person: "Prince Yanum",
    room: "L11",
    day: 4,
    start: 5,
    span: 2, // 13:50 - 16:00
    major: "CS",
    level: "400",
    semester: 2,
    group: "All",
    cohort: "Both",
    type: "Lecture",
  },
];

const initialCourses: CourseData[] = [
  {
    code: "CS 201",
    title: "Object-Oriented Programming Fundamentals",
    department: "Computer Science",
    credits: 3,
    lectureHours: 2,
    labHours: 2,
    enrollment: 84, // >= 60 threshold
    faculty: "Joseph Danso",
    requiresSplit: true,
    groupAllocation: "Group A (CS - 44) & Group B (CE/IT - 40)",
    examPaperStatus: "Approved for Printing",
  },
  {
    code: "CS 4134",
    title: "Human-Computer Interaction",
    department: "Computer Science",
    credits: 3,
    lectureHours: 2,
    labHours: 2,
    enrollment: 52,
    faculty: "Kwesi Crankson",
    requiresSplit: false,
    groupAllocation: "Single Group",
    examPaperStatus: "Vetted by HOD",
  },
  {
    code: "AI 4125",
    title: "Computational Neural Networks",
    department: "Artificial Intelligence",
    credits: 4,
    lectureHours: 2,
    labHours: 2,
    enrollment: 78,
    faculty: "Dr. Peter Yamak",
    requiresSplit: true,
    groupAllocation: "Group A (AI - 42) & Group B (CS - 36)",
    examPaperStatus: "Submitted",
  },
  {
    code: "CS 4140",
    title: "Cryptography and Network Security",
    department: "Informatics",
    credits: 3,
    lectureHours: 3,
    labHours: 0,
    enrollment: 58,
    faculty: "Roland Mawuli Awuku",
    requiresSplit: false,
    groupAllocation: "Single Group",
    examPaperStatus: "Vetted by HOD",
  },
  {
    code: "CS 4132",
    title: "Mobile Application Development",
    department: "Informatics",
    credits: 3,
    lectureHours: 2,
    labHours: 2,
    enrollment: 56,
    faculty: "Fredrick Boafo",
    requiresSplit: false,
    groupAllocation: "Single Group",
    examPaperStatus: "Draft",
  },
  {
    code: "CS/IT 4131",
    title: "Cloud Application Development (Elective)",
    department: "Informatics",
    credits: 3,
    lectureHours: 2,
    labHours: 2,
    enrollment: 38,
    faculty: "Prince Yanum",
    requiresSplit: false,
    groupAllocation: "Single Group",
    examPaperStatus: "Approved for Printing",
    prerequisites: ["CS 301"],
  },
  {
    code: "AI 412",
    title: "Artificial Intelligence and Robotics (Elective)",
    department: "Artificial Intelligence",
    credits: 3,
    lectureHours: 2,
    labHours: 2,
    enrollment: 34,
    faculty: "Dr. Peter Yamak",
    requiresSplit: false,
    groupAllocation: "Single Group",
    examPaperStatus: "Approved for Printing",
    prerequisites: ["CS 201", "MATH 201"],
  },
  {
    code: "CS 425",
    title: "Distributed Systems & Cloud Computing (Elective)",
    department: "Computer Science",
    credits: 3,
    lectureHours: 3,
    labHours: 0,
    enrollment: 28,
    faculty: "Dr. E. Adjei",
    requiresSplit: false,
    groupAllocation: "Single Group",
    examPaperStatus: "Draft",
    prerequisites: ["CS 310"], // Kofi has not taken CS310
  },
];

type ScheduleSuggestion = {
  day: number;
  slot: number;
  roomCode: string;
};

function getScheduleSuggestionKey(suggestion: ScheduleSuggestion) {
  return JSON.stringify([suggestion.day, suggestion.slot, suggestion.roomCode]);
}

function getScheduleSuggestionTimeLabel(suggestion: ScheduleSuggestion, span = 1) {
  const timeSlots = getActiveTimeSlots();
  const endSlot = Math.min(suggestion.slot + Math.max(1, span) - 1, timeSlots.length - 1);
  const startTime = timeSlots[suggestion.slot]?.split(" - ")[0] ?? "";
  const endTime = timeSlots[endSlot]?.split(" - ")[1] ?? "";
  const periods =
    endSlot === suggestion.slot
      ? `P${suggestion.slot + 1}`
      : `P${suggestion.slot + 1}-P${endSlot + 1}`;
  return `${periods} (${startTime} - ${endTime})`;
}

function getScheduleSuggestionLabel(
  suggestion: ScheduleSuggestion,
  rooms: RoomFacility[],
  span = 1,
) {
  const room = rooms.find((item) => item.code === suggestion.roomCode);
  const roomLabel = room
    ? `${room.code} · ${room.capacity} seats`
    : `${suggestion.roomCode} · Virtual`;
  return `${weekDays6[suggestion.day]} · ${getScheduleSuggestionTimeLabel(suggestion, span)} · ${roomLabel}`;
}

function normalizeCourseIdentifier(value: string) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function HighlightedCourseName({ name, query }: { name: string; query: string }) {
  const search = query.trim().toLowerCase();
  if (!search) return <>{name}</>;

  const lowerName = name.toLowerCase();
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  let matchIndex = lowerName.indexOf(search, cursor);

  while (matchIndex !== -1) {
    parts.push(name.slice(cursor, matchIndex));
    parts.push(
      <mark className="course-search-highlight" key={`match-${matchIndex}`}>
        {name.slice(matchIndex, matchIndex + search.length)}
      </mark>,
    );
    cursor = matchIndex + search.length;
    matchIndex = lowerName.indexOf(search, cursor);
  }

  parts.push(name.slice(cursor));
  return <>{parts}</>;
}

function getCourseWeeklySessions(course: CourseData) {
  return (
    course.weeklySessionHours ?? [course.lectureHours, course.labHours].filter((hours) => hours > 0)
  );
}

function eventMatchesCourse(event: TimetableEvent, course: CourseData) {
  const eventCode = normalizeCourseIdentifier(event.code);
  const courseCode = normalizeCourseIdentifier(course.code);
  if (courseCode.length >= 6 && eventCode.includes(courseCode)) return true;

  const eventTitle = normalizeCourseIdentifier(event.title);
  const courseTitle = normalizeCourseIdentifier(course.title.replace(/\s*\(Elective\)/i, ""));
  return courseTitle.length >= 6 && eventTitle.includes(courseTitle);
}

function getElectiveCourseForEvent(event: TimetableEvent, courses: CourseData[]) {
  return courses.find(
    (course) => /\(Elective\)/i.test(course.title) && eventMatchesCourse(event, course),
  );
}

function findCourseForEvent(event: TimetableEvent, courses: CourseData[]) {
  const eventCode = normalizeCourseIdentifier(event.code);
  return courses.find((course) => {
    const courseCode = normalizeCourseIdentifier(course.code);
    return courseCode.length >= 6 && (eventCode === courseCode || eventCode.includes(courseCode));
  });
}

function getAssignedGroupForMajor(
  course: CourseData,
  major: Programme,
): Exclude<StudentGroup, "All"> | undefined {
  if (!course.requiresSplit) return undefined;

  const allocations = course.groupAllocation?.match(/Group [AB] \([^)]*\)/g) ?? [];
  let hasInterMajorAllocation = false;

  for (const allocation of allocations) {
    const match = allocation.match(/^Group ([AB]) \(([^)]*)\)$/);
    if (!match) continue;

    const allocationLabel = match[2].split(" - ")[0].trim();
    if (allocationLabel.toLowerCase() === "inter-major") {
      hasInterMajorAllocation = true;
      continue;
    }

    if (
      allocationLabel
        .split(/[\/,]/)
        .map((allocatedMajor) => allocatedMajor.trim().toUpperCase())
        .includes(major)
    ) {
      return match[1] === "A" ? "Group A" : "Group B";
    }
  }

  return hasInterMajorAllocation ? "Group B" : undefined;
}

function getAvailableScheduleSuggestions({
  event,
  events,
  rooms,
  courses,
  facultyMember,
  facultyMembers,
  days,
  capacityOverride,
  includeOnline = true,
  electiveTracks = initialElectiveTracks,
}: {
  event: TimetableEvent;
  events: TimetableEvent[];
  rooms: RoomFacility[];
  courses: CourseData[];
  facultyMember?: FacultyMember;
  facultyMembers?: FacultyMember[];
  days: number[];
  capacityOverride?: number;
  includeOnline?: boolean;
  electiveTracks?: ElectiveTrack[];
}): ScheduleSuggestion[] {
  const span = event.span || 1;
  const requiredCapacity = capacityOverride ?? getClassRequiredCapacity(event, courses);
  const suitableRooms = rooms.filter((room) => {
    if (room.status === "Maintenance" || room.capacity < requiredCapacity) return false;
    if (event.type === "Practical") {
      return room.type === "Lab";
    }
    return room.type !== "Lab";
  });
  const suggestions: ScheduleSuggestion[] = [];

  const timeSlots = getActiveTimeSlots();
  for (const day of days) {
    for (let slot = 0; slot + span <= timeSlots.length; slot++) {
      const end = slot + span;
      const eventFaculty = facultyMembers?.filter((member) =>
        eventIncludesLecturer(event, member.name),
      );
      const checkingFaculty = eventFaculty?.length
        ? eventFaculty
        : facultyMember
          ? [facultyMember]
          : [];
      const unavailable = checkingFaculty.some((member) =>
        member.unavailability.some(
          (block) => block.day === day && block.slot >= slot && block.slot < end,
        ),
      );
      if (unavailable) continue;

      const hasLecturerConflict =
        Boolean(event.person) &&
        events.some(
          (other) =>
            other.id !== event.id &&
            eventsShareLecturer(other, event) &&
            other.day === day &&
            Math.max(other.start, slot) < Math.min(other.start + (other.span || 1), end),
        );
      if (hasLecturerConflict) continue;

      const hasStudentConflict = events.some(
        (other) =>
          other.id !== event.id &&
          eventsConflictForStudent(
            { ...event, day, start: slot },
            other,
            getElectiveTracksForEvent(event, electiveTracks),
            getElectiveTracksForEvent(other, electiveTracks),
          ),
      );
      if (hasStudentConflict) continue;

      for (const room of suitableRooms) {
        const hasRoomConflict = events.some(
          (other) =>
            other.id !== event.id &&
            !other.onlineMeeting &&
            other.day === day &&
            other.room === room.code &&
            Math.max(other.start, slot) < Math.min(other.start + (other.span || 1), end),
        );
        if (!hasRoomConflict) suggestions.push({ day, slot, roomCode: room.code });
      }

      if (includeOnline) suggestions.push({ day, slot, roomCode: ONLINE_MEETING_ROOM });
    }
  }

  return suggestions;
}

const initialExams: ExamEntry[] = [
  {
    id: "ex-1",
    code: "CS 4134",
    title: "Human-Computer Interaction",
    date: "03 MAR 2026",
    time: "09:00 – 11:00",
    venue: "Main Hall",
    normalCapacity: 350,
    socialDistancingCapacity: 175,
    invigilators: ["Kwesi Crankson", "Anna Tetteh"],
    studentDesk: "Desk 118",
    level: "400",
    major: "CS",
  },
  {
    id: "ex-2",
    code: "CS 4140",
    title: "Cryptography and Network Security",
    date: "05 MAR 2026",
    time: "13:00 – 15:00",
    venue: "Robotics Lab",
    normalCapacity: 50,
    socialDistancingCapacity: 25,
    invigilators: ["Roland Mawuli Awuku", "Joseph Danso"],
    studentDesk: "Desk 42",
    level: "400",
    major: "CS",
  },
  {
    id: "ex-3",
    code: "AI 4125",
    title: "Computational Neural Networks",
    date: "10 MAR 2026",
    time: "09:00 – 11:00",
    venue: "Main Hall",
    normalCapacity: 350,
    socialDistancingCapacity: 175,
    invigilators: ["Dr. Peter Yamak", "Faculty Member 018"],
    studentDesk: "Desk 204",
    level: "400",
    major: "CS",
  },
  {
    id: "ex-4",
    code: "CS 4132",
    title: "Mobile Application Development",
    date: "13 MAR 2026",
    time: "13:00 – 15:00",
    venue: "A1 Auditorium",
    normalCapacity: 80,
    socialDistancingCapacity: 40,
    invigilators: ["Fredrick Boafo", "Prince Yanum"],
    studentDesk: "Desk 76",
    level: "400",
    major: "CS",
  },
];

// Demo accounts for rapid login
type DemoAccount = {
  role: Role;
  name: string;
  email: string;
  detail: string;
  major?: Programme;
  level?: AcademicLevel;
  track?: string;
  electives?: string[];
  gpa?: number;
  creditsEarned?: number;
  totalCredits?: number;
  progressionStatus?: string;
};

export type ElectiveTrack = {
  name: string;
  major: Programme;
  semester1: string[];
  semester2: string[];
};

const initialElectiveTracks: ElectiveTrack[] = [
  {
    name: "Data Processing and Networks",
    major: "CS",
    semester1: ["CS 4140", "CS 4138"],
    semester2: ["CS 4237", "CS 4239"],
  },
  {
    name: "Modern Computing and Programming",
    major: "CS",
    semester1: ["CS 4137", "CS 4139"],
    semester2: ["CS 4235", "CS 4236"],
  },
  {
    name: "Advanced and Emerging Technologies",
    major: "CS",
    semester1: ["CS 4144", "CS 4129"],
    semester2: ["CS 4231", "CS 4232"],
  },
  {
    name: "Computational Sciences and Data Analytics",
    major: "CS",
    semester1: ["CS 4130", "CS 4131"],
    semester2: ["CS 4231", "CS 4232"],
  },
];

function getStudentScheduleConflict(
  first: TimetableEvent,
  second: TimetableEvent,
  electiveTracks: ElectiveTrack[],
) {
  return eventsConflictForStudent(
    first,
    second,
    getElectiveTracksForEvent(first, electiveTracks),
    getElectiveTracksForEvent(second, electiveTracks),
  );
}

const createElectiveTrackOption = "__create_new_elective_track__";

const trackElectiveCatalog = [
  { code: "CS 4140", title: "Cryptography and Network Security", faculty: "Roland Mawuli Awuku" },
  { code: "CS 4138", title: "Neural Networks", faculty: "Dr. Peter Yamak" },
  { code: "CS 4237", title: "Data Mining and Warehousing", faculty: "Dr. E. Adjei" },
  { code: "CS 4239", title: "TCP/IP Design and Implementation", faculty: "Roland Mawuli Awuku" },
  { code: "CS 4137", title: "E-Business", faculty: "Prince Yanum" },
  { code: "CS 4139", title: "Programming in ASP.NET", faculty: "Joseph Danso" },
  { code: "CS 4235", title: "Advanced Java Programming", faculty: "Joseph Danso" },
  { code: "CS 4236", title: "Cloud Computing", faculty: "Prince Yanum" },
  { code: "CS 4144", title: "Embedded Systems", faculty: "Dr. K. Mensah" },
  { code: "CS 4129", title: "Introduction to Robotics", faculty: "Dr. Peter Yamak" },
  { code: "CS 4231", title: "Internet of Things (IoT)", faculty: "Dr. K. Mensah" },
  { code: "CS 4232", title: "Machine Learning", faculty: "Dr. Peter Yamak" },
  { code: "CS 4130", title: "Business Intelligence", faculty: "Dr. E. Adjei" },
  { code: "CS 4131", title: "Cloud Application", faculty: "Prince Yanum" },
];

const initialTrackElectiveCourses: CourseData[] = trackElectiveCatalog.map((course) => ({
  ...course,
  title: `${course.title} (Elective)`,
  department: "Computer Science",
  credits: 3,
  lectureHours: 2,
  labHours: 0,
  enrollment: 32,
  requiresSplit: false,
  groupAllocation: "Single Group",
  examPaperStatus: "Draft",
}));

function getTrackElectiveEvents(
  track: ElectiveTrack,
  electiveCourses: CourseData[],
  tracks: ElectiveTrack[],
  existingEvents: TimetableEvent[],
  rooms: RoomFacility[] = initialRooms,
): { events: TimetableEvent[]; unscheduledCourseCodes: string[] } {
  type ScheduleGroup = {
    code: string;
    semester: 1 | 2;
    major: Programme;
    course: CourseData;
    tracks: Set<string>;
    trackIndex: number;
    courseIndex: number;
  };
  type ScheduledBlock = {
    group: ScheduleGroup;
    sessionIndex: number;
    day: number;
    start: number;
    span: number;
    room: string;
  };

  const scheduleGroups = new Map<string, ScheduleGroup>();
  tracks.forEach((electiveTrack, trackIndex) => {
    ([1, 2] as const).forEach((semester) => {
      const courseCodes = semester === 1 ? electiveTrack.semester1 : electiveTrack.semester2;
      courseCodes.forEach((code, courseIndex) => {
        const course = electiveCourses.find(
          (item) =>
            normalizeCourseIdentifier(item.code) === normalizeCourseIdentifier(code) &&
            (item.electiveTrack === undefined || item.electiveTrack === electiveTrack.name),
        );
        if (!course) return;

        const key = `${electiveTrack.major}-${semester}-${normalizeCourseIdentifier(code)}`;
        const existingGroup = scheduleGroups.get(key);
        if (existingGroup) {
          existingGroup.tracks.add(electiveTrack.name);
        } else {
          scheduleGroups.set(key, {
            code,
            semester,
            major: electiveTrack.major,
            course,
            tracks: new Set([electiveTrack.name]),
            trackIndex,
            courseIndex,
          });
        }
      });
    });
  });

  const matchingCourses = [...initialCourses, ...electiveCourses];
  const fallbackCoreEvents = getConflictFreeTrackCoreEvents(existingEvents, tracks, rooms);
  const coreEvents = [...existingEvents, ...fallbackCoreEvents].filter(
    (event) => getElectiveCourseForEvent(event, matchingCourses) === undefined,
  );
  const lectureRooms = rooms.filter((room) => room.type !== "Lab" && room.status !== "Maintenance");
  const scheduledBlocks: ScheduledBlock[] = [];
  const unscheduledCourseCodes = new Set<string>();

  const overlaps = (day: number, start: number, span: number, event: TimetableEvent) =>
    event.day === day &&
    Math.max(start, event.start) < Math.min(start + span, event.start + (event.span || 1));

  const timeSlots = getActiveTimeSlots();
  for (const [groupIndex, group] of Array.from(scheduleGroups.values()).entries()) {
    const sessions = getCourseWeeklySessions(group.course);
    for (const [sessionIndex, span] of sessions.entries()) {
      const maxStart = timeSlots.length - span;
      if (span < 1 || maxStart < 0 || lectureRooms.length === 0) {
        unscheduledCourseCodes.add(`${group.code} · Semester ${group.semester}`);
        continue;
      }

      const baseDay = group.trackIndex % 3;
      const preferredDay = (baseDay + group.courseIndex * 2 + sessionIndex) % 5;
      const preferredStart = Math.min(
        5 + ((group.trackIndex + group.courseIndex + sessionIndex) % 3),
        maxStart,
      );
      let placement: ScheduledBlock | undefined;

      for (let dayOffset = 0; dayOffset < 5 && !placement; dayOffset++) {
        const day = (preferredDay + dayOffset) % 5;
        for (let startOffset = 0; startOffset <= maxStart && !placement; startOffset++) {
          const start = (preferredStart + startOffset) % (maxStart + 1);
          if (scheduledBlocks.some((block) => block.group === group && block.day === day)) {
            continue;
          }

          const electiveEvent: TimetableEvent = {
            id: "",
            code: group.code,
            title: group.course.title,
            person: group.course.faculty,
            room: "",
            day,
            start,
            span,
            major: group.major,
            level: "400",
            semester: group.semester,
            group: "All",
            cohort: "Both",
            type: "Lecture",
            electiveTracks: Array.from(group.tracks),
          };
          const coreConflict = coreEvents.some((event) =>
            getStudentScheduleConflict(electiveEvent, event, tracks),
          );
          if (coreConflict) continue;

          const facultyName = group.course.faculty.trim().toLowerCase();
          const lecturerConflict =
            facultyName !== "" &&
            facultyName !== "unassigned" &&
            existingEvents.some(
              (event) =>
                event.semester === group.semester &&
                event.person.trim().toLowerCase() === facultyName &&
                overlaps(day, start, span, event),
            );
          if (lecturerConflict) continue;

          const courseConflict = scheduledBlocks.some((block) => {
            if (
              block.group.semester !== group.semester ||
              block.group.major !== group.major ||
              Math.max(start, block.start) >= Math.min(start + span, block.start + block.span)
            ) {
              return false;
            }

            const sharesTrack = Array.from(group.tracks).some((name) =>
              block.group.tracks.has(name),
            );
            const facultyName = group.course.faculty.trim().toLowerCase();
            const sameLecturer =
              facultyName !== "" &&
              facultyName !== "unassigned" &&
              block.group.course.faculty.trim().toLowerCase() === facultyName;
            return sharesTrack || sameLecturer;
          });
          if (courseConflict) continue;

          for (let roomOffset = 0; roomOffset < lectureRooms.length && !placement; roomOffset++) {
            const room = lectureRooms[(groupIndex + roomOffset) % lectureRooms.length].code;
            const roomConflict =
              scheduledBlocks.some(
                (block) =>
                  block.group.semester === group.semester &&
                  block.room === room &&
                  block.day === day &&
                  Math.max(start, block.start) < Math.min(start + span, block.start + block.span),
              ) ||
              existingEvents.some(
                (event) =>
                  event.semester === group.semester &&
                  !event.onlineMeeting &&
                  event.room === room &&
                  overlaps(day, start, span, event),
              );
            if (roomConflict) continue;

            placement = { group, sessionIndex, day, start, span, room };
          }
        }
      }

      if (placement) {
        scheduledBlocks.push(placement);
      } else {
        unscheduledCourseCodes.add(`${group.code} · Semester ${group.semester}`);
      }
    }
  }

  return {
    events: scheduledBlocks
      .filter((block) => block.group.tracks.has(track.name))
      .map(({ group, sessionIndex, day, start, span, room }) => ({
        id: `track-elective-${normalizeCourseIdentifier(group.code)}-${group.semester}-${sessionIndex}`,
        code: normalizeCourseIdentifier(group.code),
        title: `${group.course.title.replace(/\s*\(Elective\)$/i, "")} (Elective)`,
        person: group.course.faculty,
        room,
        day,
        start,
        span,
        major: group.major,
        level: "400" as const,
        semester: group.semester,
        group: "All" as const,
        cohort: "Both" as const,
        electiveTracks: Array.from(group.tracks),
        type: "Lecture" as const,
      })),
    unscheduledCourseCodes: [...unscheduledCourseCodes],
  };
}

const trackCoreCourseCodes = ["CS4134", "CS4132", "AI/CS/IT4192"];

const trackCoreEventsSemester1: TimetableEvent[] = [
  {
    id: "demo-core-cs4134-sem1",
    code: "CS4134",
    title: "Human-Computer Interaction",
    person: "Kwesi Crankson",
    room: "L3",
    day: 0,
    start: 0,
    span: 2,
    major: "CS",
    level: "400",
    semester: 1,
    group: "All",
    cohort: "Both",
    type: "Lecture",
  },
  {
    id: "demo-core-cs4132-sem1",
    code: "CS4132",
    title: "Mobile Application Development",
    person: "Fredrick Boafo",
    room: "L5",
    day: 1,
    start: 3,
    span: 2,
    major: "CS",
    level: "400",
    semester: 1,
    group: "All",
    cohort: "Both",
    type: "Lecture",
  },
  {
    id: "demo-core-project-sem1",
    code: "AI/CS/IT4192",
    title: "Project Phase I",
    person: "Joseph Danso",
    room: "Computer Lab 2",
    day: 2,
    start: 0,
    span: 2,
    major: "CS",
    level: "400",
    semester: 1,
    group: "All",
    cohort: "Both",
    type: "Practical",
  },
];

function getConflictFreeTrackCoreEvents(
  existingEvents: TimetableEvent[],
  electiveTracks: ElectiveTrack[],
  rooms: RoomFacility[] = initialRooms,
) {
  const scheduledEvents: TimetableEvent[] = [];
  const slotCount = getActiveTimeSlots().length;

  for (const fallbackEvent of trackCoreEventsSemester1) {
    const courseCode = normalizeCourseIdentifier(fallbackEvent.code);
    const courseAlreadyScheduled = existingEvents.some((event) => {
      const eventMajors = event.majors?.length ? event.majors : [event.major];
      return (
        event.semester === fallbackEvent.semester &&
        timetableEventIncludesLevel(fallbackEvent, event.level) &&
        (eventMajors.includes("ALL") || eventMajors.includes(fallbackEvent.major)) &&
        normalizeCourseIdentifier(event.code).includes(courseCode)
      );
    });
    if (courseAlreadyScheduled) continue;

    const availableRooms = rooms.filter(
      (room) =>
        room.status !== "Maintenance" &&
        (fallbackEvent.type === "Practical" ? room.type === "Lab" : room.type !== "Lab"),
    );
    const placements = [
      { day: fallbackEvent.day, start: fallbackEvent.start },
      ...Array.from({ length: 5 }, (_, day) =>
        Array.from({ length: slotCount - fallbackEvent.span + 1 }, (_unused, start) => ({
          day,
          start,
        })),
      ).flat(),
    ].filter(
      (placement, index, all) =>
        all.findIndex((other) => other.day === placement.day && other.start === placement.start) ===
        index,
    );

    let placement: TimetableEvent | undefined;
    for (const { day, start } of placements) {
      for (const room of availableRooms) {
        const candidate = { ...fallbackEvent, day, start, room: room.code };
        const hasConflict = [...existingEvents, ...scheduledEvents].some((event) => {
          const overlaps =
            event.day === day &&
            Math.max(event.start, start) <
              Math.min(event.start + (event.span || 1), start + fallbackEvent.span);
          const studentConflict = getStudentScheduleConflict(candidate, event, electiveTracks);
          const lecturerConflict = eventsShareLecturer(event, fallbackEvent) && overlaps;
          const roomConflict = !event.onlineMeeting && event.room === room.code && overlaps;
          return studentConflict || lecturerConflict || roomConflict;
        });
        if (!hasConflict) {
          placement = candidate;
          break;
        }
      }
      if (placement) break;
    }

    if (placement) {
      scheduledEvents.push(placement);
    }
  }

  return scheduledEvents;
}

const demoStudentProfile: DemoAccount = {
  role: "Student",
  name: "Student",
  email: "",
  detail: "Student timetable profile",
  major: "CS",
  level: "400",
};

// Helper: hugeicons render
function Icon({ name, className = "" }: { name: string; className?: string }) {
  return <i className={`hgi-stroke hgi-${name} ${className}`} aria-hidden="true" />;
}

type AppNotificationTone = "info" | "success" | "error";
type AppNotificationData = { message: string; tone: AppNotificationTone };

function getLecturerDisplayName(name: string) {
  return name
    .replace(/\s+/g, " ")
    .replace(/^(?:dr\.?|mr\.?|mrs\.?|ms\.?|prof\.?|engr\.?)\s+/i, "")
    .trim();
}

function normalizeLecturerName(name: string) {
  return getLecturerDisplayName(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function getEventLecturerNames(value: string) {
  return value
    .split(/[;,]/)
    .map((name) => normalizeLecturerName(name))
    .filter((name) => name && name !== "unassigned");
}

function eventIncludesLecturer(event: TimetableEvent, lecturerName: string) {
  const normalizedName = normalizeLecturerName(lecturerName);
  return getEventLecturerNames(event.person).includes(normalizedName);
}

function eventsShareLecturer(first: TimetableEvent, second: TimetableEvent) {
  const secondLecturers = new Set(getEventLecturerNames(second.person));
  return getEventLecturerNames(first.person).some((name) => secondLecturers.has(name));
}

function timetableEventIncludesLevel(event: TimetableEvent, level: AcademicLevel) {
  return event.levels?.includes(level) ?? event.level === level;
}

function showAppNotification(message: string, tone: AppNotificationTone = "info") {
  window.dispatchEvent(
    new CustomEvent<AppNotificationData>("calendar-app-notification", {
      detail: { message, tone },
    }),
  );
}

function AppNotificationHost() {
  const [notification, setNotification] = useState<AppNotificationData | null>(null);

  useEffect(() => {
    let timeoutId: number | undefined;
    const handleNotification = (event: Event) => {
      const nextNotification = (event as CustomEvent<AppNotificationData>).detail;
      if (!nextNotification?.message) return;

      setNotification(nextNotification);
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      timeoutId = window.setTimeout(() => setNotification(null), 5000);
    };

    window.addEventListener("calendar-app-notification", handleNotification);
    return () => {
      window.removeEventListener("calendar-app-notification", handleNotification);
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    };
  }, []);

  if (!notification) return null;

  return (
    <div
      className={`app-notification app-notification--${notification.tone}`}
      role={notification.tone === "error" ? "alert" : "status"}
      aria-live={notification.tone === "error" ? "assertive" : "polite"}
      aria-atomic="true"
    >
      <Icon
        name={
          notification.tone === "error"
            ? "alert-circle"
            : notification.tone === "success"
              ? "checkmark-circle-02"
              : "information-circle"
        }
      />
      <span>{notification.message}</span>
      <button type="button" aria-label="Dismiss notification" onClick={() => setNotification(null)}>
        &times;
      </button>
    </div>
  );
}

function UniversityLogo({
  compact = false,
  onDark = false,
  className = "",
}: {
  compact?: boolean;
  onDark?: boolean;
  className?: string;
}) {
  return (
    <img
      className={`university-logo ${compact ? "university-logo--compact" : ""} ${onDark ? "university-logo--on-dark" : ""} ${className}`.trim()}
      src={onDark ? "/academic-city-logo-on-dark.png" : "/academic-city-logo.png"}
      alt="Academic City University"
    />
  );
}

function PageHeading({
  eyebrow,
  title,
  copy,
  action,
}: {
  eyebrow: string;
  title: string;
  copy: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="portal-heading page-heading">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p>{copy}</p>
      </div>
      {action}
    </div>
  );
}

// ============================================================================
// Core Academic City Timetable Sheet Component
// Exact layout matching user attachments:
// 1px uniform black borders, crimson titles (#b02622), bold rooms, 9 periods
// ============================================================================

function WeeklyTimetableGrid({
  events,
  saturday = false,
  onEventClick,
}: {
  events: TimetableEvent[];
  saturday?: boolean;
  onEventClick?: (ev: TimetableEvent) => void;
}) {
  const timeSlots = getActiveTimeSlots();
  const days = saturday ? weekDays6 : weekDays5;
  const numDays = days.length;
  const visibleEvents = events
    .filter(
      (event) =>
        event.day >= 0 && event.day < numDays && event.start >= 0 && event.start < timeSlots.length,
    )
    .map((event) => ({
      ...event,
      span: Math.max(1, Math.min(event.span || 1, timeSlots.length - event.start)),
    }));
  const getEventTimeRange = (event: TimetableEvent) => {
    const start = timeSlots[event.start]?.split(" - ")[0] ?? "";
    const lastSlot = Math.min(event.start + Math.max(event.span, 1) - 1, timeSlots.length - 1);
    const end = timeSlots[lastSlot]?.split(" - ")[1] ?? "";
    return `${start}${end ? ` – ${end}` : ""}`;
  };

  const [mobileView, setMobileView] = useState<"day" | "compact-week" | "agenda">("day");
  const [selectedDayIndex, setSelectedDayIndex] = useState<number>(() => {
    const todayIndex = new Date().getDay() - 1;
    return todayIndex >= 0 && todayIndex < numDays ? todayIndex : 0;
  });

  const eventLayouts = new Map<string, { lane: number; laneCount: number }>();
  const dayLaneCounts = Array.from({ length: numDays }, () => 1);

  for (let day = 0; day < numDays; day += 1) {
    const dayEvents = visibleEvents
      .filter((event) => event.day === day)
      .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
    let cluster: TimetableEvent[] = [];
    let clusterEnd = -1;

    const assignClusterLanes = (overlappingEvents: TimetableEvent[]) => {
      const laneEnds: number[] = [];
      const assignments: { event: TimetableEvent; lane: number }[] = [];

      overlappingEvents.forEach((event) => {
        const lane = laneEnds.findIndex((end) => end <= event.start);
        const laneIndex = lane < 0 ? laneEnds.length : lane;
        laneEnds[laneIndex] = event.start + event.span;
        assignments.push({ event, lane: laneIndex });
      });

      assignments.forEach(({ event, lane }) => {
        eventLayouts.set(event.id, { lane, laneCount: laneEnds.length });
        dayLaneCounts[event.day] = Math.max(dayLaneCounts[event.day], laneEnds.length);
      });
    };

    dayEvents.forEach((event) => {
      if (cluster.length && event.start >= clusterEnd) {
        assignClusterLanes(cluster);
        cluster = [];
        clusterEnd = -1;
      }

      cluster.push(event);
      clusterEnd = Math.max(clusterEnd, event.start + event.span);
    });

    if (cluster.length) assignClusterLanes(cluster);
  }

  const activeDayIndex = Math.min(Math.max(selectedDayIndex, 0), numDays - 1);
  const activeDayLabel = days[activeDayIndex] ?? "Mon";
  const activeDayEvents = visibleEvents
    .filter((event) => event.day === activeDayIndex)
    .sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));

  const dayEventCounts = days.map(
    (_, dayIdx) => visibleEvents.filter((e) => e.day === dayIdx).length,
  );

  return (
    <div className="timetable-responsive-root">
      {/* 1. Mobile View Mode & Day Switcher (Visible on mobile/tablets <= 900px) */}
      <div className="mobile-tt-controls" aria-label="Mobile timetable view options">
        <div className="mobile-tt-tabs">
          <button
            type="button"
            className={`mobile-tt-tab-btn ${mobileView === "day" ? "active" : ""}`}
            onClick={() => setMobileView("day")}
          >
            Day View
          </button>
          <button
            type="button"
            className={`mobile-tt-tab-btn ${mobileView === "compact-week" ? "active" : ""}`}
            onClick={() => setMobileView("compact-week")}
          >
            Compact Week
          </button>
        </div>

        {mobileView === "day" && (
          <div className="mobile-tt-day-picker">
            <button
              type="button"
              className="mobile-tt-day-arrow"
              onClick={() => setSelectedDayIndex((prev) => (prev > 0 ? prev - 1 : numDays - 1))}
              aria-label="Previous day"
            >
              ‹
            </button>
            <div className="mobile-tt-day-pills">
              {days.map((label, idx) => {
                const count = dayEventCounts[idx] ?? 0;
                const isSelected = activeDayIndex === idx;
                return (
                  <button
                    key={label}
                    type="button"
                    className={`mobile-tt-day-pill ${isSelected ? "active" : ""}`}
                    onClick={() => setSelectedDayIndex(idx)}
                  >
                    <span>{label}</span>
                    {count > 0 && <small>{count}</small>}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="mobile-tt-day-arrow"
              onClick={() => setSelectedDayIndex((prev) => (prev < numDays - 1 ? prev + 1 : 0))}
              aria-label="Next day"
            >
              ›
            </button>
          </div>
        )}
      </div>

      {/* 2. Mobile Day View: Single Day 9-Period Timetable (Fits 100% Mobile Screen, 0 Horizontal Scroll) */}
      <div className={`mobile-tt-day-view ${mobileView === "day" ? "is-visible" : ""}`}>
        <div className="mobile-tt-day-header">
          <strong>{activeDayLabel} Timetable</strong>
          <span>
            {activeDayEvents.length} {activeDayEvents.length === 1 ? "session" : "sessions"}
          </span>
        </div>

        <div
          className="timetable-day-grid"
          style={{ "--period-count": timeSlots.length } as React.CSSProperties}
        >
          <div className="timetable-corner">Time</div>
          <div className="day-head">{activeDayLabel}</div>

          {timeSlots.map((time, index) => {
            const parts = time.split(" - ");
            return (
              <div className="time-cell" style={{ gridRow: index + 2 }} key={time}>
                <span>{parts[0]} -</span>
                <span>{parts[1]}</span>
              </div>
            );
          })}

          {timeSlots.map((_, row) => (
            <div
              className="timetable-cell"
              key={`day-bg-${row}`}
              style={{ gridColumn: 2, gridRow: row + 2 }}
            />
            ))}

          {activeDayEvents.map((event) => {
            const layout = eventLayouts.get(event.id) ?? { lane: 0, laneCount: 1 };
            return (
              <article
                className="timetable-event"
                key={event.id}
                onClick={() => onEventClick && onEventClick(event)}
                style={{
                  gridColumn: 2,
                  gridRow: `${event.start + 2} / span ${event.span || 1}`,
                  width: `${100 / layout.laneCount}%`,
                  marginLeft: `${(100 * layout.lane) / layout.laneCount}%`,
                  boxShadow:
                    layout.laneCount > 1 && layout.lane < layout.laneCount - 1
                      ? "inset -1px 0 #000"
                      : undefined,
                  cursor: onEventClick ? "pointer" : "default",
                }}
                title={onEventClick ? "Click to inspect or reschedule" : undefined}
              >
                <span className="event-course">
                  {event.code} - {event.title}
                </span>
                <span className="event-person" style={{ fontWeight: 600 }}>
                  Level {(event.levels?.length ? event.levels : [event.level]).join(", ")} ·{" "}
                  {event.majors && event.majors.length > 0 ? event.majors.join(", ") : event.major}
                  {event.cohort && event.cohort !== "Both" ? ` · ${event.cohort}` : ""}
                </span>
                {event.person && <span className="event-person">{event.person}</span>}
                {(event.onlineMeeting || event.room) && (
                  <b className="event-room">
                    {event.onlineMeeting ? ONLINE_MEETING_ROOM : event.room}
                  </b>
                )}
              </article>
            );
          })}
        </div>

        {activeDayEvents.length === 0 && (
          <div className="mobile-tt-day-empty">
            <p>No classes scheduled for {activeDayLabel}.</p>
          </div>
        )}
      </div>

      {/* 3. Mobile Compact Week View: Scaled 100% width, 0 Horizontal Scroll */}
      <div
        className={`mobile-tt-compact-week-view ${mobileView === "compact-week" ? "is-visible" : ""}`}
      >
        <div
          className={`timetable-grid timetable-grid--compact ${saturday ? "has-saturday" : ""}`}
          style={{
            gridTemplateColumns: `36px repeat(${numDays}, minmax(0, 1fr))`,
            ["--period-count" as string]: timeSlots.length,
          }}
        >
          <div className="timetable-corner">Time</div>
          {days.map((label) => (
            <div className="day-head" key={label}>
              {label}
            </div>
          ))}

          {timeSlots.map((time, index) => {
            const parts = time.split(" - ");
            return (
              <div className="time-cell" style={{ gridRow: index + 2 }} key={time}>
                <span>{parts[0]}</span>
                <span>{parts[1]}</span>
              </div>
            );
          })}

          {timeSlots.flatMap((_, row) =>
            days.map((__, col) => (
              <div
                className="timetable-cell"
                key={`compact-${row}-${col}`}
                style={{ gridColumn: col + 2, gridRow: row + 2 }}
              />
            )),
          )}

          {visibleEvents.map((event) => {
            const layout = eventLayouts.get(event.id) ?? { lane: 0, laneCount: 1 };
            return (
              <article
                className="timetable-event"
                key={event.id}
                onClick={() => onEventClick && onEventClick(event)}
                style={{
                  gridColumn: event.day + 2,
                  gridRow: `${event.start + 2} / span ${event.span || 1}`,
                  width: `${100 / layout.laneCount}%`,
                  marginLeft: `${(100 * layout.lane) / layout.laneCount}%`,
                  boxShadow:
                    layout.laneCount > 1 && layout.lane < layout.laneCount - 1
                      ? "inset -1px 0 #000"
                      : undefined,
                  cursor: onEventClick ? "pointer" : "default",
                }}
                title={onEventClick ? "Click to inspect or reschedule" : undefined}
              >
                <span className="event-course">{event.title}</span>
                {(event.onlineMeeting || event.room) && (
                  <b className="event-room">{event.onlineMeeting ? "Online" : event.room}</b>
                )}
              </article>
            );
          })}
        </div>
      </div>

      {/* 4. Desktop Official Academic City Timetable Grid & PDF/PNG Export Target */}
      <div className="timetable-scroll-wrapper timetable-scroll-wrapper--desktop">
        <div
          className={`timetable-grid ${saturday ? "has-saturday" : ""}`}
          style={{
            ["--period-count" as string]: timeSlots.length,
          }}
        >
          <div className="timetable-corner">Time</div>
          {days.map((label) => (
            <div className="day-head" key={label}>
              {label}
            </div>
          ))}

          {/* 9 Time Period Cells */}
          {timeSlots.map((time, index) => {
            const parts = time.split(" - ");
            return (
              <div className="time-cell" style={{ gridRow: index + 2 }} key={time}>
                <span>{parts[0]} -</span>
                <span>{parts[1]}</span>
              </div>
            );
          })}

          {/* Grid Background Matrix */}
          {timeSlots.flatMap((_, row) =>
            days.map((__, col) => (
              <div
                className="timetable-cell"
                key={`${row}-${col}`}
                style={{ gridColumn: col + 2, gridRow: row + 2 }}
              />
            )),
          )}

          {/* Scheduled Event Blocks */}
          {visibleEvents.map((event) => {
            const layout = eventLayouts.get(event.id) ?? { lane: 0, laneCount: 1 };
            return (
              <article
                className="timetable-event"
                key={event.id}
                onClick={() => onEventClick && onEventClick(event)}
                style={{
                  gridColumn: event.day + 2,
                  gridRow: `${event.start + 2} / span ${event.span || 1}`,
                  width: `${100 / layout.laneCount}%`,
                  marginLeft: `${(100 * layout.lane) / layout.laneCount}%`,
                  boxShadow:
                    layout.laneCount > 1 && layout.lane < layout.laneCount - 1
                      ? "inset -1px 0 #000"
                      : undefined,
                  cursor: onEventClick ? "pointer" : "default",
                }}
                title={onEventClick ? "Click to inspect or reschedule" : undefined}
              >
                <span className="event-course">
                  {event.code} - {event.title}
                </span>
                <span className="event-person" style={{ fontWeight: 600 }}>
                  Level {(event.levels?.length ? event.levels : [event.level]).join(", ")} ·{" "}
                  {event.majors && event.majors.length > 0 ? event.majors.join(", ") : event.major}
                  {event.cohort && event.cohort !== "Both" ? ` · ${event.cohort}` : ""}
                </span>
                {event.person && <span className="event-person">{event.person}</span>}
                {(event.onlineMeeting || event.room) && (
                  <b className="event-room">
                    {event.onlineMeeting ? ONLINE_MEETING_ROOM : event.room}
                  </b>
                )}
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function getTimetableExportGridWidth(grid: HTMLElement) {
  const isSaturday =
    grid.classList.contains("has-saturday") ||
    grid.closest(".timetable-shell")?.querySelector(".has-saturday") !== null;
  const minimumWidth = isSaturday ? 1040 : 920;

  try {
    const template = grid.style.gridTemplateColumns;
    const timeColumnWidth = Number.parseFloat(/^([\d.]+)px/.exec(template)?.[1] ?? "");
    const dayColumnWidths = [...template.matchAll(/minmax\(([\d.]+)px,/g)].map((match) =>
      Number.parseFloat(match[1]),
    );
    if (!Number.isFinite(timeColumnWidth) || dayColumnWidths.length === 0) {
      return minimumWidth;
    }

    const computedStyle = window.getComputedStyle(grid);
    const columnGap = Number.parseFloat(computedStyle.columnGap) || 1;
    const borderWidth =
      (Number.parseFloat(computedStyle.borderLeftWidth) || 1) +
      (Number.parseFloat(computedStyle.borderRightWidth) || 1);
    const tracksWidth =
      timeColumnWidth +
      dayColumnWidths.reduce((total, width) => total + width, 0) +
      columnGap * dayColumnWidths.length +
      borderWidth;

    return Math.ceil(Math.max(minimumWidth, tracksWidth));
  } catch {
    return minimumWidth;
  }
}

function applyDesktopTimetableExportStyles(element: HTMLElement) {
  const toolbar = element.querySelector<HTMLElement>(".timetable-toolbar");
  if (!toolbar) return;

  Object.assign(toolbar.style, {
    minHeight: "54px",
    padding: "10px 18px",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "16px",
    background: "#fafafa",
    borderColor: "#000000",
  });

  const toolbarHeading = toolbar.querySelector<HTMLElement>("div:first-child");
  if (toolbarHeading) {
    Object.assign(toolbarHeading.style, { width: "auto", gap: "3px" });
  }

  const heading = toolbar.querySelector<HTMLElement>("strong");
  heading?.style.setProperty("font-size", "14px", "important");
  if (heading) {
    heading.style.lineHeight = "normal";
  }

  const subtitle = toolbar.querySelector<HTMLElement>("span");
  subtitle?.style.setProperty("font-size", "11.5px", "important");

  const toolbarActions = toolbar.querySelector<HTMLElement>(".timetable-toolbar-actions");
  toolbarActions?.style.setProperty("display", "flex", "important");
}

function canvasToBlob(canvas: HTMLCanvasElement, mimeType: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
      } else {
        reject(new Error("The timetable image could not be encoded."));
      }
    }, mimeType);
  });
}

async function downloadOrShareFile(blob: Blob, filename: string, mimeType: string) {
  const isIos =
    typeof navigator !== "undefined" &&
    (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

  // 1. Native Web Share API on iOS devices (iPhone, iPad):
  // iOS Safari ignores the HTML5 <a download> attribute on data & blob URIs.
  // navigator.share with a File object brings up the native iOS action sheet:
  // "Save Image" (saves directly to Photos) or "Save to Files" (saves to iCloud / Files app).
  if (isIos && typeof navigator !== "undefined" && navigator.canShare) {
    try {
      const file = new File([blob], filename, { type: mimeType });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: filename,
        });
        return;
      }
    } catch (error: any) {
      if (error?.name === "AbortError") {
        return; // User cancelled the iOS share dialog
      }
      console.warn("navigator.share was not completed, falling back to download link", error);
    }
  }

  // 2. Standard Blob Download (Android, Windows PC, Mac, Linux):
  // Generates a blob URL and dispatches click on an anchor appended to document.body
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = filename;
  link.rel = "noopener";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();

  // 3. Fallback for iOS if Web Share failed: open blob URL in new tab for user to save
  if (isIos) {
    window.open(blobUrl, "_blank");
  }

  setTimeout(
    () => {
      link.remove();
      URL.revokeObjectURL(blobUrl);
    },
    isIos ? 60_000 : 15_000,
  );
}

async function createTimetableCanvas(element: HTMLElement): Promise<HTMLCanvasElement> {
  const isSaturday =
    element.querySelector(".has-saturday") !== null ||
    element.querySelector(".timetable-grid.has-saturday") !== null;
  const numDays = isSaturday ? 6 : 5;

  // True desktop full-size dimensions: 92px time col + 160px per day col minimum
  const contentWidth = isSaturday ? 1060 : 920;
  const sidePadding = 24;
  const width = contentWidth + sidePadding * 2;

  await document.fonts.ready;

  // Clone element to prepare a pure desktop-resolution snapshot
  const clone = element.cloneNode(true) as HTMLElement;

  // Remove all mobile-specific elements to ensure zero interference with the desktop export
  clone
    .querySelectorAll(
      ".mobile-tt-controls, .mobile-tt-day-picker, .mobile-tt-day-view, .mobile-tt-compact-week-view, .mobile-tt-agenda-view, .mobile-agenda, .timetable-export-tip",
    )
    .forEach((node) => node.remove());

  const cloneScrollWrapper =
    clone.querySelector<HTMLElement>(".timetable-scroll-wrapper--desktop") ||
    clone.querySelector<HTMLElement>(".timetable-scroll-wrapper");
  const cloneGrid =
    cloneScrollWrapper?.querySelector<HTMLElement>(".timetable-grid") ||
    clone.querySelector<HTMLElement>(".timetable-grid");

  if (!cloneGrid) {
    throw new Error("The timetable grid could not be found.");
  }

  // CRUCIAL: Unwrap cloneGrid out of cloneScrollWrapper.
  // Scroll wrappers have `overflow-x: auto; max-width: 100%` on mobile which clips the
  // timetable at mobile screen width (390px). Removing the wrapper allows the grid to render full width!
  if (cloneScrollWrapper && cloneScrollWrapper.contains(cloneGrid)) {
    cloneScrollWrapper.replaceWith(cloneGrid);
  }

  clone.classList.add("is-png-export");
  if (isSaturday) {
    clone.classList.add("has-saturday");
    cloneGrid.classList.add("has-saturday");
  }

  applyDesktopTimetableExportStyles(clone);

  // Force explicit desktop dimensions and column tracks on the clone grid
  cloneGrid.style.setProperty("display", "grid", "important");
  cloneGrid.style.setProperty(
    "grid-template-columns",
    `92px repeat(${numDays}, minmax(160px, 1fr))`,
    "important",
  );
  cloneGrid.style.setProperty("width", `${contentWidth}px`, "important");
  cloneGrid.style.setProperty("min-width", `${contentWidth}px`, "important");
  cloneGrid.style.setProperty("max-width", `${contentWidth}px`, "important");
  cloneGrid.style.setProperty("overflow", "visible", "important");

  // Force desktop dimensions on the clone root
  clone.style.setProperty("display", "block", "important");
  clone.style.setProperty("width", `${width}px`, "important");
  clone.style.setProperty("min-width", `${width}px`, "important");
  clone.style.setProperty("max-width", `${width}px`, "important");
  clone.style.setProperty("padding", `${sidePadding}px`, "important");
  clone.style.setProperty("box-sizing", "border-box", "important");
  clone.style.setProperty("background-color", "#ffffff", "important");
  clone.style.setProperty("overflow", "visible", "important");

  // Mount host inside document.documentElement as position: absolute with overflow: visible
  // at z-index -9999 so it is never clipped by mobile screen width or fixed-layer bounds.
  const host = document.createElement("div");
  host.id = "timetable-export-host";
  host.setAttribute("aria-hidden", "true");
  Object.assign(host.style, {
    position: "absolute",
    top: "0",
    left: "0",
    width: `${width}px`,
    minWidth: `${width}px`,
    maxWidth: "none",
    height: "auto",
    zIndex: "-9999",
    pointerEvents: "none",
    overflow: "visible",
    backgroundColor: "#ffffff",
  });

  host.appendChild(clone);

  // Temporarily allow document to overflow horizontally during the snapshot
  const prevHtmlOverflowX = document.documentElement.style.overflowX;
  const prevBodyOverflowX = document.body.style.overflowX;
  document.documentElement.style.overflowX = "visible";
  document.body.style.overflowX = "visible";

  document.documentElement.appendChild(host);

  try {
    const height = Math.max(
      Math.ceil(clone.scrollHeight),
      Math.ceil(clone.offsetHeight),
      Math.ceil(clone.getBoundingClientRect().height),
      680,
    );

    return await toCanvas(clone, {
      backgroundColor: "#ffffff",
      cacheBust: false,
      skipFonts: true,
      pixelRatio: 1.5,
      width,
      height,
      style: {
        width: `${width}px`,
        height: `${height}px`,
        minWidth: `${width}px`,
        maxWidth: `${width}px`,
        overflow: "visible",
      },
    });
  } finally {
    host.remove();
    document.documentElement.style.overflowX = prevHtmlOverflowX;
    document.body.style.overflowX = prevBodyOverflowX;
  }
}

async function downloadTimetablePng(element: HTMLElement, filename: string) {
  const canvas = await createTimetableCanvas(element);
  const blob = await canvasToBlob(canvas, "image/png");
  await downloadOrShareFile(blob, filename, "image/png");
}

async function downloadTimetablePdf(
  element: HTMLElement | null,
  filename: string,
  fallbackData: VectorTimetablePdfData,
) {
  const pdfBlob = await generateTimetablePdfBlob({
    element,
    renderCanvas: createTimetableCanvas,
    fallbackData,
  });
  await downloadOrShareFile(pdfBlob, filename, "application/pdf");
}

function triggerGoogleCalendarSync(
  filename: string,
  events: TimetableEvent[],
  options: CalendarExportOptions,
  emptyMessage: string,
) {
  const range = resolveSemesterDateRange(options);
  const result = exportGoogleCalendarSchedule(filename, events, options);
  if (!result.ok) {
    showAppNotification(emptyMessage, "info");
    return;
  }
  showAppNotification(
    result.openedImportTab
      ? `Downloaded ${filename} (${range.weeks} weeks: ${range.startStr} to ${range.endStr}) and opened Google Calendar Import.`
      : `Downloaded ${filename} (${range.weeks} weeks: ${range.startStr} to ${range.endStr}). Open calendar.google.com → Settings → Import to upload it.`,
    result.openedImportTab ? "success" : "info",
  );
}

function TimetablePngButton({
  targetRef,
  filename,
}: {
  targetRef: React.RefObject<HTMLElement | null>;
  filename: string;
}) {
  const [isExporting, setIsExporting] = useState(false);

  const handleExport = async () => {
    const target = targetRef.current;
    if (!target) {
      console.error("Could not export timetable PNG: timetable element is unavailable.");
      showAppNotification("The timetable PNG could not be created. Please try again.", "error");
      return;
    }

    setIsExporting(true);
    try {
      await downloadTimetablePng(target, filename);
      showAppNotification("PNG timetable exported successfully!", "info");
    } catch (error) {
      console.error("Failed to export timetable as PNG.", error);
      showAppNotification("The timetable PNG could not be created. Please try again.", "error");
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <button
      type="button"
      className="timetable-print-btn"
      onClick={handleExport}
      disabled={isExporting}
      aria-busy={isExporting}
    >
      <Icon name="download-04" /> {isExporting ? "Creating PNG..." : "Download PNG"}
    </button>
  );
}

function TimetablePdfButton({
  targetRef,
  filename,
  pdfData,
  label = "Print / PDF",
  iconName = "file-export",
  className = "timetable-print-btn",
}: {
  targetRef: React.RefObject<HTMLElement | null>;
  filename: string;
  pdfData?: VectorTimetablePdfData;
  label?: string;
  iconName?: string;
  className?: string;
}) {
  const [isExporting, setIsExporting] = useState(false);

  const handleExport = async () => {
    const target = targetRef.current;
    if (!target && !pdfData) {
      console.error("Could not download timetable PDF: timetable element is unavailable.");
      showAppNotification("The timetable PDF could not be created. Please try again.", "error");
      return;
    }

    const toolbarTitle =
      target?.querySelector<HTMLElement>(".timetable-toolbar strong")?.textContent?.trim() ||
      "Academic City University · Timetable";
    const toolbarSubtitle =
      target?.querySelector<HTMLElement>(".timetable-toolbar span")?.textContent?.trim() || "";
    const resolvedPdfData: VectorTimetablePdfData = pdfData ?? {
      title: toolbarTitle,
      subtitle: toolbarSubtitle,
      events: [],
      timeSlots: getActiveTimeSlots(),
      includeSaturday: Boolean(target?.querySelector(".has-saturday")),
    };

    setIsExporting(true);
    try {
      await downloadTimetablePdf(target, filename, resolvedPdfData);
      showAppNotification("PDF timetable exported successfully!", "info");
    } catch (error) {
      console.error("Failed to download timetable as PDF.", error);
      showAppNotification("The timetable PDF could not be created. Please try again.", "error");
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <button
      type="button"
      className={className}
      onClick={handleExport}
      disabled={isExporting}
      aria-busy={isExporting}
      title="Print the timetable image to PDF"
    >
      <Icon name={iconName} /> {isExporting ? "Preparing PDF..." : label}
    </button>
  );
}

// ============================================================================
// Next Class Radar Widget
// ============================================================================

function NextClassRadar({
  role,
  events,
  activeSemester,
  timingGrid,
  facultyName,
}: {
  role: "Student" | "Teacher";
  events: TimetableEvent[];
  activeSemester: 1 | 2;
  timingGrid: ComputedTimingGrid;
  facultyName?: string;
}) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const updateNow = () => setNow(new Date());
    const timer = window.setInterval(updateNow, 1000);
    window.addEventListener("focus", updateNow);
    document.addEventListener("visibilitychange", updateNow);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", updateNow);
      document.removeEventListener("visibilitychange", updateNow);
    };
  }, []);

  const nextClass = getNextClassOccurrence(events, now, activeSemester, timingGrid.startTimes);
  const secondsRemaining = nextClass?.secondsUntil ?? 0;
  const days = Math.floor(secondsRemaining / 86400);
  const hours = Math.floor((secondsRemaining % 86400) / 3600);
  const mins = Math.floor((secondsRemaining % 3600) / 60);
  const secs = secondsRemaining % 60;
  const timeFormatted =
    days > 0
      ? `${days}d ${hours}h ${mins}m`
      : hours > 0
        ? `${hours}h ${mins}m ${secs}s`
        : `${mins}m ${secs < 10 ? "0" : ""}${secs}s`;
  const event = nextClass?.event;
  const startTime = event ? (timingGrid.slots[event.start]?.split(" - ")[0] ?? "") : "";
  const finalSlot = event
    ? Math.min(event.start + Math.max(1, event.span || 1) - 1, timingGrid.slots.length - 1)
    : -1;
  const endTime = finalSlot >= 0 ? (timingGrid.slots[finalSlot]?.split(" - ")[1] ?? "") : "";
  const classWeekday = nextClass
    ? new Intl.DateTimeFormat(undefined, {
        timeZone: GHANA_TIME_ZONE,
        weekday: "long",
      }).format(nextClass.startsAt)
    : undefined;
  const classTime = startTime && endTime ? `${startTime} – ${endTime}` : startTime;
  const venue = event
    ? event.onlineMeeting
      ? "Online Meeting"
      : event.room || "Room to be confirmed"
    : "";
  const instructor = event ? (role === "Teacher" ? facultyName || event.person : event.person) : "";

  return (
    <aside className="next-class-card" aria-label="Next class countdown">
      <div className="next-class-indicator">
        {nextClass && <span className="live-dot" />}
        <span>{nextClass ? `NEXT CLASS IN ${timeFormatted}` : "NO UPCOMING CLASSES"}</span>
      </div>
      <div>
        <p className="eyebrow">
          {nextClass
            ? `${classWeekday?.toUpperCase()} · ${classTime} · GHANA TIME`
            : "No classes are listed on your active timetable"}
        </p>
        <h2>{event ? `${event.code} — ${event.title}` : "Check your timetable"}</h2>
        <p className="subtitle">
          {event
            ? [event.type, venue, instructor].filter(Boolean).join(" · ")
            : "Your next scheduled class will appear here."}
        </p>
      </div>
      <div className="next-class-meta">
        <div>
          <span>DAY · GHANA TIME</span>
          <strong>{classWeekday || "—"}</strong>
        </div>
        <div>
          <span>VENUE</span>
          <strong>{venue || "—"}</strong>
        </div>
      </div>
    </aside>
  );
}

// ============================================================================
// Liquid Glass Bottom Navigation Bar
// Fully preserves the transparent liquid physics, spring motion & permanent expanded state
// ============================================================================

export type LiquidGlassItem = {
  id: string;
  label: string;
  icon: string;
  badge?: number;
};

function LiquidGlassBottomBar({
  items,
  selectedIndex,
  onSelect,
}: {
  items: LiquidGlassItem[];
  selectedIndex: number;
  onSelect: (index: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [pillStyle, setPillStyle] = useState({ left: 0, width: 0, opacity: 0 });

  useEffect(() => {
    const updatePill = () => {
      if (!containerRef.current) return;
      const buttons =
        containerRef.current.querySelectorAll<HTMLButtonElement>(".liquid-glass__item");
      const activeBtn = buttons[selectedIndex];
      if (activeBtn) {
        setPillStyle({
          left: activeBtn.offsetLeft,
          width: activeBtn.offsetWidth,
          opacity: 1,
        });
      }
    };
    updatePill();
    const timeout = setTimeout(updatePill, 250);
    window.addEventListener("resize", updatePill);
    return () => {
      clearTimeout(timeout);
      window.removeEventListener("resize", updatePill);
    };
  }, [selectedIndex, items]);

  return (
    <nav className="liquid-glass-nav" aria-label="Portal Navigation">
      <div className="liquid-glass__container" ref={containerRef}>
        <div
          className="liquid-glass__slider"
          style={{
            transform: `translateX(${pillStyle.left}px)`,
            width: `${pillStyle.width}px`,
            opacity: pillStyle.opacity,
          }}
          aria-hidden="true"
        />
        {items.map((item, index) => {
          const isSelected = selectedIndex === index;
          return (
            <button
              key={item.id}
              type="button"
              className={`liquid-glass__item ${isSelected ? "liquid-glass__item--active" : ""}`}
              aria-label={item.label}
              title={item.label}
              onClick={() => {
                onSelect(index);
                window.scrollTo({ top: 0, left: 0, behavior: "smooth" });
                document.documentElement.scrollTo({ top: 0, left: 0, behavior: "smooth" });
                document.body.scrollTo({ top: 0, left: 0, behavior: "smooth" });
              }}
              aria-current={isSelected ? "page" : undefined}
            >
              <div className="liquid-glass__icon-wrap">
                <Icon name={item.icon} />
                {item.badge !== undefined && item.badge > 0 && (
                  <span className="liquid-glass__badge">{item.badge}</span>
                )}
              </div>
              <span className="liquid-glass__label">{item.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

// ============================================================================
// Header Component
// ============================================================================

const ROLE_CONFIG: Record<
  Role,
  {
    badge: string;
    shortBadge: string;
    label: string;
    initials: string;
    displayRole: string;
    icon: string;
  }
> = {
  Admin: {
    badge: "ADMINISTRATOR",
    shortBadge: "ADMIN",
    label: "Academic Affairs",
    initials: "AD",
    displayRole: "Admin",
    icon: "dashboard-square-01",
  },
  Teacher: {
    badge: "LECTURER",
    shortBadge: "LECTURER",
    label: "Faculty Portal",
    initials: "LC",
    displayRole: "Lecturer",
    icon: "book-open-01",
  },
  Student: {
    badge: "STUDENT",
    shortBadge: "STUDENT",
    label: "Undergraduate Portal",
    initials: "ST",
    displayRole: "Student",
    icon: "calendar-03",
  },
};

function Header({
  role,
  onLogout,
  logoutLabel = "Sign Out",
  term,
  userName,
  navItems = [],
  activeTab = "",
  onNavigate,
}: {
  role: Role;
  onLogout: () => void;
  logoutLabel?: string;
  term?: string;
  userName?: string;
  navItems?: { id: string; label: string; icon: string; badge?: number }[];
  activeTab?: string;
  onNavigate?: (label: string) => void;
}) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const meta = ROLE_CONFIG[role];
  const activeTerm = term || "Semester 1 · 2025/26";
  const initials = userName
    ? userName
        .split(/\s+/)
        .map((part) => part[0])
        .join("")
        .slice(0, 2)
        .toUpperCase()
    : meta.initials;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileMenuOpen(false);
    };
    const handleResize = () => {
      if (window.innerWidth > 900) {
        setMobileMenuOpen(false);
      }
    };
    if (mobileMenuOpen) {
      document.body.style.overflow = "hidden";
      window.addEventListener("keydown", handleKeyDown);
    } else {
      document.body.style.overflow = "";
    }
    window.addEventListener("resize", handleResize);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleResize);
    };
  }, [mobileMenuOpen]);

  return (
    <>
      <header className="portal-header">
        <AppNotificationHost />
        <div className="portal-header-left">
          <button
            type="button"
            className="header-hamburger-btn"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
            aria-expanded={mobileMenuOpen}
            title="Open Menu"
          >
            <span className={`hamburger-lines ${mobileMenuOpen ? "is-active" : ""}`}>
              <span className="hamburger-line" />
              <span className="hamburger-line" />
              <span className="hamburger-line" />
            </span>
          </button>

          <div className="portal-brand-wrap">
            <button
              type="button"
              className="portal-brand-btn"
              onClick={() => window.location.reload()}
              title="Reload page"
              aria-label="Academic City University - Reload page"
            >
              <UniversityLogo compact />
            </button>
          </div>

          <div className="header-sep" />

          <div className="header-meta">
            <span className="header-role-badge">{meta.badge}</span>
            <span className="header-term-tag">{activeTerm}</span>
          </div>
        </div>

        <div className="portal-header-right">
          <button
            type="button"
            className="header-profile-btn"
            onClick={() => {
              if (window.innerWidth <= 900) {
                setMobileMenuOpen(true);
              }
            }}
            title={window.innerWidth <= 900 ? "Open profile & navigation" : undefined}
            aria-label="User Profile"
          >
            <span className="header-role-chip">{meta.shortBadge}</span>
            <div className="header-avatar">{initials}</div>
            <div className="header-user-text">
              <span className="header-user-title">{userName ?? meta.label}</span>
              <span className="header-user-status">Online</span>
            </div>
          </button>

          <button
            className="header-signout-btn"
            onClick={onLogout}
            title={logoutLabel}
            aria-label={logoutLabel}
          >
            <Icon name="logout-01" />
            <span className="signout-text">{logoutLabel}</span>
          </button>
        </div>
      </header>

      {/* Responsive Mobile Drawer Menu */}
      {mobileMenuOpen && (
        <div
          className="mobile-drawer-backdrop"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        >
          <div
            className="mobile-drawer-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="Portal Navigation Menu"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mobile-drawer-top">
              <div className="mobile-drawer-brand">
                <button
                  type="button"
                  className="portal-brand-btn"
                  onClick={() => window.location.reload()}
                  title="Reload page"
                  aria-label="Academic City University - Reload page"
                >
                  <UniversityLogo compact />
                </button>
                <span className="header-role-badge">{meta.badge}</span>
              </div>
              <button
                type="button"
                className="mobile-drawer-close"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
              >
                <Icon name="cancel-01" />
              </button>
            </div>

            <div className="mobile-drawer-profile">
              <div className="header-avatar">{initials}</div>
              <div className="mobile-drawer-profile-text">
                <strong>{userName ?? meta.label}</strong>
                <span>{activeTerm}</span>
                <small className="header-user-status">Online</small>
              </div>
            </div>

            {navItems.length > 0 && (
              <div className="mobile-drawer-section">
                <div className="mobile-drawer-section-title">Navigation Menu</div>
                <div className="mobile-drawer-links">
                  {navItems.map((item) => {
                    const isActive = activeTab === item.label;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`mobile-drawer-link ${isActive ? "active" : ""}`}
                        onClick={() => {
                          if (onNavigate) onNavigate(item.label);
                          setMobileMenuOpen(false);
                        }}
                      >
                        <div className="mobile-drawer-link-icon">
                          <Icon name={item.icon} />
                        </div>
                        <span className="mobile-drawer-link-label">{item.label}</span>
                        {item.badge !== undefined && item.badge > 0 && (
                          <span className="mobile-drawer-badge">{item.badge}</span>
                        )}
                        {isActive && <span className="mobile-drawer-active-dot" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="mobile-drawer-bottom">
              <button
                type="button"
                className="mobile-drawer-signout-btn"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onLogout();
                }}
              >
                <Icon name="logout-01" />
                <span>{logoutLabel}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ============================================================================
// Login Component
// ============================================================================

function Login({
  currentSemester,
  academicYear,
  requiredRole,
  onSuccess,
  onBack,
  authLoading = false,
  externalError = "",
}: {
  currentSemester: "Semester 1" | "Semester 2";
  academicYear: string;
  requiredRole: "Teacher" | "Admin";
  onSuccess: (role: Role, email: string, accessToken: string) => void;
  onBack: () => void;
  authLoading?: boolean;
  externalError?: string;
}) {
  const [error, setError] = useState("");
  const [googleLoading, setGoogleLoading] = useState(false);
  const portalLabel = requiredRole === "Teacher" ? "Lecturer" : "Administrator";

  // Preload GIS before the button is clicked so requestAccessToken runs synchronously in all browsers.
  useEffect(() => {
    ensureGoogleGsiScript().catch(() => {
      // Retry when the user clicks Sign in with Google.
    });
  }, []);

  const handleGoogleSignIn = () => {
    setError("");
    const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined;
    if (!googleClientId) {
      setError("Google Sign-In is not configured for this application.");
      return;
    }

    setGoogleLoading(true);
    const launchTokenClient = (oauth2: GoogleOAuth2Namespace) => {
      const client = oauth2.initTokenClient(
        createGoogleTokenClientConfig({
          clientId: googleClientId,
          onTokenResponse: async (resp) => {
            if (resp.error || !resp.access_token) {
              setGoogleLoading(false);
              setError("Google Sign-In was cancelled or failed.");
              return;
            }
            try {
              const response = await fetch("/api/auth", {
                method: "POST",
                headers: {
                  Authorization: `Bearer ${resp.access_token}`,
                  "Content-Type": "application/json",
                },
                body: JSON.stringify({ portalRole: requiredRole }),
                cache: "no-store",
              });
              const result = (await response.json().catch(() => ({}))) as {
                email?: unknown;
                role?: unknown;
                error?: unknown;
              };
              if (!response.ok) {
                setError(
                  typeof result.error === "string"
                    ? result.error
                    : "Google sign-in could not be verified.",
                );
                return;
              }
              if (
                typeof result.email !== "string" ||
                (result.role !== "Student" && result.role !== "Teacher" && result.role !== "Admin")
              ) {
                setError("The server returned an invalid sign-in response.");
                return;
              }
              onSuccess(result.role, result.email, resp.access_token);
            } catch {
              setError(
                "Google sign-in could not be completed. Check your connection and try again.",
              );
            } finally {
              setGoogleLoading(false);
            }
          },
          onClientError: (clientError) => {
            setGoogleLoading(false);
            setError(getGoogleAuthPopupErrorMessage(clientError));
          },
        }),
      );
      requestGoogleAccountSelection(client);
    };

    const readyOAuth2 = getGoogleOAuth2();
    if (readyOAuth2) {
      launchTokenClient(readyOAuth2);
      return;
    }

    ensureGoogleGsiScript()
      .then(() => {
        const loadedOAuth2 = getGoogleOAuth2();
        if (!loadedOAuth2) {
          setGoogleLoading(false);
          setError("Google Sign-In could not be loaded. Please try again.");
          return;
        }
        launchTokenClient(loadedOAuth2);
      })
      .catch(() => {
        setGoogleLoading(false);
        setError("Google Sign-In could not be loaded. Please try again.");
      });
  };

  const googleSignInButton = (
    <button
      type="button"
      onClick={handleGoogleSignIn}
      disabled={googleLoading || authLoading}
      style={{
        width: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: "10px",
        padding: "11px 14px",
        border: "1px solid #d1d5db",
        borderRadius: "8px",
        background: "#ffffff",
        color: "#111827",
        fontSize: "13.5px",
        fontWeight: 600,
        cursor: googleLoading || authLoading ? "wait" : "pointer",
        boxShadow: "0 1px 2px rgba(0, 0, 0, 0.04)",
      }}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="#4285F4"
          d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
        />
        <path
          fill="#34A853"
          d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
        />
        <path
          fill="#FBBC05"
          d="M5.27 14.29c-.24-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
        />
        <path
          fill="#EA4335"
          d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
        />
      </svg>
      <span>
        {authLoading
          ? "Loading your workspace..."
          : googleLoading
            ? "Connecting to Google..."
            : "Sign in with Google"}
      </span>
    </button>
  );

  return (
    <div className="login-page">
      <div className="login-intro">
        <div className="intro-top"></div>
        <div className="intro-copy">
          <p className="eyebrow">ACADEMIC CITY UNIVERSITY</p>
          <h1>Next-generation institutional timetabling platform.</h1>
          <p>
            Conflict-free academic scheduling, room allocation, and curriculum planning engine for
            students, lecturers, and administration.
          </p>
        </div>
        <div className="intro-footer">
          <span>Accredited by GTEC</span>
          <span>
            {currentSemester} · {academicYear}
          </span>
        </div>
      </div>

      <div className="login-panel">
        <div className="login-wrap">
          <button
            type="button"
            className="portal-brand-btn"
            onClick={() => window.location.reload()}
            title="Reload page"
            aria-label="Academic City University - Reload page"
          >
            <UniversityLogo className="login-logo" />
          </button>
          <div className="login-header" style={{ margin: "20px 0 16px" }}>
            <h2 style={{ fontSize: "24px", fontWeight: 700, margin: "0 0 6px" }}>
              {portalLabel} sign in
            </h2>
            <p style={{ margin: 0, fontSize: "13px", color: "var(--muted)" }}>
              Official Academic City University Scheduling & Curriculum Portal
            </p>
          </div>

          <p
            style={{
              margin: "0 0 16px",
              color: "var(--muted)",
              fontSize: "12.5px",
              lineHeight: 1.5,
            }}
          >
            Sign in with your verified Academic City Google account. Access is granted according to
            your lecturer record or administrator authorization.
          </p>

          <button type="button" className="portal-back-link" onClick={onBack}>
            Back to portal selection
          </button>

          {(error || externalError) && (
            <div
              className="error-banner"
              style={{
                color: "#111",
                background: "#f5f5f5",
                border: "1px solid #111",
                marginBottom: "14px",
                fontSize: "12.5px",
              }}
            >
              {error || externalError}
            </div>
          )}

          <div className="login-form">{googleSignInButton}</div>
        </div>
      </div>
    </div>
  );
}

function PortalChooser({ onSelect }: { onSelect: (route: PortalRoute) => void }) {
  const portals: {
    route: PortalRoute;
    title: string;
    description: string;
    icon: string;
    access: string;
  }[] = [
    {
      route: "student",
      title: "Student timetable",
      description: "Browse class schedules by programme and level.",
      icon: "calendar-03",
      access: "No sign-in required",
    },
    {
      route: "lecturer",
      title: "Lecturer portal",
      description: "View teaching schedules and manage your availability.",
      icon: "book-open-01",
      access: "University Google sign-in",
    },
    {
      route: "admin",
      title: "Admin portal",
      description: "Manage timetables, courses, rooms, and academic settings.",
      icon: "dashboard-square-01",
      access: "Authorized admins only",
    },
  ];

  return (
    <main className="portal-selector-page">
      <section className="portal-selector-card" aria-labelledby="portal-selector-title">
        <UniversityLogo className="portal-selector-logo" />
        <p className="eyebrow">ACADEMIC CITY UNIVERSITY</p>
        <h1 id="portal-selector-title">Timetabling Platform</h1>
        <p className="portal-selector-copy">Choose the portal you need to continue.</p>
        <div className="portal-selector-options">
          {portals.map((portalOption) => (
            <button
              key={portalOption.route}
              type="button"
              className="portal-selector-option"
              onClick={() => onSelect(portalOption.route)}
            >
              <span className="portal-selector-icon">
                <Icon name={portalOption.icon} />
              </span>
              <span className="portal-selector-option-copy">
                <strong>{portalOption.title}</strong>
                <span>{portalOption.description}</span>
                <small>{portalOption.access}</small>
              </span>
              <span className="portal-selector-arrow" aria-hidden="true">
                →
              </span>
            </button>
          ))}
        </div>
      </section>
    </main>
  );
}

function StudentWorkspaceNotice({
  status,
  onRetry,
}: {
  status: "checking" | "connected" | "local" | "error";
  onRetry: () => void;
}) {
  if (status === "connected") return null;

  const loading = status !== "error";

  return (
    <div
      className="operations"
      role={loading ? "status" : "alert"}
      aria-live={loading ? "polite" : "assertive"}
      style={{
        margin: "16px 0",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "12px",
      }}
    >
      <span>
        {loading
          ? "Loading the latest timetable and course information. You can continue using the portal."
          : "The live workspace is unavailable. Showing locally available course information."}
      </span>
      {!loading && (
        <button type="button" className="spreadsheet-btn" onClick={onRetry}>
          Retry sync
        </button>
      )}
    </div>
  );
}

function StudentRoomAvailability({
  rooms,
  events,
  activeSemester,
}: {
  rooms: RoomFacility[];
  events: TimetableEvent[];
  activeSemester: 1 | 2;
}) {
  const [roomData, setRoomData] = useState(() => ({ rooms, events }));
  const [now, setNow] = useState(() => new Date());
  const [lastUpdated, setLastUpdated] = useState(() => new Date());
  const [refreshError, setRefreshError] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [refreshVersion, setRefreshVersion] = useState(0);

  useEffect(() => {
    setRoomData({ rooms, events });
  }, [rooms, events]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    let controller: AbortController | null = null;
    const refresh = async () => {
      controller?.abort();
      const requestController = new AbortController();
      controller = requestController;
      setIsRefreshing(true);
      try {
        const payload = await fetchWorkspaceFromCloud(null, requestController.signal);
        if (!Array.isArray(payload.rooms) || !Array.isArray(payload.events)) {
          throw new Error("The live workspace did not return room and timetable data.");
        }
        if (active) {
          setRoomData({ rooms: payload.rooms, events: payload.events });
          setLastUpdated(new Date());
          setRefreshError(false);
        }
      } catch (error) {
        if (active && !requestController.signal.aborted) {
          console.error("Live classroom availability refresh failed:", error);
          setRefreshError(true);
        }
      } finally {
        if (active && !requestController.signal.aborted) setIsRefreshing(false);
      }
    };

    void refresh();
    const interval = window.setInterval(() => void refresh(), 60_000);
    return () => {
      active = false;
      window.clearInterval(interval);
      controller?.abort();
    };
  }, [refreshVersion]);

  const timingGrid = getActiveTimingGrid();
  const liveStatuses = useMemo(
    () =>
      getLiveRoomStatuses(
        roomData.rooms,
        roomData.events,
        activeSemester,
        now,
        timingGrid,
      ),
    [activeSemester, now, roomData, timingGrid],
  );
  const roomEntries = useMemo(
    () =>
      roomData.rooms
        .map((room) => {
          const assignmentCategory =
            room.assignmentCategory ??
            (room.specialized || room.type === "Lab" ? "Specialized" : "General-purpose");
          const availableForGeneralUse =
            assignmentCategory === "General-purpose" || room.allowGeneralUse === true;
          const scheduledStatus = liveStatuses.get(room.code) ?? "Available";
          const status =
            scheduledStatus === "Available" && !availableForGeneralUse
              ? "Restricted facility"
              : scheduledStatus;
          return { room, status, availableForGeneralUse };
        })
        .sort((first, second) => first.room.code.localeCompare(second.room.code)),
    [liveStatuses, roomData.rooms],
  );
  const availableCount = roomEntries.filter(
    (entry) => entry.status === "Available" && entry.availableForGeneralUse,
  ).length;
  const inSessionCount = roomEntries.filter((entry) => entry.status === "In session").length;
  const unavailableCount = roomEntries.length - availableCount - inSessionCount;
  const formattedUpdatedAt = new Intl.DateTimeFormat("en-GH", {
    timeZone: GHANA_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
  }).format(lastUpdated);

  return (
    <>
      <PageHeading
        eyebrow="STUDENT PORTAL · CAMPUS SPACES"
        title="Study & leisure spaces."
        copy="Find classrooms open for study, group work, or approved leisure use. Availability follows the current timetable and recorded maintenance, and refreshes every minute; unreported occupancy may not be reflected."
        action={
          <button
            type="button"
            className="spreadsheet-btn"
            onClick={() => setRefreshVersion((version) => version + 1)}
            disabled={isRefreshing}
          >
            <Icon name="refresh" />
            {isRefreshing ? "Refreshing…" : "Refresh"}
          </button>
        }
      />

      <div className="metrics" style={{ marginTop: "20px" }}>
        <article>
          <span>Available for students</span>
          <strong>{availableCount}</strong>
          <small>Study, group work, or approved leisure</small>
        </article>
        <article>
          <span>In class now</span>
          <strong>{inSessionCount}</strong>
          <small>Scheduled or marked in use</small>
        </article>
        <article>
          <span>Unavailable</span>
          <strong>{unavailableCount}</strong>
          <small>Maintenance or restricted use</small>
        </article>
      </div>

      <p style={{ margin: "14px 0", color: "var(--muted)", fontSize: "12px" }}>
        Live status · Last refreshed {formattedUpdatedAt} Ghana time
      </p>

      {refreshError && (
        <div
          className="operations"
          role="alert"
          style={{ marginBottom: "16px", color: "#7f1d1d", fontSize: "13px" }}
        >
          Room availability could not be refreshed. Showing the last available data; verify with
          campus staff before using a room.
        </div>
      )}

      {roomEntries.length > 0 ? (
        <div className="card-grid">
          {roomEntries.map(({ room, status, availableForGeneralUse }) => {
            const isAvailable = status === "Available" && availableForGeneralUse;
            const badgeStyle = isAvailable
              ? { background: "#e7f6ec", color: "#17633a" }
              : { background: "#f3f4f6", color: "#4b5563" };
            const statusLabel =
              status === "Available"
                ? "Available now"
                : status === "In session"
                  ? "In class"
                  : status;
            return (
              <article className="course-card" key={room.code}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: "10px",
                  }}
                >
                  <span>{room.type} · {room.capacity} seats</span>
                  <span
                    style={{
                      ...badgeStyle,
                      borderRadius: "999px",
                      padding: "4px 8px",
                      fontSize: "10px",
                      fontWeight: 700,
                      whiteSpace: "nowrap",
                    }}
                    aria-live="polite"
                  >
                    {statusLabel}
                  </span>
                </div>
                <h3 style={{ marginTop: "12px" }}>{room.code}</h3>
                <p>{room.building}</p>
                {room.features && <p>{room.features}</p>}
                <small>
                  {isAvailable
                    ? "Open for study, group work, and approved leisure use."
                    : status === "Restricted facility"
                      ? "Reserved for specialized use."
                      : status === "Under maintenance"
                        ? "Do not use while maintenance is in progress."
                        : "Please keep the room clear while a class is in session."}
                </small>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="operations" style={{ marginTop: "16px" }}>
          No classrooms have been added to the workspace yet.
        </div>
      )}
    </>
  );
}

// ============================================================================
// ADMIN PORTAL & MODULES
// ============================================================================

function AdminPortal({
  events,
  setEvents,
  academicProgrammes,
  setAcademicProgrammes,
  studentPopulationRecords,
  setStudentPopulationRecords,
  faculty,
  setFaculty,
  rooms,
  setRooms,
  courses,
  setCourses,
  trackElectiveCourses,
  setTrackElectiveCourses,
  electiveTracks,
  setElectiveTracks,
  exams,
  setExams,
  currentSemester,
  setCurrentSemester,
  academicYear,
  setAcademicYear,
  upcomingEvents,
  setUpcomingEvents,
  saturdayEnabled,
  setSaturdayEnabled,
  teachingWeeks,
  setTeachingWeeks,
  semesterStartDate,
  setSemesterStartDate,
  semesterEndDate,
  setSemesterEndDate,
  cloudStatus = "local",
  autoSaveStatus = "idle",
  onRetryCloudSync,
  onReloadCloudWorkspace,
  uploadedSpreadsheets,
  setUploadedSpreadsheets,
  spreadsheetHistory,
  setSpreadsheetHistory,
  accessToken,
  timingTemplate,
  setTimingTemplate,
  additionalAdminEmails,
  setAdditionalAdminEmails,
  onLogout,
}: {
  events: TimetableEvent[];
  setEvents: TimetableEventsSetter;
  academicProgrammes: AcademicProgrammeRecord[];
  setAcademicProgrammes: React.Dispatch<React.SetStateAction<AcademicProgrammeRecord[]>>;
  studentPopulationRecords: StudentPopulationRecord[];
  setStudentPopulationRecords: React.Dispatch<React.SetStateAction<StudentPopulationRecord[]>>;
  faculty: FacultyMember[];
  setFaculty: React.Dispatch<React.SetStateAction<FacultyMember[]>>;
  rooms: RoomFacility[];
  setRooms: React.Dispatch<React.SetStateAction<RoomFacility[]>>;
  courses: CourseData[];
  setCourses: React.Dispatch<React.SetStateAction<CourseData[]>>;
  trackElectiveCourses: CourseData[];
  setTrackElectiveCourses: React.Dispatch<React.SetStateAction<CourseData[]>>;
  electiveTracks: ElectiveTrack[];
  setElectiveTracks: React.Dispatch<React.SetStateAction<ElectiveTrack[]>>;
  exams: ExamEntry[];
  setExams: React.Dispatch<React.SetStateAction<ExamEntry[]>>;
  currentSemester: "Semester 1" | "Semester 2";
  setCurrentSemester: React.Dispatch<React.SetStateAction<"Semester 1" | "Semester 2">>;
  academicYear: string;
  setAcademicYear: React.Dispatch<React.SetStateAction<string>>;
  upcomingEvents: UpcomingEventItem[];
  setUpcomingEvents: React.Dispatch<React.SetStateAction<UpcomingEventItem[]>>;
  saturdayEnabled: boolean;
  setSaturdayEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  teachingWeeks: number;
  setTeachingWeeks: React.Dispatch<React.SetStateAction<number>>;
  semesterStartDate: string;
  setSemesterStartDate: React.Dispatch<React.SetStateAction<string>>;
  semesterEndDate: string;
  setSemesterEndDate: React.Dispatch<React.SetStateAction<string>>;
  cloudStatus?: "checking" | "connected" | "local" | "error";
  autoSaveStatus?: AutoSaveStatus;
  onRetryCloudSync: () => void;
  onReloadCloudWorkspace: () => void;
  uploadedSpreadsheets: UploadedSpreadsheetsState;
  setUploadedSpreadsheets: React.Dispatch<React.SetStateAction<UploadedSpreadsheetsState>>;
  spreadsheetHistory: SpreadsheetHistoryEntry[];
  setSpreadsheetHistory: React.Dispatch<React.SetStateAction<SpreadsheetHistoryEntry[]>>;
  accessToken: string | null;
  timingTemplate: TimingTemplateConfig;
  setTimingTemplate: React.Dispatch<React.SetStateAction<TimingTemplateConfig>>;
  additionalAdminEmails: string[];
  setAdditionalAdminEmails: React.Dispatch<React.SetStateAction<string[]>>;
  onLogout: () => void;
}) {
  const departmentOptions = useMemo(
    () =>
      Array.from(
        new Set([
          ...academicProgrammes.map((programme) => programme.department),
          "General Engineering",
          "Mathematics & Sciences",
          "University Core",
          "Career Services",
        ]),
      ).sort((a, b) => a.localeCompare(b)),
    [academicProgrammes],
  );
  const timeSlots = useMemo(() => computeTimingGrid(timingTemplate).slots, [timingTemplate]);
  const safeElectiveTracks =
    Array.isArray(electiveTracks) && electiveTracks.length > 0
      ? electiveTracks
      : initialElectiveTracks;
  const safeCurrentSemester: "Semester 1" | "Semester 2" =
    typeof currentSemester === "string" &&
    (currentSemester === "Semester 1" || currentSemester === "Semester 2")
      ? currentSemester
      : (currentSemester as unknown as { data?: string })?.data === "Semester 2"
        ? "Semester 2"
        : "Semester 1";
  const [activeTab, setActiveTab] = useState(() => {
    try {
      const saved = sessionStorage.getItem("ac_active_tab_Admin");
      if (saved === "Courses") return "Academics";
      return saved || "Overview";
    } catch {
      return "Overview";
    }
  });
  const [direction, setDirection] = useState<"left" | "right">("right");
  const [animKey, setAnimKey] = useState(0);
  const prevIndexRef = useRef(0);

  // Timetables view mode state
  const [viewMode, setViewMode] = useSessionState<
    "programme" | "lecturer" | "classroom" | "course"
  >(
    "ac_admin_timetable_view",
    "programme",
    (value) =>
      value === "programme" || value === "lecturer" || value === "classroom" || value === "course",
  );
  const [selectedMajor, setSelectedMajor] = useSessionState<Programme>(
    "ac_admin_timetable_major",
    "CS",
    (value): value is Programme =>
      typeof value === "string" && academicProgrammes.some((programme) => programme.code === value),
  );
  const [selectedLevel, setSelectedLevel] = useSessionState<AcademicLevel>(
    "ac_admin_timetable_level",
    "400",
    (value) => value === "100" || value === "200" || value === "300" || value === "400",
  );
  const programmesForSelectedLevel = academicProgrammes.filter((programme) =>
    programme.levels.includes(selectedLevel),
  );
  useEffect(() => {
    if (!programmesForSelectedLevel.some((programme) => programme.code === selectedMajor)) {
      setSelectedMajor(programmesForSelectedLevel[0]?.code ?? "CS");
    }
  }, [
    academicProgrammes,
    programmesForSelectedLevel,
    selectedLevel,
    selectedMajor,
    setSelectedMajor,
  ]);
  const [selectedCohort, setSelectedCohort] = useSessionState<Level100Cohort>(
    "ac_admin_timetable_cohort",
    "Cohort 1 (Sept)",
    (value) => value === "Cohort 1 (Sept)" || value === "Cohort 2 (Jan)",
  );
  const [selectedAdminElective, setSelectedAdminElective] = useSessionState<string>(
    "ac_admin_timetable_elective",
    initialElectiveTracks.find(
      (track) =>
        track.major === "CS" &&
        track[safeCurrentSemester === "Semester 1" ? "semester1" : "semester2"].length > 0,
    )?.name ?? "core",
    (value) => typeof value === "string",
  );
  const [selectedLecturer, setSelectedLecturer] = useSessionState(
    "ac_admin_timetable_lecturer",
    "Kwesi Crankson",
    (value) => typeof value === "string",
  );
  const [lecturerSuggestionsOpen, setLecturerSuggestionsOpen] = useState(false);
  const [selectedRoom, setSelectedRoom] = useSessionState(
    "ac_admin_timetable_room",
    "Computer Lab 1",
    (value) => typeof value === "string",
  );
  const [selectedCourseCode, setSelectedCourseCode] = useSessionState(
    "ac_admin_timetable_course",
    "",
    (value) => typeof value === "string",
  );
  const timetableRef = useRef<HTMLElement | null>(null);
  const classroomOptions = useMemo(
    () => [...rooms.map((room) => room.code), ONLINE_MEETING_ROOM],
    [rooms],
  );
  const lecturerSuggestions = useMemo(() => {
    const query = selectedLecturer.trim().toLowerCase();
    return faculty.filter((member) => member.name.toLowerCase().includes(query));
  }, [faculty, selectedLecturer]);
  const selectedLecturerMember = useMemo(() => {
    const selectedName = normalizeLecturerName(selectedLecturer);
    if (!selectedName) return null;
    return faculty.find((member) => normalizeLecturerName(member.name) === selectedName) ?? null;
  }, [faculty, selectedLecturer]);
  const timetableCourseOptions = useMemo(
    () =>
      [...courses, ...trackElectiveCourses].filter(
        (course, index, all) =>
          all.findIndex((candidate) => candidate.code === course.code) === index,
      ),
    [courses, trackElectiveCourses],
  );
  const moveClassroom = (direction: -1 | 1) => {
    const currentIndex = classroomOptions.indexOf(selectedRoom);
    const baseIndex = currentIndex < 0 ? 0 : currentIndex;
    const nextIndex = (baseIndex + direction + classroomOptions.length) % classroomOptions.length;
    setSelectedRoom(classroomOptions[nextIndex]);
  };

  // Rescheduling modal state
  const [rescheduleModalOpen, setRescheduleModalOpen] = useState(false);
  const [targetEvent, setTargetEvent] = useState<TimetableEvent | null>(null);
  const [newDay, setNewDay] = useState<number>(0);
  const [newSlot, setNewSlot] = useState<number>(0);
  const [newRoom, setNewRoom] = useState<string>("Computer Lab 1");
  const [rescheduleOnlineMeeting, setRescheduleOnlineMeeting] = useState(false);
  const [rescheduleError, setRescheduleError] = useState<string | null>(null);

  const [courseForm, setCourseForm] = useState({
    code: "",
    title: "",
    department: departmentOptions[0] ?? "",
    faculty: "",
    weeklyHours: "3",
    courseType: "Core",
    electiveMajor: "CS" as Programme,
    electiveTrack: "",
    newTrackName: "",
    electiveSemester: "1",
  });
  const [courseFormError, setCourseFormError] = useState<string | null>(null);
  const [courseFormSuccess, setCourseFormSuccess] = useState<string | null>(null);
  const [courseToRemove, setCourseToRemove] = useState<CourseData | null>(null);
  const [courseEdit, setCourseEdit] = useState<{
    course: CourseData;
    source: "course" | "track-elective";
    title: string;
    faculty: string;
    isCore: boolean;
    levels: AcademicLevel[];
    universal: boolean;
    programmes: string;
    electiveTrack: string;
    weeklyHours: number;
    groupLecturers: Partial<Record<"Group A" | "Group B", string[]>>;
    semester: "1" | "2";
  } | null>(null);
  const courseEditEnrollmentPlan = useMemo(() => {
    if (!courseEdit) return null;
    return calculateCourseEnrollmentPlan(
      {
        ...courseEdit.course,
        isCore: courseEdit.isCore,
        level: courseEdit.levels[0],
        levels: courseEdit.levels,
        programmes: courseEdit.programmes,
        universal: courseEdit.universal,
        electiveTrack: courseEdit.electiveTrack,
        lectureHours: courseEdit.weeklyHours,
        labHours: 0,
      },
      academicProgrammes,
      safeElectiveTracks,
      studentPopulationRecords,
      rooms,
      academicYear,
      currentSemester === "Semester 1" ? 1 : 2,
    );
  }, [
    academicProgrammes,
    academicYear,
    courseEdit,
    currentSemester,
    rooms,
    safeElectiveTracks,
    studentPopulationRecords,
  ]);
  const [courseSearch, setCourseSearch] = useState("");
  const [editingLecturerCode, setEditingLecturerCode] = useState<string | null>(null);
  const [lecturerDraft, setLecturerDraft] = useState("");
  const [adminEmailDraft, setAdminEmailDraft] = useState("");
  const [trackCourseSelections, setTrackCourseSelections] = useState<Record<string, string>>({});
  const adminElectiveCourses = useMemo(() => {
    const uniqueCourses = new Map<string, CourseData>();
    [
      ...courses.filter((course) => /\(Elective\)/i.test(course.title)),
      ...trackElectiveCourses,
    ].forEach((course) => {
      const code = normalizeCourseIdentifier(course.code);
      if (!uniqueCourses.has(code)) uniqueCourses.set(code, course);
    });
    return [...uniqueCourses.values()];
  }, [courses, trackElectiveCourses]);
  const filteredCourses = useMemo(() => {
    const search = courseSearch.trim().toLowerCase();
    return search
      ? courses.filter((course) => course.title.toLowerCase().includes(search))
      : courses;
  }, [courseSearch, courses]);

  const addAdminEmail = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const email = adminEmailDraft.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !email.endsWith("@acity.edu.gh")) {
      showAppNotification("Enter a valid @acity.edu.gh email address.", "error");
      return;
    }
    if (additionalAdminEmails.some((entry) => entry.trim().toLowerCase() === email)) {
      showAppNotification("That email already has Admin dashboard access.", "error");
      return;
    }
    setAdditionalAdminEmails((previous) => [...previous, email]);
    setAdminEmailDraft("");
    showAppNotification(`Admin dashboard access added for ${email}.`, "success");
  };

  // Modal states for Timetable Auto-Generator and Academic Rollover
  const [autoGenModalOpen, setAutoGenModalOpen] = useState(false);
  const [academicRolloverModalOpen, setAcademicRolloverModalOpen] = useState(false);

  // Admin Overview Onboarding Upload refs & handlers
  const onboardingCourseInputRef = useRef<HTMLInputElement>(null);
  const onboardingLecturerInputRef = useRef<HTMLInputElement>(null);
  const onboardingRoomInputRef = useRef<HTMLInputElement>(null);
  const [isOnboardingUploadingCourses, setIsOnboardingUploadingCourses] = useState(false);
  const [isOnboardingUploadingLecturers, setIsOnboardingUploadingLecturers] = useState(false);
  const [isOnboardingUploadingRooms, setIsOnboardingUploadingRooms] = useState(false);
  const [onboardingDragTarget, setOnboardingDragTarget] = useState<
    "courses" | "lecturers" | "rooms" | null
  >(null);

  const readSpreadsheetFileRows = async (file: File): Promise<string[][]> => {
    return readSpreadsheetFile(file);
  };

  const handleOnboardingCourseUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsOnboardingUploadingCourses(true);
    try {
      const rows = await readSpreadsheetFileRows(file);
      if (rows.length < 2) {
        throw new Error("Spreadsheet must contain a header row and at least 1 course row.");
      }
      const result = parseCoursesFromSpreadsheetRows(rows, courses);
      setCourses(result.mergedCourses);
      if (result.extractedLecturers.length > 0) {
        const facRows = [
          ["Teacher Name", "Department"],
          ...result.extractedLecturers.map((l) => [l.name, l.department]),
        ];
        const facResult = parseLecturersFromSpreadsheetRows(facRows, faculty);
        setFaculty(facResult.mergedFaculty);
      }
      showAppNotification(
        `Loaded ${result.mergedCourses.length} courses from ${file.name}.`,
        "success",
      );
    } catch (err) {
      showAppNotification(
        err instanceof Error ? err.message : "Failed to parse courses spreadsheet.",
        "error",
      );
    } finally {
      setIsOnboardingUploadingCourses(false);
      if (onboardingCourseInputRef.current) onboardingCourseInputRef.current.value = "";
    }
  };

  const handleOnboardingLecturerUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsOnboardingUploadingLecturers(true);
    try {
      const rows = await readSpreadsheetFileRows(file);
      const facResult = parseLecturersFromSpreadsheetRows(rows, faculty);
      setFaculty(facResult.mergedFaculty);
      showAppNotification(
        `Loaded ${facResult.mergedFaculty.length} lecturers from ${file.name}.`,
        "success",
      );
    } catch (err) {
      showAppNotification(
        err instanceof Error ? err.message : "Failed to parse lecturers spreadsheet.",
        "error",
      );
    } finally {
      setIsOnboardingUploadingLecturers(false);
      if (onboardingLecturerInputRef.current) onboardingLecturerInputRef.current.value = "";
    }
  };

  const handleOnboardingRoomUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsOnboardingUploadingRooms(true);
    try {
      const rows = await readSpreadsheetFileRows(file);
      const res = parseRoomsFromSpreadsheetRows(rows, rooms);
      setRooms(res.mergedRooms);
      showAppNotification(
        `Loaded ${res.mergedRooms.length} classrooms (${res.addedCount} added, ${res.updatedCount} updated) from ${file.name}.`,
        "success",
      );
    } catch (err) {
      showAppNotification(
        err instanceof Error ? err.message : "Failed to parse classrooms spreadsheet.",
        "error",
      );
    } finally {
      setIsOnboardingUploadingRooms(false);
      if (onboardingRoomInputRef.current) onboardingRoomInputRef.current.value = "";
    }
  };

  // Academic Calendar & System Rules state (teachingWeeks, semesterStartDate, semesterEndDate come from props)
  const [cohortOneEnabled, setCohortOneEnabled] = useState(true);
  const [cohortTwoEnabled, setCohortTwoEnabled] = useState(true);
  const enabledLevel100Cohorts = useMemo(
    () =>
      level100CohortOptions.filter((cohort) =>
        cohort === "Cohort 1 (Sept)" ? cohortOneEnabled : cohortTwoEnabled,
      ),
    [cohortOneEnabled, cohortTwoEnabled],
  );

  useEffect(() => {
    if (
      selectedLevel === "100" &&
      enabledLevel100Cohorts.length > 0 &&
      !enabledLevel100Cohorts.includes(selectedCohort)
    ) {
      setSelectedCohort(enabledLevel100Cohorts[0]);
    }
  }, [enabledLevel100Cohorts, selectedCohort, selectedLevel]);

  useEffect(() => {
    if (!rescheduleModalOpen) return;

    const body = document.body;
    const root = document.documentElement;
    const previousBodyOverflow = body.style.overflow;
    const previousRootOverflow = root.style.overflow;
    const previousBodyPaddingRight = body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - root.clientWidth;

    body.style.overflow = "hidden";
    root.style.overflow = "hidden";
    if (scrollbarWidth > 0) {
      body.style.paddingRight = `${scrollbarWidth}px`;
    }

    return () => {
      body.style.overflow = previousBodyOverflow;
      root.style.overflow = previousRootOverflow;
      body.style.paddingRight = previousBodyPaddingRight;
    };
  }, [rescheduleModalOpen]);

  const activeSemesterNum: 1 | 2 = currentSemester === "Semester 1" ? 1 : 2;
  const [roomStatusNow, setRoomStatusNow] = useState(() => new Date());
  useEffect(() => {
    const intervalId = window.setInterval(() => setRoomStatusNow(new Date()), 60_000);
    return () => window.clearInterval(intervalId);
  }, []);

  const liveRoomStatuses = useMemo(
    () =>
      getLiveRoomStatuses(rooms, events, activeSemesterNum, roomStatusNow, getActiveTimingGrid()),
    [rooms, events, activeSemesterNum, roomStatusNow, timingTemplate],
  );
  const availableRoomCount = [...liveRoomStatuses.values()].filter(
    (status) => status === "Available",
  ).length;
  const inUseRoomCount = [...liveRoomStatuses.values()].filter(
    (status) => status === "In session",
  ).length;
  const maintenanceRoomCount = [...liveRoomStatuses.values()].filter(
    (status) => status === "Under maintenance",
  ).length;
  const operationalRoomCount = availableRoomCount + inUseRoomCount;
  const currentRoomOccupancyPercent =
    operationalRoomCount > 0 ? Math.round((inUseRoomCount / operationalRoomCount) * 100) : 0;

  const semesterEvents = useMemo(
    () => events.filter((ev) => ev.semester === activeSemesterNum),
    [events, activeSemesterNum],
  );

  // Calculate Timetable Health Gauge: (Conflict-Free / Total) * 100%
  const totalSessions = semesterEvents.length;
  const timetableIntegrity = useMemo(() => {
    return getTimetableScheduleIntegrity(semesterEvents, safeElectiveTracks);
  }, [safeElectiveTracks, semesterEvents]);
  const conflictCount = timetableIntegrity.conflictCount;
  const conflictFreeSessions = timetableIntegrity.conflictFreeSessionCount;
  const healthPercentage = timetableIntegrity.healthPercentage.toFixed(1);

  // Faculty confirmation tracker calculation
  const confirmedFacultyCount = faculty.filter((f) => f.confirmed).length;
  const approvedFacultyCount = faculty.filter((f) => f.adminApproved).length;
  const totalFacultyCount = faculty.length;
  const prioritizedFaculty = useMemo(() => sortFacultyForAdminReview(faculty), [faculty]);
  const [openLecturersOnCourses, setOpenLecturersOnCourses] = useState(false);
  const [clearAllConfirmOpen, setClearAllConfirmOpen] = useState(false);
  const [reloadConfirmOpen, setReloadConfirmOpen] = useState(false);
  const [resetSettingsConfirmOpen, setResetSettingsConfirmOpen] = useState(false);
  const [revisionRequestTarget, setRevisionRequestTarget] = useState<FacultyMember | null>(null);
  const [approvalRevocationTarget, setApprovalRevocationTarget] = useState<FacultyMember | null>(
    null,
  );

  const handleClearAllAdminData = () => {
    setCourses([]);
    setFaculty([]);
    setEvents([]);
    setTrackElectiveCourses([]);
    setElectiveTracks([]);
    setExams([]);
    setUpcomingEvents([]);
    let mockStudentsCleared = true;
    try {
      localStorage.setItem("acity_2_0_sis_students_v1", JSON.stringify([]));
    } catch (error) {
      mockStudentsCleared = false;
      console.error("Could not clear mock student data from local storage:", error);
    }
    showAppNotification(
      mockStudentsCleared
        ? "Courses, lecturers, timetables, elective data, exams, upcoming events, and mock data cleared. Classrooms and capacities were preserved."
        : "Workspace data was cleared, but mock student data could not be cleared from this browser.",
      mockStudentsCleared ? "info" : "error",
    );
  };

  const adminNav = [
    ["Overview", "dashboard-square-01"],
    ["Timetables", "calendar-03"],
    ["Academics", "user-group"],
    ["Facilities", "building-03"],
    ["Settings", "settings-01"],
  ];

  const navigate = (label: string) => {
    const nextIndex = adminNav.findIndex(([l]) => l === label);
    const dir = nextIndex > prevIndexRef.current ? "right" : "left";
    setDirection(dir);
    setAnimKey((k) => k + 1);
    prevIndexRef.current = nextIndex >= 0 ? nextIndex : prevIndexRef.current;
    try {
      sessionStorage.setItem("ac_active_tab_Admin", label);
    } catch {}
    setActiveTab(label);
    window.scrollTo({ top: 0, left: 0, behavior: "smooth" });
    document.documentElement.scrollTo({ top: 0, left: 0, behavior: "smooth" });
    document.body.scrollTo({ top: 0, left: 0, behavior: "smooth" });
  };

  useEffect(() => {
    try {
      sessionStorage.setItem("ac_active_tab_Admin", activeTab);
    } catch {}
    const idx = adminNav.findIndex(([l]) => l === activeTab);
    if (idx >= 0) {
      prevIndexRef.current = idx;
    }
  }, [activeTab]);

  const getAdminScheduleSuggestions = (event: TimetableEvent, onlineMeeting = false) => {
    const lecturer = faculty.find((member) => eventIncludesLecturer(event, member.name));
    const days = event.day === 5 || saturdayEnabled ? [0, 1, 2, 3, 4, 5] : [0, 1, 2, 3, 4];

    return getAvailableScheduleSuggestions({
      event,
      events,
      rooms,
      courses,
      facultyMember: lecturer,
      facultyMembers: faculty,
      electiveTracks: safeElectiveTracks,
      includeOnline: onlineMeeting,
      days: days.filter(
        (day) =>
          day !== 5 || event.day === 5 || (saturdayEnabled && lecturer?.saturdayOptIn === true),
      ),
    }).filter((suggestion) =>
      onlineMeeting
        ? suggestion.roomCode === ONLINE_MEETING_ROOM
        : suggestion.roomCode !== ONLINE_MEETING_ROOM,
    );
  };

  const getFirstAdminSuggestion = (event: TimetableEvent, onlineMeeting = false) => {
    const suggestions = getAdminScheduleSuggestions(event, onlineMeeting);
    return (
      suggestions.find(
        (suggestion) =>
          suggestion.day === event.day &&
          suggestion.slot === event.start &&
          suggestion.roomCode === (onlineMeeting ? ONLINE_MEETING_ROOM : event.room),
      ) || suggestions[0]
    );
  };

  // Open reschedule modal for an event
  const handleOpenReschedule = (ev: TimetableEvent) => {
    const onlineMeeting = ev.onlineMeeting === true;
    const suggestion = getFirstAdminSuggestion(ev, onlineMeeting);
    setTargetEvent(ev);
    setRescheduleOnlineMeeting(onlineMeeting);
    setNewDay(suggestion?.day ?? ev.day);
    setNewSlot(suggestion?.slot ?? ev.start);
    setNewRoom(suggestion?.roomCode ?? (ev.onlineMeeting ? ONLINE_MEETING_ROOM : ev.room));
    setRescheduleError(null);
    setRescheduleModalOpen(true);
  };

  // Validate and execute reschedule
  const handleExecuteReschedule = () => {
    if (!targetEvent) return;
    setRescheduleError(null);

    if (newDay === 5 && targetEvent.day !== 5) {
      if (!saturdayEnabled) {
        setRescheduleError("Enable Saturday scheduling before moving a class to Saturday.");
        return;
      }

      const eventLecturers = faculty.filter((member) =>
        eventIncludesLecturer(targetEvent, member.name),
      );
      if (eventLecturers.some((lecturer) => !lecturer.saturdayOptIn)) {
        setRescheduleError(
          `Every lecturer assigned to this class must opt in to Saturday classes before it can be moved to Saturday.`,
        );
        return;
      }
    }

    const isSuggested = getAdminScheduleSuggestions(targetEvent, rescheduleOnlineMeeting).some(
      (suggestion) =>
        suggestion.day === newDay && suggestion.slot === newSlot && suggestion.roomCode === newRoom,
    );
    if (!isSuggested) {
      setRescheduleError(
        "Choose a suggested room and time that are free and suitable for this class.",
      );
      return;
    }

    // Apply change
    if (
      !setEvents((prev) =>
        prev.map((e) => {
          if (e.id !== targetEvent.id) return e;
          return {
            ...e,
            day: newDay,
            start: newSlot,
            room: rescheduleOnlineMeeting ? e.room : newRoom,
            onlineMeeting: rescheduleOnlineMeeting,
          };
        }),
      )
    )
      return;
    setRescheduleError(null);
    setRescheduleModalOpen(false);
  };

  const adminRescheduleSuggestions = targetEvent
    ? getAdminScheduleSuggestions(targetEvent, rescheduleOnlineMeeting)
    : [];
  const isAdminRescheduleSelectionAvailable = adminRescheduleSuggestions.some(
    (suggestion) =>
      suggestion.day === newDay && suggestion.slot === newSlot && suggestion.roomCode === newRoom,
  );
  const selectedAdminSemester = currentSemester === "Semester 1" ? 1 : 2;

  // Filter events based on view mode and active semester
  const displayedEvents = useMemo(() => {
    const activeSemesterEvents = events.filter((ev) => ev.semester === selectedAdminSemester);
    if (viewMode === "programme") {
      return activeSemesterEvents.filter((ev) => {
        const eventMajors = ev.majors?.length ? ev.majors : [ev.major];
        return (
          (eventMajors.includes("ALL") || eventMajors.includes(selectedMajor)) &&
          timetableEventIncludesLevel(ev, selectedLevel) &&
          (selectedLevel !== "100" ||
            (enabledLevel100Cohorts.includes(selectedCohort) &&
              (!ev.cohort || ev.cohort === "Both" || ev.cohort === selectedCohort)))
        );
      });
    } else if (viewMode === "lecturer") {
      if (!selectedLecturerMember) return [];
      return activeSemesterEvents.filter((event) =>
        eventIncludesLecturer(event, selectedLecturerMember.name),
      );
    } else if (viewMode === "classroom") {
      return activeSemesterEvents.filter((ev) =>
        selectedRoom === ONLINE_MEETING_ROOM
          ? ev.onlineMeeting
          : !ev.onlineMeeting && ev.room === selectedRoom,
      );
    } else if (viewMode === "course") {
      return activeSemesterEvents.filter(
        (event) =>
          selectedCourseCode &&
          normalizeCourseIdentifier(event.code) === normalizeCourseIdentifier(selectedCourseCode),
      );
    } else {
      return activeSemesterEvents;
    }
  }, [
    events,
    selectedAdminSemester,
    viewMode,
    selectedMajor,
    selectedLevel,
    selectedCohort,
    enabledLevel100Cohorts,
    selectedLecturer,
    selectedLecturerMember,
    selectedRoom,
    selectedCourseCode,
  ]);
  const selectedAdminSemesterKey = selectedAdminSemester === 1 ? "semester1" : "semester2";
  const adminElectiveScope = `${selectedMajor}:${selectedLevel}:${currentSemester}`;
  const availableAdminElectiveTracks = useMemo(
    () =>
      selectedLevel === "400"
        ? safeElectiveTracks.filter(
            (track) =>
              track.major === selectedMajor &&
              track[selectedAdminSemesterKey].some((code) =>
                adminElectiveCourses.some(
                  (course) =>
                    normalizeCourseIdentifier(course.code) === normalizeCourseIdentifier(code),
                ),
              ),
          )
        : [],
    [
      adminElectiveCourses,
      safeElectiveTracks,
      selectedAdminSemesterKey,
      selectedLevel,
      selectedMajor,
    ],
  );
  const previousAdminElectiveScope = useRef(adminElectiveScope);
  const selectedAdminElectiveTrack =
    availableAdminElectiveTracks.find((track) => track.name === selectedAdminElective) ??
    (selectedAdminElective === "core" ? undefined : availableAdminElectiveTracks[0]);
  useEffect(() => {
    const scopeChanged = previousAdminElectiveScope.current !== adminElectiveScope;
    previousAdminElectiveScope.current = adminElectiveScope;

    if (
      scopeChanged ||
      (selectedAdminElective !== "core" &&
        !availableAdminElectiveTracks.some((track) => track.name === selectedAdminElective))
    ) {
      setSelectedAdminElective(availableAdminElectiveTracks[0]?.name ?? "core");
    }
  }, [adminElectiveScope, availableAdminElectiveTracks, selectedAdminElective]);

  const selectedAdminTrackCourses = useMemo(() => {
    if (!selectedAdminElectiveTrack) return [];
    const courseCodes = selectedAdminElectiveTrack[selectedAdminSemesterKey];
    return adminElectiveCourses.filter((course) =>
      courseCodes.some(
        (code) => normalizeCourseIdentifier(course.code) === normalizeCourseIdentifier(code),
      ),
    );
  }, [adminElectiveCourses, selectedAdminElectiveTrack, selectedAdminSemesterKey]);
  const selectedAdminTrackEvents = useMemo(
    () =>
      selectedAdminElectiveTrack
        ? getTrackElectiveEvents(
            selectedAdminElectiveTrack,
            adminElectiveCourses,
            [selectedAdminElectiveTrack],
            events,
            rooms,
          ).events.filter((event) => event.semester === selectedAdminSemester)
        : [],
    [adminElectiveCourses, events, rooms, selectedAdminElectiveTrack, selectedAdminSemester],
  );

  const adminTimetableEvents = useMemo(() => {
    if (viewMode !== "programme") return displayedEvents;

    const semesterEvents = displayedEvents.filter(
      (event) => event.semester === selectedAdminSemester,
    );
    const filteredEvents = semesterEvents.filter((event) => {
      const isElectiveEvent =
        /\(Elective\)/i.test(event.title) || getElectiveCourseForEvent(event, courses);
      if (!isElectiveEvent) return true;

      return (
        selectedAdminElectiveTrack !== undefined &&
        event.semester === selectedAdminSemester &&
        selectedAdminTrackCourses.some((course) => eventMatchesCourse(event, course))
      );
    });
    const fallbackCoreEvents =
      selectedAdminSemester === 1 && selectedMajor === "CS" && selectedLevel === "400"
        ? getConflictFreeTrackCoreEvents(displayedEvents, safeElectiveTracks, rooms)
        : [];
    const scheduledTrackCourseCodes = new Set(
      filteredEvents.flatMap((event) =>
        selectedAdminTrackCourses
          .filter((course) => eventMatchesCourse(event, course))
          .map((course) => normalizeCourseIdentifier(course.code)),
      ),
    );
    const generatedTrackEvents = selectedAdminTrackEvents.filter(
      (event) =>
        !selectedAdminTrackCourses.some(
          (course) =>
            eventMatchesCourse(event, course) &&
            scheduledTrackCourseCodes.has(normalizeCourseIdentifier(course.code)),
        ),
    );
    return [...filteredEvents, ...fallbackCoreEvents, ...generatedTrackEvents];
  }, [
    courses,
    displayedEvents,
    rooms,
    selectedAdminElectiveTrack,
    selectedAdminSemester,
    selectedLevel,
    selectedMajor,
    selectedAdminTrackCourses,
    selectedAdminTrackEvents,
    viewMode,
  ]);
  const programmeBaseTimetableTitle =
    selectedLevel === "100"
      ? `${selectedMajor} Level 100 Timetable · ${
          enabledLevel100Cohorts.length > 0 ? selectedCohort : "No Cohorts Enabled"
        }`
      : `${selectedMajor} Level ${selectedLevel} Timetable`;
  const selectedElectiveLabel = selectedAdminElectiveTrack
    ? `Elective Track: ${selectedAdminElectiveTrack.name}`
    : "Core Courses Only";
  const programmeTimetableTitle = `${programmeBaseTimetableTitle} · ${selectedElectiveLabel}`;

  const handleAddCourse = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const code = courseForm.code.trim();
    const title = courseForm.title.trim();
    const department = courseForm.department.trim();
    const courseFaculty = courseForm.faculty.trim();
    const weeklyHours = Number(courseForm.weeklyHours);
    const sessionDistribution = deriveSessionDistribution(weeklyHours);
    const isElective = courseForm.courseType === "Elective";
    const electiveMajor = courseForm.electiveMajor;
    const createNewTrack = courseForm.electiveTrack === createElectiveTrackOption;
    const trackName = isElective
      ? createNewTrack
        ? courseForm.newTrackName.trim()
        : courseForm.electiveTrack.trim()
      : "";
    const selectedTrack = safeElectiveTracks.find(
      (track) =>
        track.name.toLowerCase() === trackName.toLowerCase() && track.major === electiveMajor,
    );
    const semester = courseForm.electiveSemester === "1" ? 1 : 2;

    if (!code || !title || !department || !courseFaculty) {
      setCourseFormError("Enter the course code, title, department, and lecturer.");
      setCourseFormSuccess(null);
      return;
    }

    if (!departmentOptions.includes(department)) {
      setCourseFormError("Choose a department from the list.");
      setCourseFormSuccess(null);
      return;
    }

    if (
      [...courses, ...trackElectiveCourses].some(
        (course) => normalizeCourseIdentifier(course.code) === normalizeCourseIdentifier(code),
      )
    ) {
      setCourseFormError(`A course with code ${code} already exists.`);
      setCourseFormSuccess(null);
      return;
    }

    if (isElective) {
      if (!trackName) {
        setCourseFormError("Choose an elective track or enter a name for a new track.");
        setCourseFormSuccess(null);
        return;
      }

      if (
        createNewTrack &&
        safeElectiveTracks.some((track) => track.name.toLowerCase() === trackName.toLowerCase())
      ) {
        setCourseFormError("That track already exists. Choose it from the track list instead.");
        setCourseFormSuccess(null);
        return;
      }

      if (!createNewTrack && !selectedTrack) {
        setCourseFormError("Choose an existing track or select Create a new track.");
        setCourseFormSuccess(null);
        return;
      }

      const currentSemesterElectives =
        semester === 1 ? selectedTrack?.semester1 : selectedTrack?.semester2;
      if (currentSemesterElectives && currentSemesterElectives.length >= 2) {
        setCourseFormError(`That track already has two Semester ${semester} electives.`);
        setCourseFormSuccess(null);
        return;
      }
    }

    if (!Number.isInteger(weeklyHours) || weeklyHours < 1 || weeklyHours > 9) {
      setCourseFormError("Weekly hours must be a whole number between 1 and 9.");
      setCourseFormSuccess(null);
      return;
    }

    setCourses((previousCourses) => [
      ...previousCourses,
      {
        code,
        title: isElective && !/\s*\(Elective\)$/i.test(title) ? `${title} (Elective)` : title,
        department,
        credits: 0,
        lectureHours: weeklyHours,
        labHours: 0,
        weeklySessionHours: sessionDistribution,
        sessionSplit: sessionDistribution.join("+"),
        totalScheduledPeriods: weeklyHours,
        sections: 1,
        ...(isElective
          ? {
              electiveTrack: trackName,
              electiveMajor,
              electiveSemester: semester,
            }
          : {}),
        enrollment: 0,
        faculty: courseFaculty,
        requiresSplit: false,
        examPaperStatus: "Draft",
      },
    ]);
    if (isElective) {
      const semesterKey = semester === 1 ? "semester1" : "semester2";
      setElectiveTracks((previousTracks) => {
        const existingTrack = previousTracks.find(
          (track) =>
            track.name.toLowerCase() === trackName.toLowerCase() && track.major === electiveMajor,
        );
        if (existingTrack) {
          return previousTracks.map((track) =>
            track === existingTrack
              ? { ...track, [semesterKey]: [...track[semesterKey], code] }
              : track,
          );
        }

        return [
          ...previousTracks,
          {
            name: trackName,
            major: electiveMajor,
            semester1: semester === 1 ? [code] : [],
            semester2: semester === 2 ? [code] : [],
          },
        ];
      });
    }
    setCourseForm({
      code: "",
      title: "",
      department: departmentOptions[0] ?? "",
      faculty: "",
      weeklyHours: "3",
      courseType: "Core",
      electiveMajor: "CS",
      electiveTrack: "",
      newTrackName: "",
      electiveSemester: "1",
    });
    setCourseFormError(null);
    setCourseFormSuccess(
      `${code} added with ${sessionDistribution.join("+")} weekly session distribution${isElective ? ` in ${trackName} · Semester ${semester}` : ""}.`,
    );
  };

  const handleRemoveCourse = () => {
    if (!courseToRemove) return;

    const courseCode = normalizeCourseIdentifier(courseToRemove.code);
    const courseTitle = normalizeCourseIdentifier(
      courseToRemove.title.replace(/\s*\(Elective\)$/i, ""),
    );

    setCourses((previousCourses) =>
      previousCourses.filter((course) => normalizeCourseIdentifier(course.code) !== courseCode),
    );
    setTrackElectiveCourses((previousCourses) =>
      previousCourses.filter((course) => normalizeCourseIdentifier(course.code) !== courseCode),
    );
    setEvents((previousEvents) =>
      previousEvents.filter((event) => !eventMatchesCourse(event, courseToRemove)),
    );
    setExams((previousExams) =>
      previousExams.filter(
        (exam) =>
          normalizeCourseIdentifier(exam.code) !== courseCode &&
          normalizeCourseIdentifier(exam.title) !== courseTitle,
      ),
    );
    setElectiveTracks((previousTracks) =>
      previousTracks
        .map((track) => ({
          ...track,
          semester1: track.semester1.filter(
            (code) => normalizeCourseIdentifier(code) !== courseCode,
          ),
          semester2: track.semester2.filter(
            (code) => normalizeCourseIdentifier(code) !== courseCode,
          ),
        }))
        .filter((track) => track.semester1.length > 0 || track.semester2.length > 0),
    );

    showAppNotification(`Course ${courseToRemove.code} was removed.`, "success");
    setCourseFormSuccess(null);
    setCourseToRemove(null);
  };

  const openCourseEdit = (course: CourseData, source: "course" | "track-elective" = "course") => {
    const courseCode = normalizeCourseIdentifier(course.code);
    const assignedTrack = safeElectiveTracks.find((track) =>
      [...track.semester1, ...track.semester2].some(
        (code) => normalizeCourseIdentifier(code) === courseCode,
      ),
    );
    const semester =
      course.electiveSemester ??
      (assignedTrack?.semester1.some((code) => normalizeCourseIdentifier(code) === courseCode)
        ? 1
        : 2);
    const courseEnrollmentPlan = calculateCourseEnrollmentPlan(
      course,
      academicProgrammes,
      safeElectiveTracks,
      studentPopulationRecords,
      rooms,
      academicYear,
      currentSemester === "Semester 1" ? 1 : 2,
    );
    const groupLecturers = course.groupLecturers ?? {};
    const hasGroupAssignments = Object.values(groupLecturers).some((names) => names?.some(Boolean));
    const sharedLecturers = getAssignedLecturers(course).slice(0, 1);
    const editGroupLecturers =
      courseEnrollmentPlan.requiresSplit && !hasGroupAssignments && sharedLecturers.length > 0
        ? { "Group A": sharedLecturers, "Group B": sharedLecturers }
        : groupLecturers;

    setCourseEdit({
      course,
      source,
      title: course.title.replace(/\s*\(Elective\)$/i, ""),
      faculty: course.faculty,
      isCore: course.isCore !== false,
      levels: getCourseLevels(course).filter(
        (level): level is AcademicLevel =>
          level === "100" || level === "200" || level === "300" || level === "400",
      ),
      universal: course.universal ?? !course.programmes?.trim(),
      programmes: course.programmes ?? "",
      electiveTrack: assignedTrack?.name ?? course.electiveTrack ?? "",
      weeklyHours: course.lectureHours + course.labHours,
      groupLecturers: editGroupLecturers,
      semester: semester === 1 ? "1" : "2",
    });
  };

  const handleUpdateCourse = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!courseEdit) return;

    const title = courseEdit.title.trim();
    const facultyName = courseEdit.faculty.trim();
    if (!title || !facultyName || courseEdit.levels.length === 0) {
      showAppNotification(
        "Enter a course name, lecturer, and at least one academic level.",
        "error",
      );
      return;
    }
    if (!courseEdit.isCore && !courseEdit.electiveTrack.trim()) {
      showAppNotification("Select an elective track for this elective course.", "error");
      return;
    }
    if (!courseEdit.universal && getCourseMajorCodes(courseEdit.programmes, false).length === 0) {
      showAppNotification(
        "Select at least one major or choose all majors in the selected levels.",
        "error",
      );
      return;
    }
    if (
      !courseEdit.isCore &&
      !safeElectiveTracks.some(
        (track) =>
          track.name === courseEdit.electiveTrack.trim() &&
          (courseEdit.universal ||
            getCourseMajorCodes(courseEdit.programmes, false).includes(track.major)),
      )
    ) {
      showAppNotification(
        "The selected elective track must match one of the selected majors.",
        "error",
      );
      return;
    }

    const originalCourse = courseEdit.course;
    const courseCode = normalizeCourseIdentifier(originalCourse.code);
    const isElective = !courseEdit.isCore;
    const nextTitle = isElective ? `${title.replace(/\s*\(Elective\)$/i, "")} (Elective)` : title;
    const nextSemester: 1 | 2 = courseEdit.semester === "1" ? 1 : 2;
    const previousAssignedTrack = safeElectiveTracks.find((track) =>
      [...track.semester1, ...track.semester2].some(
        (code) => normalizeCourseIdentifier(code) === courseCode,
      ),
    );
    const assignedTrack = safeElectiveTracks.find(
      (track) => track.name === courseEdit.electiveTrack.trim(),
    );
    const currentSemester: 1 | 2 | undefined = previousAssignedTrack
      ? previousAssignedTrack.semester1.some(
          (code) => normalizeCourseIdentifier(code) === courseCode,
        )
        ? 1
        : 2
      : undefined;

    const oldTitle = originalCourse.title.replace(/\s*\(Elective\)$/i, "");
    const nextTitleBase = nextTitle.replace(/\s*\(Elective\)$/i, "");
    const usesGroupLecturers = Boolean(courseEditEnrollmentPlan?.requiresSplit);
    const nextGroupLecturers = usesGroupLecturers ? courseEdit.groupLecturers : {};
    const nextFaculty = usesGroupLecturers ? "Unassigned" : facultyName;
    if (courseEdit.source === "course") {
      const eventsUpdated = setEvents((previousEvents) =>
        previousEvents.map((event) => {
          if (!eventMatchesCourse(event, originalCourse)) return event;
          const titleIndex = event.title.toLowerCase().indexOf(oldTitle.toLowerCase());
          const updatedTitle =
            titleIndex < 0
              ? event.title
              : `${event.title.slice(0, titleIndex)}${nextTitleBase}${event.title.slice(titleIndex + oldTitle.length)}`;
          return {
            ...event,
            title: updatedTitle,
            person: getCourseLecturerForGroup(
              { faculty: nextFaculty, groupLecturers: nextGroupLecturers },
              event.group && event.group !== "All" ? event.group : undefined,
            ),
            level: courseEdit.levels[0],
            levels: courseEdit.levels,
            major: courseEdit.universal
              ? "ALL"
              : (getCourseMajorCodes(courseEdit.programmes, false)[0] ?? event.major),
            majors: courseEdit.universal
              ? ["ALL"]
              : getCourseMajorCodes(courseEdit.programmes, false),
            span: event.span,
            ...(isElective ? { semester: nextSemester } : {}),
          };
        }),
      );
      if (!eventsUpdated) return;
    }

    if (
      assignedTrack &&
      (previousAssignedTrack?.name !== assignedTrack.name || currentSemester !== nextSemester)
    ) {
      const targetCodes = nextSemester === 1 ? assignedTrack.semester1 : assignedTrack.semester2;
      if (targetCodes.length >= 2) {
        showAppNotification(
          `The ${assignedTrack.name} track already has two Semester ${nextSemester} electives.`,
          "error",
        );
        return;
      }

      setElectiveTracks((previousTracks) =>
        previousTracks.map((track) =>
          track.name === previousAssignedTrack?.name || track.name === assignedTrack.name
            ? {
                ...track,
                semester1: track.semester1.filter(
                  (code) => normalizeCourseIdentifier(code) !== courseCode,
                ),
                semester2: track.semester2.filter(
                  (code) => normalizeCourseIdentifier(code) !== courseCode,
                ),
                [nextSemester === 1 ? "semester1" : "semester2"]:
                  track.name === assignedTrack.name
                    ? [...targetCodes, originalCourse.code]
                    : track[nextSemester === 1 ? "semester1" : "semester2"],
              }
            : track,
        ),
      );
    } else if (!isElective && previousAssignedTrack) {
      setElectiveTracks((previousTracks) =>
        previousTracks.map((track) =>
          track.name === previousAssignedTrack.name
            ? {
                ...track,
                semester1: track.semester1.filter(
                  (code) => normalizeCourseIdentifier(code) !== courseCode,
                ),
                semester2: track.semester2.filter(
                  (code) => normalizeCourseIdentifier(code) !== courseCode,
                ),
              }
            : track,
        ),
      );
    }

    const updateCourse = (course: CourseData): CourseData =>
      normalizeCourseIdentifier(course.code) === courseCode
        ? {
            ...course,
            title: nextTitle,
            faculty: nextFaculty,
            ...(isElective
              ? {
                  ...(assignedTrack ? { electiveTrack: assignedTrack.name } : {}),
                  electiveMajor: assignedTrack?.major,
                  electiveSemester: nextSemester,
                }
              : {}),
            isCore: courseEdit.isCore,
            level: courseEdit.levels[0],
            levels: courseEdit.levels,
            universal: courseEdit.universal,
            programmes: courseEdit.programmes,
            lectureHours: courseEdit.weeklyHours,
            labHours: 0,
            weeklySessionHours: deriveSessionDistribution(courseEdit.weeklyHours),
            sessionSplit: deriveSessionDistribution(courseEdit.weeklyHours).join("+"),
            totalScheduledPeriods: courseEdit.weeklyHours,
            sections: 1,
            groupLecturers: nextGroupLecturers,
          }
        : course;
    if (courseEdit.source === "track-elective") {
      setTrackElectiveCourses((previousCourses) => previousCourses.map(updateCourse));
    } else {
      setCourses((previousCourses) => previousCourses.map(updateCourse));
    }
    if (courseEdit.source === "course") {
      setExams((previousExams) =>
        previousExams.map((exam) =>
          normalizeCourseIdentifier(exam.code) === courseCode ||
          normalizeCourseIdentifier(exam.title) === normalizeCourseIdentifier(oldTitle)
            ? { ...exam, title: nextTitleBase }
            : exam,
        ),
      );
    }
    showAppNotification(`Course ${originalCourse.code} updated.`, "success");
    setCourseEdit(null);
  };

  const handleSaveLecturer = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editingLecturerCode) return;

    const lecturer = lecturerDraft.trim();
    if (!lecturer) {
      showAppNotification("Enter a lecturer name before saving.", "error");
      return;
    }

    const course = courses.find(
      (item) => normalizeCourseIdentifier(item.code) === editingLecturerCode,
    );
    if (!course) {
      showAppNotification("That course is no longer available.", "error");
      setEditingLecturerCode(null);
      setLecturerDraft("");
      return;
    }

    const hasSplitGroups =
      course.requiresSplit ||
      Object.values(course.groupLecturers ?? {}).some((names) => names?.some(Boolean));
    const updatedCourse = hasSplitGroups
      ? {
          ...course,
          faculty: "Unassigned",
          groupLecturers: {
            "Group A": [lecturer],
            "Group B": [lecturer],
          },
        }
      : { ...course, faculty: lecturer, groupLecturers: {} };
    const eventsUpdated = setEvents((previousEvents) =>
      previousEvents.map((event) =>
        eventMatchesCourse(event, course)
          ? {
              ...event,
              person: getCourseLecturerForGroup(
                updatedCourse,
                event.group && event.group !== "All" ? event.group : undefined,
              ),
            }
          : event,
      ),
    );
    if (!eventsUpdated) return;
    setCourses((previousCourses) =>
      previousCourses.map((item) =>
        normalizeCourseIdentifier(item.code) === editingLecturerCode ? updatedCourse : item,
      ),
    );
    showAppNotification(`Lecturer updated for ${course.code}.`, "success");
    setEditingLecturerCode(null);
    setLecturerDraft("");
  };

  const handleAddElectiveToTrack = (trackName: string, semester: 1 | 2) => {
    const selectionKey = `${trackName}:${semester}`;
    const courseCode = trackCourseSelections[selectionKey];
    const track = safeElectiveTracks.find((item) => item.name === trackName);
    const course = adminElectiveCourses.find(
      (item) => normalizeCourseIdentifier(item.code) === normalizeCourseIdentifier(courseCode),
    );

    if (!track || !course) {
      showAppNotification("Choose an elective course to add to the track.", "error");
      return;
    }

    if ((course.electiveMajor ?? "CS") !== track.major) {
      showAppNotification(
        `This elective is under ${course.electiveMajor ?? "CS"}. Update its major before adding it to this track.`,
        "error",
      );
      return;
    }

    const semesterCodes = semester === 1 ? track.semester1 : track.semester2;
    if (semesterCodes.length >= 2) {
      showAppNotification(`A track can have at most two Semester ${semester} electives.`, "error");
      return;
    }

    const normalizedCode = normalizeCourseIdentifier(course.code);
    if (
      [...track.semester1, ...track.semester2].some(
        (code) => normalizeCourseIdentifier(code) === normalizedCode,
      )
    ) {
      showAppNotification("That elective is already assigned to this track.", "error");
      return;
    }

    const assignedToAnotherTrack =
      course.electiveTrack !== undefined &&
      course.electiveTrack !== trackName &&
      safeElectiveTracks.some(
        (item) =>
          item.name === course.electiveTrack &&
          [...item.semester1, ...item.semester2].some(
            (code) => normalizeCourseIdentifier(code) === normalizedCode,
          ),
      );
    if (assignedToAnotherTrack) {
      showAppNotification("Remove this elective from its current track before moving it.", "error");
      return;
    }

    setElectiveTracks((previousTracks) =>
      previousTracks.map((item) =>
        item.name === trackName
          ? {
              ...item,
              [semester === 1 ? "semester1" : "semester2"]: [...semesterCodes, course.code],
            }
          : item,
      ),
    );
    const assignElective = (item: CourseData): CourseData =>
      normalizeCourseIdentifier(item.code) === normalizedCode
        ? {
            ...item,
            electiveTrack: trackName,
            electiveMajor: track.major,
            electiveSemester: semester,
          }
        : item;
    const hasCourseEntry = courses.some(
      (item) =>
        normalizeCourseIdentifier(item.code) === normalizedCode &&
        (/\(Elective\)/i.test(item.title) || item.electiveTrack !== undefined),
    );
    if (hasCourseEntry) {
      setCourses((previousCourses) => previousCourses.map(assignElective));
    } else {
      setTrackElectiveCourses((previousCourses) => previousCourses.map(assignElective));
    }
    setTrackCourseSelections((previous) => ({ ...previous, [selectionKey]: "" }));
    showAppNotification(`${course.title} added to ${trackName} · Semester ${semester}.`, "success");
  };

  const handleUpdateTrackMajor = (trackName: string, major: Programme) => {
    const track = safeElectiveTracks.find((item) => item.name === trackName);
    if (!track || track.major === major) return;

    const assignedCodes = new Set(
      [...track.semester1, ...track.semester2].map(normalizeCourseIdentifier),
    );
    setElectiveTracks((previousTracks) =>
      previousTracks.map((item) => (item.name === trackName ? { ...item, major } : item)),
    );
    setCourses((previousCourses) =>
      previousCourses.map((course) =>
        assignedCodes.has(normalizeCourseIdentifier(course.code)) &&
        (/\(Elective\)/i.test(course.title) || course.electiveTrack !== undefined)
          ? { ...course, electiveMajor: major }
          : course,
      ),
    );
    setTrackElectiveCourses((previousCourses) =>
      previousCourses.map((course) =>
        assignedCodes.has(normalizeCourseIdentifier(course.code))
          ? { ...course, electiveMajor: major }
          : course,
      ),
    );
    showAppNotification(`${trackName} is now under ${major}.`, "success");
  };

  const handleRemoveElectiveFromTrack = (
    trackName: string,
    semester: 1 | 2,
    courseCode: string,
  ) => {
    const normalizedCode = normalizeCourseIdentifier(courseCode);
    setElectiveTracks((previousTracks) =>
      previousTracks.map((track) =>
        track.name === trackName
          ? {
              ...track,
              [semester === 1 ? "semester1" : "semester2"]: track[
                semester === 1 ? "semester1" : "semester2"
              ].filter((code) => normalizeCourseIdentifier(code) !== normalizedCode),
            }
          : track,
      ),
    );
    const course = adminElectiveCourses.find(
      (item) => normalizeCourseIdentifier(item.code) === normalizedCode,
    );
    showAppNotification(
      `${course?.title ?? courseCode} removed from ${trackName} · Semester ${semester}. The course remains in the catalogue.`,
      "success",
    );
  };

  const renderTrackSemester = (
    track: ElectiveTrack,
    semester: 1 | 2,
    courseCodes: string[],
    availableCourses: CourseData[],
  ) => {
    const selectionKey = `${track.name}:${semester}`;
    return (
      <section className="track-semester-assignment" key={selectionKey}>
        <div className="track-semester-heading">
          <strong>Semester {semester}</strong>
          <span>{courseCodes.length}/2 electives</span>
        </div>
        <div className="track-elective-list">
          {courseCodes.length > 0 ? (
            courseCodes.map((code) => {
              const course = adminElectiveCourses.find(
                (item) => normalizeCourseIdentifier(item.code) === normalizeCourseIdentifier(code),
              );
              const courseName = course?.title.replace(/\s*\(Elective\)$/i, "") ?? code;
              return (
                <div className="track-elective-row" key={normalizeCourseIdentifier(code)}>
                  <span>
                    <strong>
                      <HighlightedCourseName name={courseName} query={courseSearch} />
                    </strong>
                    <small>{code}</small>
                  </span>
                  <div className="track-elective-actions">
                    {course && (
                      <button
                        type="button"
                        className="course-inline-action course-inline-action--secondary"
                        aria-label={`Update ${courseName} in ${track.name} Semester ${semester}`}
                        onClick={() =>
                          openCourseEdit(
                            course,
                            trackElectiveCourses.some((item) => item === course)
                              ? "track-elective"
                              : "course",
                          )
                        }
                      >
                        Update
                      </button>
                    )}
                    <button
                      type="button"
                      className="course-remove-btn"
                      aria-label={`Remove ${courseName} from ${track.name} Semester ${semester}`}
                      onClick={() => handleRemoveElectiveFromTrack(track.name, semester, code)}
                    >
                      Remove from track
                    </button>
                  </div>
                </div>
              );
            })
          ) : (
            <p className="track-empty-electives">No electives assigned.</p>
          )}
        </div>
        {courseCodes.length < 2 && (
          <form
            className="track-elective-add-form"
            onSubmit={(event) => {
              event.preventDefault();
              handleAddElectiveToTrack(track.name, semester);
            }}
          >
            <select
              value={trackCourseSelections[selectionKey] ?? ""}
              onChange={(event) =>
                setTrackCourseSelections((previous) => ({
                  ...previous,
                  [selectionKey]: event.target.value,
                }))
              }
              aria-label={`Elective to add to ${track.name} Semester ${semester}`}
              disabled={availableCourses.length === 0}
            >
              <option value="">
                {availableCourses.length > 0
                  ? "Choose an elective course"
                  : "No electives available"}
              </option>
              {availableCourses.map((course) => (
                <option key={course.code} value={course.code}>
                  {course.title.replace(/\s*\(Elective\)$/i, "")} · {course.code}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="course-inline-action"
              disabled={!trackCourseSelections[selectionKey] || availableCourses.length === 0}
            >
              Add elective
            </button>
          </form>
        )}
      </section>
    );
  };

  const handleResetSettings = () => {
    const defaultStart = "2026-01-19";
    setAcademicYear("2025/26");
    setCurrentSemester("Semester 1");
    setTeachingWeeks(DEFAULT_TEACHING_WEEKS);
    setSemesterStartDate(defaultStart);
    setSemesterEndDate(computeSemesterEndDate(defaultStart, DEFAULT_TEACHING_WEEKS));
    setCohortOneEnabled(true);
    setCohortTwoEnabled(true);
    setSaturdayEnabled(false);
    setTimingTemplate(DEFAULT_TIMING_TEMPLATE);
    showAppNotification("Reset calendar and timing settings to defaults.", "info");
  };

  const handleUpdateLecturerApproval = (reviewedLecturer: FacultyMember) => {
    const now = new Date().toISOString();
    setFaculty((prev) =>
      prev.map((item) =>
        item.id === reviewedLecturer.id
          ? item.adminApproved
            ? {
                ...item,
                adminApproved: false,
                adminApprovedAt: null,
                approvalStatus: "Lecturer confirmed",
              }
            : approveTimetable(item, "Admin", now)
          : item,
      ),
    );
    showAppNotification(
      reviewedLecturer.adminApproved
        ? `Revoked approval for ${reviewedLecturer.name}.`
        : `Approved ${reviewedLecturer.name}'s timetable.`,
      "success",
    );
  };

  // Global Admin Undo / Redo History Stack
  type AdminSnapshot = {
    courses: CourseData[];
    faculty: FacultyMember[];
    rooms: RoomFacility[];
    events: TimetableEvent[];
    currentSemester: "Semester 1" | "Semester 2";
    academicYear: string;
    saturdayEnabled: boolean;
  };
  const [undoStack, setUndoStack] = useState<AdminSnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<AdminSnapshot[]>([]);
  const isTimeTravelingRef = useRef(false);
  const lastSnapshotRef = useRef<AdminSnapshot>({
    courses,
    faculty,
    rooms,
    events,
    currentSemester,
    academicYear,
    saturdayEnabled,
  });

  useEffect(() => {
    const current: AdminSnapshot = {
      courses,
      faculty,
      rooms,
      events,
      currentSemester,
      academicYear,
      saturdayEnabled,
    };
    const prev = lastSnapshotRef.current;
    const changed =
      prev.courses !== current.courses ||
      prev.faculty !== current.faculty ||
      prev.rooms !== current.rooms ||
      prev.events !== current.events ||
      prev.currentSemester !== current.currentSemester ||
      prev.academicYear !== current.academicYear ||
      prev.saturdayEnabled !== current.saturdayEnabled;

    if (!changed) return;

    if (isTimeTravelingRef.current) {
      isTimeTravelingRef.current = false;
      lastSnapshotRef.current = current;
      return;
    }

    setUndoStack((stack) => [...stack.slice(-39), prev]);
    setRedoStack([]);
    lastSnapshotRef.current = current;
  }, [courses, faculty, rooms, events, currentSemester, academicYear, saturdayEnabled]);

  const applySnapshot = (snap: AdminSnapshot) => {
    if (!setEvents(snap.events)) return false;
    isTimeTravelingRef.current = true;
    setCourses(snap.courses);
    setFaculty(snap.faculty);
    setRooms(snap.rooms);
    setCurrentSemester(snap.currentSemester);
    setAcademicYear(snap.academicYear);
    setSaturdayEnabled(snap.saturdayEnabled);
    return true;
  };

  const handleAdminUndo = () => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    const current = lastSnapshotRef.current;
    if (!applySnapshot(previous)) return;
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((s) => [...s.slice(-39), current]);
    showAppNotification("Undid last admin action (auto-saved).", "info");
  };

  const handleAdminRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    const current = lastSnapshotRef.current;
    if (!applySnapshot(next)) return;
    setRedoStack((s) => s.slice(0, -1));
    setUndoStack((s) => [...s.slice(-39), current]);
    showAppNotification("Redid admin action (auto-saved).", "info");
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleAdminRedo();
        else handleAdminUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        handleAdminRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  return (
    <main className="portal admin-portal">
      <Header
        role="Admin"
        onLogout={onLogout}
        term={`${safeCurrentSemester} · ${academicYear}`}
        navItems={adminNav.map(([label, icon]) => ({
          id: label,
          label,
          icon,
          badge: label === "Overview" && conflictCount > 0 ? conflictCount : undefined,
        }))}
        activeTab={activeTab}
        onNavigate={navigate}
      />

      <div key={animKey} className={`portal-content page-slide page-slide--${direction}`}>
        {/* Global Admin Cloud Sync Bar */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: "10px",
            marginBottom: "16px",
            padding: "8px 14px",
            borderRadius: "10px",
            border: "1px solid var(--border)",
            background: "rgba(255, 255, 255, 0.85)",
            backdropFilter: "blur(8px)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "12px" }}>
            <span
              style={{
                width: "8px",
                height: "8px",
                borderRadius: "50%",
                background:
                  autoSaveStatus === "saving"
                    ? "#f59e0b"
                    : autoSaveStatus === "error" || autoSaveStatus === "conflict"
                      ? "#dc2626"
                      : cloudStatus === "connected"
                        ? "#16a34a"
                        : "#111",
              }}
            />
            <strong>
              {autoSaveStatus === "saving"
                ? "Saving changes..."
                : autoSaveStatus === "conflict"
                  ? "Workspace changed elsewhere · Reload before saving"
                  : autoSaveStatus === "error"
                    ? "Cloud save failed · Changes may not be synced"
                    : cloudStatus === "error"
                      ? "Cloud unavailable · Saved locally"
                      : cloudStatus === "connected"
                        ? "Cloud synced"
                        : cloudStatus === "checking"
                          ? "Checking cloud sync..."
                          : "Local mode"}
            </strong>
          </div>
          {(autoSaveStatus === "error" || autoSaveStatus === "conflict") && (
            <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
              {autoSaveStatus === "error" && (
                <button type="button" className="spreadsheet-btn" onClick={onRetryCloudSync}>
                  Retry sync
                </button>
              )}
              {autoSaveStatus === "conflict" && (
                <button
                  type="button"
                  className="spreadsheet-btn"
                  onClick={() => setReloadConfirmOpen(true)}
                >
                  Reload latest workspace
                </button>
              )}
            </div>
          )}
        </div>

        {/* =========================================================================
            TAB 1: OVERVIEW DASHBOARD
            ========================================================================= */}
        {activeTab === "Overview" && (
          <>
            <PageHeading
              eyebrow="ADMINISTRATION · OVERVIEW"
              title="Admin Dashboard."
              copy="Manage term timetables, lecturer approvals, and schedule clashes."
              action={
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  {courses.length > 0 && faculty.length > 0 && (
                    <button
                      type="button"
                      className="spreadsheet-btn"
                      onClick={() => navigate("Settings")}
                      title="Upload Courses or Lecturers spreadsheets"
                    >
                      <Icon name="cloud-upload" /> Upload Spreadsheets
                    </button>
                  )}
                  {courses.length > 0 && (
                    <button
                      type="button"
                      className="spreadsheet-btn spreadsheet-btn--accent"
                      onClick={() => setAutoGenModalOpen(true)}
                      title="Assign courses to levels & auto-generate schedule"
                    >
                      <Icon name="calendar-03" /> Auto-Generate Schedule
                    </button>
                  )}
                  <button
                    type="button"
                    className="spreadsheet-btn spreadsheet-btn--primary"
                    onClick={() => setAcademicRolloverModalOpen(true)}
                    title="End current semester or execute academic year rollover"
                  >
                    <Icon name="refresh" /> End Term / Rollover
                  </button>
                </div>
              }
            />

            {/* Onboarding Flow when Courses or Lecturers are not yet uploaded */}
            {courses.length === 0 || faculty.length === 0 ? (
              <section className="settings-upload-section" style={{ marginBottom: "24px" }}>
                <div className="settings-upload-intro">
                  <span className="settings-upload-eyebrow">GETTING STARTED</span>
                  <h3>Set up your timetable in 3 steps</h3>
                  <p>
                    Upload your <strong>Courses</strong> and <strong>Lecturers</strong> spreadsheets
                    below (and <strong>Classrooms</strong> if needed), then generate your
                    timetables.
                  </p>
                </div>

                <div
                  className="settings-upload-cards-grid"
                  style={{ gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))" }}
                >
                  {/* Step 1: Upload Courses */}
                  <div
                    className={`settings-upload-card ${
                      onboardingDragTarget === "courses" ? "is-drag-over" : ""
                    }`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setOnboardingDragTarget("courses");
                    }}
                    onDragLeave={() => setOnboardingDragTarget(null)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setOnboardingDragTarget(null);
                      const file = e.dataTransfer.files?.[0];
                      if (file && onboardingCourseInputRef.current) {
                        const dt = new DataTransfer();
                        dt.items.add(file);
                        onboardingCourseInputRef.current.files = dt.files;
                        onboardingCourseInputRef.current.dispatchEvent(
                          new Event("change", { bubbles: true }),
                        );
                      }
                    }}
                  >
                    <div className="upload-card-top">
                      <div className="upload-card-header">
                        <div className="upload-card-icon-box" aria-hidden="true">
                          <Icon name="book-open-01" />
                        </div>
                        <div className="upload-card-heading-group">
                          <h4 className="upload-card-title">1. Courses Spreadsheet</h4>
                          <span className="upload-card-badge">
                            {courses.length > 0 ? `${courses.length} ready` : "Required"}
                          </span>
                        </div>
                      </div>
                      <p className="upload-card-desc">
                        Upload your courses file (.xlsx or .csv) with course codes, levels, and
                        programmes.
                      </p>
                    </div>
                    <input
                      type="file"
                      ref={onboardingCourseInputRef}
                      style={{ display: "none" }}
                      accept=".csv, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel"
                      onChange={handleOnboardingCourseUpload}
                    />
                    <div
                      className="upload-dropzone"
                      onClick={() => onboardingCourseInputRef.current?.click()}
                      role="button"
                      tabIndex={0}
                    >
                      <i className="hgi-stroke hgi-cloud-upload" aria-hidden="true" />
                      <span>
                        {isOnboardingUploadingCourses
                          ? "Processing courses..."
                          : "Drop courses .xlsx / .csv or click"}
                      </span>
                    </div>
                    <div className="upload-card-actions">
                      <button
                        type="button"
                        className="upload-btn upload-btn--primary"
                        onClick={() => onboardingCourseInputRef.current?.click()}
                        disabled={isOnboardingUploadingCourses}
                      >
                        {isOnboardingUploadingCourses ? "Uploading..." : "Upload Courses"}
                      </button>
                      {courses.length > 0 && (
                        <button
                          type="button"
                          className="upload-btn"
                          onClick={() => navigate("Academics")}
                        >
                          View Courses
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Step 2: Upload Lecturers */}
                  <div
                    className={`settings-upload-card ${
                      onboardingDragTarget === "lecturers" ? "is-drag-over" : ""
                    }`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setOnboardingDragTarget("lecturers");
                    }}
                    onDragLeave={() => setOnboardingDragTarget(null)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setOnboardingDragTarget(null);
                      const file = e.dataTransfer.files?.[0];
                      if (file && onboardingLecturerInputRef.current) {
                        const dt = new DataTransfer();
                        dt.items.add(file);
                        onboardingLecturerInputRef.current.files = dt.files;
                        onboardingLecturerInputRef.current.dispatchEvent(
                          new Event("change", { bubbles: true }),
                        );
                      }
                    }}
                  >
                    <div className="upload-card-top">
                      <div className="upload-card-header">
                        <div className="upload-card-icon-box" aria-hidden="true">
                          <Icon name="user-group" />
                        </div>
                        <div className="upload-card-heading-group">
                          <h4 className="upload-card-title">2. Lecturers Spreadsheet</h4>
                          <span className="upload-card-badge">
                            {faculty.length > 0 ? `${faculty.length} ready` : "Required"}
                          </span>
                        </div>
                      </div>
                      <p className="upload-card-desc">
                        Upload your lecturers file (.xlsx or .csv) with names, departments, and
                        emails.
                      </p>
                    </div>
                    <input
                      type="file"
                      ref={onboardingLecturerInputRef}
                      style={{ display: "none" }}
                      accept=".csv, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel"
                      onChange={handleOnboardingLecturerUpload}
                    />
                    <div
                      className="upload-dropzone"
                      onClick={() => onboardingLecturerInputRef.current?.click()}
                      role="button"
                      tabIndex={0}
                    >
                      <i className="hgi-stroke hgi-cloud-upload" aria-hidden="true" />
                      <span>
                        {isOnboardingUploadingLecturers
                          ? "Processing lecturers..."
                          : "Drop lecturers .xlsx / .csv or click"}
                      </span>
                    </div>
                    <div className="upload-card-actions">
                      <button
                        type="button"
                        className="upload-btn upload-btn--primary"
                        onClick={() => onboardingLecturerInputRef.current?.click()}
                        disabled={isOnboardingUploadingLecturers}
                      >
                        {isOnboardingUploadingLecturers ? "Uploading..." : "Upload Lecturers"}
                      </button>
                      {faculty.length > 0 && (
                        <button
                          type="button"
                          className="upload-btn"
                          onClick={() => {
                            setOpenLecturersOnCourses(true);
                            navigate("Academics");
                          }}
                        >
                          Manage Lecturers
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Step 3: Upload Classrooms & Specialized Labs */}
                  <div
                    className={`settings-upload-card ${
                      onboardingDragTarget === "rooms" ? "is-drag-over" : ""
                    }`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setOnboardingDragTarget("rooms");
                    }}
                    onDragLeave={() => setOnboardingDragTarget(null)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setOnboardingDragTarget(null);
                      const file = e.dataTransfer.files?.[0];
                      if (file && onboardingRoomInputRef.current) {
                        const dt = new DataTransfer();
                        dt.items.add(file);
                        onboardingRoomInputRef.current.files = dt.files;
                        onboardingRoomInputRef.current.dispatchEvent(
                          new Event("change", { bubbles: true }),
                        );
                      }
                    }}
                  >
                    <div className="upload-card-top">
                      <div className="upload-card-header">
                        <div className="upload-card-icon-box" aria-hidden="true">
                          <Icon name="building-03" />
                        </div>
                        <div className="upload-card-heading-group">
                          <h4 className="upload-card-title">3. Classrooms (Optional)</h4>
                          <span className="upload-card-badge">{rooms.length} ready</span>
                        </div>
                      </div>
                      <p className="upload-card-desc">
                        Upload classrooms and labs (.xlsx or .csv) with room names and seat
                        capacities.
                      </p>
                    </div>
                    <input
                      type="file"
                      ref={onboardingRoomInputRef}
                      style={{ display: "none" }}
                      accept=".csv, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel"
                      onChange={handleOnboardingRoomUpload}
                    />
                    <div
                      className="upload-dropzone"
                      onClick={() => onboardingRoomInputRef.current?.click()}
                      role="button"
                      tabIndex={0}
                    >
                      <i className="hgi-stroke hgi-cloud-upload" aria-hidden="true" />
                      <span>
                        {isOnboardingUploadingRooms
                          ? "Processing classrooms..."
                          : "Drop classrooms .xlsx / .csv or click"}
                      </span>
                    </div>
                    <div className="upload-card-actions">
                      <button
                        type="button"
                        className="upload-btn upload-btn--primary"
                        onClick={() => onboardingRoomInputRef.current?.click()}
                        disabled={isOnboardingUploadingRooms}
                      >
                        {isOnboardingUploadingRooms ? "Uploading..." : "Upload Classrooms"}
                      </button>
                      <button
                        type="button"
                        className="upload-btn"
                        onClick={() => navigate("Facilities")}
                      >
                        Edit Rooms
                      </button>
                    </div>
                  </div>
                </div>

                {courses.length > 0 && (
                  <div
                    style={{
                      marginTop: "16px",
                      display: "flex",
                      justifyContent: "flex-end",
                      gap: "10px",
                      flexWrap: "wrap",
                    }}
                  >
                    <button
                      type="button"
                      className="primary-action"
                      onClick={() => setAutoGenModalOpen(true)}
                    >
                      <Icon name="calendar-03" /> Generate Timetables for All Levels{" "}
                      <Icon name="arrow-right-01" />
                    </button>
                  </div>
                )}
              </section>
            ) : (
              <>
                {/* Schedule Status Summary */}
                <div className="health-gauge-card">
                  <div className="gauge-content">
                    <span className="eyebrow-mini">
                      {safeCurrentSemester} · {academicYear}
                    </span>
                    <h3>
                      {totalSessions === 0
                        ? "No timetable generated yet"
                        : conflictCount === 0
                          ? "All scheduled classes are conflict-free"
                          : `${conflictCount} schedule ${conflictCount === 1 ? "clash needs" : "clashes need"} attention`}
                    </h3>
                    <p>
                      {totalSessions > 0
                        ? `${conflictFreeSessions} of ${totalSessions} weekly sessions have no clashes.`
                        : `${courses.length} courses and ${totalFacultyCount} lecturers are ready to schedule.`}
                    </p>
                    <div className="gauge-pill-row">
                      <span className="gauge-pill">
                        <Icon name="calendar-03" /> {totalSessions} weekly sessions
                      </span>
                      <span className="gauge-pill">
                        <Icon name="clock-01" /> {timeSlots.length} periods/day
                      </span>
                    </div>
                  </div>
                  <div className="gauge-ring-wrap">
                    <div className="gauge-ring-number">
                      {totalSessions > 0 ? `${healthPercentage}%` : "0 sessions"}
                    </div>
                    <button
                      className="primary-action"
                      onClick={() =>
                        totalSessions === 0 ? setAutoGenModalOpen(true) : navigate("Timetables")
                      }
                    >
                      {totalSessions === 0
                        ? "Generate Timetable"
                        : conflictCount > 0
                          ? "Resolve Clashes"
                          : "View Timetables"}{" "}
                      <Icon name="arrow-right-01" />
                    </button>
                  </div>
                </div>

                {/* Metrics */}
                <div className="metrics">
                  {[
                    {
                      label: "Courses",
                      value: courses.length.toString(),
                      detail: `${new Set(courses.map((c) => c.department)).size} departments`,
                      onOpen: () => navigate("Academics"),
                    },
                    {
                      label: "Classrooms",
                      value: rooms.length.toString(),
                      detail:
                        maintenanceRoomCount > 0
                          ? `${operationalRoomCount} operational · ${maintenanceRoomCount} in maintenance`
                          : `${operationalRoomCount} operational`,
                      onOpen: () => navigate("Facilities"),
                    },
                    {
                      label: "Lecturers",
                      value: totalFacultyCount.toString(),
                      detail: `${confirmedFacultyCount} confirmed · ${approvedFacultyCount} approved`,
                      onOpen: () => {
                        setOpenLecturersOnCourses(true);
                        navigate("Academics");
                      },
                    },
                    {
                      label: "Schedule clashes",
                      value: conflictCount.toString(),
                      detail: conflictCount === 0 ? "No conflicts" : "Click to review",
                      onOpen: () => navigate("Timetables"),
                      attention: conflictCount > 0,
                    },
                  ].map((metric) => (
                    <article
                      key={metric.label}
                      className={metric.attention ? "attention" : ""}
                      role="button"
                      tabIndex={0}
                      style={{ cursor: "pointer" }}
                      onClick={metric.onOpen}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          metric.onOpen();
                        }
                      }}
                    >
                      <span>{metric.label}</span>
                      <strong>{metric.value}</strong>
                      <small>{metric.detail}</small>
                    </article>
                  ))}
                </div>

                {/* Lecturer Sign-Off & Approval Tracker */}
                <div className="admin-grid" style={{ marginTop: "24px" }}>
                  <section className="operations">
                    <div className="section-title">
                      <div>
                        <span>LECTURER TIMETABLE APPROVALS</span>
                        <h3>Sign-Off &amp; Review</h3>
                      </div>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "8px",
                          flexWrap: "wrap",
                        }}
                      >
                        <span className="muted-label">
                          {confirmedFacultyCount} confirmed · {approvedFacultyCount} approved
                        </span>
                        {faculty.some((f) => f.confirmed && !f.adminApproved) && (
                          <button
                            type="button"
                            className="spreadsheet-btn spreadsheet-btn--primary"
                            onClick={() => {
                              const now = new Date().toISOString();
                              setFaculty((prev) =>
                                prev.map((item) =>
                                  item.confirmed && !item.adminApproved
                                    ? approveTimetable(item, "Admin", now)
                                    : item,
                                ),
                              );
                              showAppNotification(
                                "Approved all confirmed lecturer timetables.",
                                "success",
                              );
                            }}
                          >
                            Approve All Confirmed
                          </button>
                        )}
                      </div>
                    </div>
                    <div style={{ display: "grid", gap: "10px", marginTop: "12px" }}>
                      {prioritizedFaculty.slice(0, 6).map((f) => {
                        const scheduledHours = semesterEvents
                          .filter((ev) => eventIncludesLecturer(ev, f.name))
                          .reduce((sum, ev) => sum + (ev.span || 1), 0);
                        const displayHours = scheduledHours > 0 ? scheduledHours : f.loadHours;
                        const details = [
                          f.department,
                          f.email || "",
                          displayHours > 0 ? `${displayHours} hrs/wk` : "",
                        ].filter(Boolean);

                        return (
                          <div
                            key={f.id}
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              flexWrap: "wrap",
                              gap: "10px",
                              padding: "10px 14px",
                              background: "#fff",
                              border: "1px solid #e5e5e5",
                              borderRadius: "8px",
                            }}
                          >
                            <div>
                              <strong style={{ fontSize: "13px", display: "block" }}>
                                {f.name}
                              </strong>
                              <span style={{ fontSize: "11px", color: "#666", display: "block" }}>
                                {details.join(" · ")}
                              </span>
                              {f.unavailability.length > 0 && (
                                <span
                                  style={{ fontSize: "11px", color: "#b42318", fontWeight: 600 }}
                                >
                                  Unavailable: {formatUnavailabilityString(f.unavailability)}
                                </span>
                              )}
                            </div>
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: "8px",
                                flexWrap: "wrap",
                              }}
                            >
                              {f.adminApproved ? (
                                <span className="badge-confirmed">
                                  <Icon name="checkmark-circle-02" /> Approved
                                </span>
                              ) : f.confirmed ? (
                                <span
                                  className="badge-confirmed"
                                  style={{
                                    background: "#f0fdf4",
                                    color: "#166534",
                                    borderColor: "#bbf7d0",
                                  }}
                                >
                                  <Icon name="checkmark-circle-02" /> Ready for Review
                                </span>
                              ) : f.approvalStatus === "Revision requested" ? (
                                <span className="badge-pending">
                                  <Icon name="clock-01" /> Revision Requested
                                </span>
                              ) : (
                                <span className="badge-pending">
                                  <Icon name="clock-01" /> Awaiting Lecturer
                                </span>
                              )}
                              <button
                                type="button"
                                style={{
                                  fontSize: "11px",
                                  padding: "4px 8px",
                                  border: "1px solid #ccc",
                                  background: "#fff",
                                  borderRadius: "4px",
                                  cursor: "pointer",
                                }}
                                onClick={() => {
                                  setViewMode("lecturer");
                                  setSelectedLecturer(f.name);
                                  navigate("Timetables");
                                }}
                              >
                                Schedule
                              </button>
                              {(f.confirmed || f.adminApproved) && (
                                <button
                                  type="button"
                                  style={{
                                    fontSize: "11px",
                                    padding: "4px 8px",
                                    border:
                                      f.confirmed && !f.adminApproved
                                        ? "1px solid #111"
                                        : "1px solid #ccc",
                                    background:
                                      f.confirmed && !f.adminApproved ? "#111" : "#fafafa",
                                    color: f.confirmed && !f.adminApproved ? "#fff" : "#111",
                                    borderRadius: "4px",
                                    cursor: "pointer",
                                    fontWeight: 600,
                                  }}
                                  onClick={() => {
                                    const now = new Date().toISOString();
                                    setFaculty((prev) =>
                                      prev.map((item) => {
                                        if (item.id !== f.id) return item;
                                        if (item.adminApproved) {
                                          return {
                                            ...item,
                                            adminApproved: false,
                                            adminApprovedAt: null,
                                            approvalStatus: "Lecturer confirmed",
                                          };
                                        }
                                        return approveTimetable(item, "Admin", now);
                                      }),
                                    );
                                  }}
                                >
                                  {f.adminApproved ? "Revoke" : "Approve"}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      {faculty.length > 6 && (
                        <button
                          type="button"
                          className="spreadsheet-btn"
                          style={{ justifySelf: "start" }}
                          onClick={() => {
                            setOpenLecturersOnCourses(true);
                            navigate("Academics");
                          }}
                        >
                          View all {faculty.length} lecturers &rarr;
                        </button>
                      )}
                    </div>
                  </section>
                </div>
              </>
            )}
          </>
        )}

        {/* =========================================================================
            TAB 2: MASTER TIMETABLES (3 VIEW MODES)
            ========================================================================= */}
        {activeTab === "Timetables" && (
          <>
            <PageHeading
              eyebrow="ADMINISTRATION · MASTER SCHEDULE"
              title="Master Timetables."
              copy="View institution timetables by academic programme, individual lecturer, or physical classroom."
              action={
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  {conflictCount > 0 && (
                    <button
                      type="button"
                      className="spreadsheet-btn spreadsheet-btn--danger"
                      onClick={() => {
                        const repaired = repairDemoSchedule(
                          events,
                          courses,
                          safeElectiveTracks,
                          rooms,
                          timeSlots.length,
                          saturdayEnabled ? 6 : 5,
                        );
                        setEvents(repaired.events);
                        showAppNotification(
                          repaired.unscheduledCourseCodes.length > 0
                            ? `Resolved overlaps where possible; ${repaired.unscheduledCourseCodes.length} session(s) need manual adjustment.`
                            : "All overlapping core/room/lecturer classes resolved!",
                          repaired.unscheduledCourseCodes.length > 0 ? "info" : "success",
                        );
                      }}
                      title="Automatically move overlapping core, room, or lecturer sessions to conflict-free slots"
                    >
                      Fix {conflictCount} Overlap{conflictCount === 1 ? "" : "s"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="spreadsheet-btn spreadsheet-btn--accent"
                    onClick={() => setAutoGenModalOpen(true)}
                    title="Assign courses to level and auto-generate timetable"
                  >
                    <Icon name="calendar-03" /> Auto-Generate Timetable
                  </button>
                </div>
              }
            />

            {/* Unified Timetable Control Deck */}
            <div className="timetable-deck">
              {/* Top Row: View Mode Switcher + Action Controls */}
              <div className="timetable-deck-top">
                <div className="tt-view-tabs">
                  <button
                    type="button"
                    className={`tt-tab-btn ${viewMode === "programme" ? "active" : ""}`}
                    onClick={() => setViewMode("programme")}
                  >
                    <Icon name="book-open-01" />
                    <span>Programme</span>
                  </button>
                  <button
                    type="button"
                    className={`tt-tab-btn ${viewMode === "lecturer" ? "active" : ""}`}
                    onClick={() => setViewMode("lecturer")}
                  >
                    <Icon name="user-01" />
                    <span>Lecturer</span>
                  </button>
                  <button
                    type="button"
                    className={`tt-tab-btn ${viewMode === "classroom" ? "active" : ""}`}
                    onClick={() => setViewMode("classroom")}
                  >
                    <Icon name="building-03" />
                    <span>Classroom</span>
                  </button>
                  <button
                    type="button"
                    className={`tt-tab-btn ${viewMode === "course" ? "active" : ""}`}
                    onClick={() => setViewMode("course")}
                  >
                    <Icon name="book-open-01" />
                    <span>Course</span>
                  </button>
                </div>

                <div className="tt-deck-actions">
                  <label
                    className="tt-sat-pill"
                    title="Enable Saturday scheduling for lecturers who have opted in"
                  >
                    <input
                      type="checkbox"
                      checked={saturdayEnabled}
                      onChange={(e) => setSaturdayEnabled(e.target.checked)}
                    />
                    <span>Allow Saturday</span>
                  </label>

                  <TimetablePdfButton
                    targetRef={timetableRef}
                    filename="academic-city-master-timetable.pdf"
                    className="tt-action-btn"
                    pdfData={{
                      title: `Academic City University · ${
                        viewMode === "programme"
                          ? programmeTimetableTitle
                          : viewMode === "lecturer"
                            ? `Faculty Timetable: ${selectedLecturerMember?.name ?? "Select a lecturer"}`
                            : viewMode === "classroom"
                              ? `Classroom Occupancy: ${selectedRoom}`
                              : `Course Timetable: ${selectedCourseCode || "Select a course"}`
                      }`,
                      subtitle: `${currentSemester} · ${academicYear} Academic Year · ${timeSlots.length} Daily Periods`,
                      events: adminTimetableEvents,
                      timeSlots,
                      includeSaturday:
                        saturdayEnabled || adminTimetableEvents.some((event) => event.day === 5),
                    }}
                  />
                  <TimetablePngButton
                    targetRef={timetableRef}
                    filename="academic-city-master-timetable.png"
                  />
                </div>
              </div>

              {/* Bottom Row: Context Filters for Active Mode */}
              <div className="timetable-deck-filters">
                {viewMode === "programme" && (
                  <>
                    <div className="tt-filter-item">
                      <span className="tt-filter-label">Major</span>
                      <select
                        className="tt-filter-select"
                        value={selectedMajor}
                        onChange={(e) => setSelectedMajor(e.target.value as Programme)}
                      >
                        {programmesForSelectedLevel.map((programme) => (
                          <option key={programme.code} value={programme.code}>
                            {programme.name} ({programme.code})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="tt-filter-item">
                      <span className="tt-filter-label">Level</span>
                      <select
                        className="tt-filter-select"
                        value={selectedLevel}
                        onChange={(e) => setSelectedLevel(e.target.value as AcademicLevel)}
                      >
                        <option value="100">Level 100</option>
                        <option value="200">Level 200</option>
                        <option value="300">Level 300</option>
                        <option value="400">Level 400</option>
                      </select>
                    </div>

                    {selectedLevel === "100" && (
                      <div className="tt-filter-item">
                        <span className="tt-filter-label">Intake</span>
                        {enabledLevel100Cohorts.length > 0 ? (
                          <select
                            className="tt-filter-select"
                            value={selectedCohort}
                            onChange={(e) => setSelectedCohort(e.target.value as Level100Cohort)}
                          >
                            {enabledLevel100Cohorts.map((cohort) => (
                              <option key={cohort} value={cohort}>
                                {cohort === "Cohort 1 (Sept)"
                                  ? "Cohort 1 (Sept Intake)"
                                  : "Cohort 2 (Jan Intake)"}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <span style={{ fontSize: "12px", color: "#71717a" }}>
                            No Level 100 cohorts enabled in Settings
                          </span>
                        )}
                      </div>
                    )}

                    {availableAdminElectiveTracks.length > 0 && (
                      <div className="tt-filter-item">
                        <span className="tt-filter-label">Elective track</span>
                        <select
                          className="tt-filter-select"
                          value={selectedAdminElectiveTrack?.name ?? "core"}
                          onChange={(e) => setSelectedAdminElective(e.target.value)}
                          aria-label="Elective track"
                        >
                          <option value="core">Core courses only</option>
                          {availableAdminElectiveTracks.map((track) => (
                            <option key={`${track.major}-${track.name}`} value={track.name}>
                              {track.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </>
                )}

                {viewMode === "lecturer" && (
                  <div
                    className="tt-lecturer-search"
                    onBlur={(event) => {
                      const nextTarget = event.relatedTarget;
                      if (
                        !(nextTarget instanceof Node) ||
                        !event.currentTarget.contains(nextTarget)
                      ) {
                        setLecturerSuggestionsOpen(false);
                      }
                    }}
                  >
                    <span className="tt-filter-label">Search teacher</span>
                    <div className="tt-lecturer-search__control">
                      <span className="tt-lecturer-search__input">
                        <Icon name="search-01" />
                        <input
                          type="text"
                          value={selectedLecturer}
                          autoComplete="off"
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          inputMode="search"
                          onFocus={() => setLecturerSuggestionsOpen(true)}
                          onChange={(event) => {
                            setSelectedLecturer(event.target.value);
                            setLecturerSuggestionsOpen(true);
                          }}
                          onKeyDown={(event) => {
                            if (event.key === "Escape") setLecturerSuggestionsOpen(false);
                            if (event.key === "Enter" && lecturerSuggestions.length > 0) {
                              event.preventDefault();
                              setSelectedLecturer(lecturerSuggestions[0].name);
                              setLecturerSuggestionsOpen(false);
                            }
                          }}
                          placeholder="Search by teacher name"
                          aria-label="Search teachers by name"
                          aria-autocomplete="list"
                          aria-expanded={lecturerSuggestionsOpen}
                          aria-controls="tt-lecturer-suggestions"
                        />
                      </span>
                      {lecturerSuggestionsOpen && lecturerSuggestions.length > 0 && (
                        <div
                          id="tt-lecturer-suggestions"
                          className="tt-lecturer-suggestions"
                          role="listbox"
                          aria-label="Teacher suggestions"
                        >
                          {lecturerSuggestions.map((member) => (
                            <button
                              key={member.id}
                              type="button"
                              className="tt-lecturer-suggestion"
                              role="option"
                              aria-selected={selectedLecturer === member.name}
                              onPointerDown={(event) => {
                                event.preventDefault();
                                setSelectedLecturer(member.name);
                                setLecturerSuggestionsOpen(false);
                              }}
                              onClick={() => {
                                setSelectedLecturer(member.name);
                                setLecturerSuggestionsOpen(false);
                              }}
                            >
                              <span>{member.name}</span>
                              <small>{member.department}</small>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {viewMode === "classroom" && (
                  <div className="tt-filter-item tt-classroom-filter">
                    <span className="tt-filter-label">Classroom</span>
                    <div className="tt-classroom-control">
                      <button
                        type="button"
                        className="tt-classroom-nav-button"
                        aria-label="Previous classroom"
                        onClick={() => moveClassroom(-1)}
                      >
                        Back
                      </button>
                      <select
                        className="tt-filter-select"
                        value={selectedRoom}
                        onChange={(e) => setSelectedRoom(e.target.value)}
                        aria-label="Classroom"
                      >
                        {rooms.map((r) => (
                          <option key={r.code} value={r.code}>
                            {r.code} ({r.building} · Cap: {r.capacity})
                          </option>
                        ))}
                        <option value={ONLINE_MEETING_ROOM}>{ONLINE_MEETING_ROOM}</option>
                      </select>
                      <button
                        type="button"
                        className="tt-classroom-nav-button"
                        aria-label="Next classroom"
                        onClick={() => moveClassroom(1)}
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
                {viewMode === "course" && (
                  <div className="tt-filter-item">
                    <span className="tt-filter-label">Course</span>
                    <select
                      className="tt-filter-select"
                      value={selectedCourseCode}
                      onChange={(event) => setSelectedCourseCode(event.target.value)}
                    >
                      <option value="">Select a course</option>
                      {timetableCourseOptions.map((course) => (
                        <option key={course.code} value={course.code}>
                          {course.code} - {course.title}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            </div>

            {/* Lecturer Timetable Review & Approval Bar */}
            {viewMode === "lecturer" &&
              selectedLecturer.trim() &&
              (() => {
                const reviewedLecturer = faculty.find(
                  (f) => f.name.toLowerCase() === selectedLecturer.trim().toLowerCase(),
                );
                if (!reviewedLecturer) return null;
                return (
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: "10px",
                      padding: "10px 14px",
                      marginBottom: "12px",
                      borderRadius: "10px",
                      border: "1px solid #e5e7eb",
                      background: reviewedLecturer.adminApproved
                        ? "#f0fdf4"
                        : reviewedLecturer.confirmed
                          ? "#f0fdf4"
                          : "#fafafa",
                      fontSize: "12.5px",
                    }}
                  >
                    <div>
                      <strong>{reviewedLecturer.name}</strong>{" "}
                      <span style={{ color: "#6b7280" }}>
                        ({reviewedLecturer.email || "No @acity.edu.gh email"})
                      </span>
                      <div style={{ fontSize: "11.5px", color: "#4b5563", marginTop: "2px" }}>
                        {reviewedLecturer.adminApproved
                          ? `Approved by Admin (${reviewedLecturer.adminApprovedAt || "Verified"})`
                          : reviewedLecturer.confirmed
                            ? `Teacher confirmed (${reviewedLecturer.confirmedAt || "Signed off"}) — Ready for Admin review`
                            : reviewedLecturer.approvalStatus === "Revision requested"
                              ? "Revision requested by lecturer"
                              : "Awaiting teacher confirmation"}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: "8px" }}>
                      {reviewedLecturer.confirmed && !reviewedLecturer.adminApproved && (
                        <button
                          type="button"
                          className="spreadsheet-btn"
                          onClick={() => setRevisionRequestTarget(reviewedLecturer)}
                        >
                          Request Revision
                        </button>
                      )}
                      <button
                        type="button"
                        className="spreadsheet-btn spreadsheet-btn--primary"
                        disabled={!reviewedLecturer.confirmed && !reviewedLecturer.adminApproved}
                        onClick={() =>
                          reviewedLecturer.adminApproved
                            ? setApprovalRevocationTarget(reviewedLecturer)
                            : handleUpdateLecturerApproval(reviewedLecturer)
                        }
                      >
                        {reviewedLecturer.adminApproved
                          ? "Revoke Approval"
                          : reviewedLecturer.confirmed
                            ? "Approve Timetable"
                            : "Awaiting Confirmation"}
                      </button>
                    </div>
                  </div>
                );
              })()}

            {/* Official University 9-Period Timetable Sheet */}
            <section
              ref={timetableRef}
              className="timetable-shell"
              aria-label="Official Timetable Grid"
            >
              <div className="timetable-toolbar">
                <div>
                  <strong>
                    Academic City University ·{" "}
                    {viewMode === "programme"
                      ? programmeTimetableTitle
                      : viewMode === "lecturer"
                        ? `Faculty Timetable: ${selectedLecturerMember?.name ?? "Select a lecturer"}`
                        : viewMode === "classroom"
                          ? `Classroom Occupancy: ${selectedRoom}`
                          : `Course Timetable: ${selectedCourseCode || "Select a course"}`}
                  </strong>
                  <span>
                    {currentSemester} · {academicYear} Academic Year · {timeSlots.length} Daily
                    Periods
                  </span>
                </div>
                <div className="timetable-export-tip" style={{ fontSize: "12px", color: "#666" }}>
                  Tip: Click any class box to reschedule or view clash details
                </div>
              </div>

              {(viewMode === "lecturer" && !selectedLecturerMember) ||
              (viewMode === "course" && !selectedCourseCode) ? (
                <p className="teacher-empty-state" role="status">
                  {viewMode === "lecturer"
                    ? "Choose an individual lecturer above to view their timetable."
                    : "Choose a course above to view its timetable."}
                </p>
              ) : (
                <WeeklyTimetableGrid
                  events={adminTimetableEvents}
                  saturday={
                    saturdayEnabled || adminTimetableEvents.some((event) => event.day === 5)
                  }
                  onEventClick={handleOpenReschedule}
                />
              )}
            </section>
          </>
        )}

        {/* =========================================================================
            TAB 3: COURSES & CURRICULUM (GROUP SPLITTING ENGINE)
            ========================================================================= */}
        {activeTab === "Academics" && (
          <>
            <PageHeading
              eyebrow="ADMINISTRATION · CURRICULUM MANAGEMENT"
              title="Courses & Academic Structure."
              copy="Configure each course once, assign its majors and levels, and let the timetable calculate enrollment and group placement."
              action={
                <button
                  type="button"
                  className="primary-action"
                  onClick={() => setAutoGenModalOpen(true)}
                  title="Auto-generate timetables from uploaded courses & lecturers"
                >
                  <Icon name="calendar-03" /> Auto-Generate Timetable
                </button>
              }
            />

            {/* Courses, Lecturers & Classrooms Manager */}
            <section style={{ marginTop: "16px" }}>
              <CourseSpreadsheetManager
                courses={courses}
                setCourses={setCourses}
                academicProgrammes={academicProgrammes}
                electiveTracks={safeElectiveTracks}
                studentPopulationRecords={studentPopulationRecords}
                academicYear={academicYear}
                currentSemester={safeCurrentSemester}
                rooms={rooms}
                setRooms={setRooms}
                events={events}
                setEvents={setEvents}
                departmentOptions={departmentOptions}
                facultyMembers={faculty}
                setFacultyMembers={setFaculty}
                defaultOpenLecturers={openLecturersOnCourses}
                onClearOpenLecturers={() => setOpenLecturersOnCourses(false)}
                onNotify={showAppNotification}
                onOpenAutoScheduler={() => setAutoGenModalOpen(true)}
                onUndo={handleAdminUndo}
                onRedo={handleAdminRedo}
                canUndo={undoStack.length > 0}
                canRedo={redoStack.length > 0}
              />
            </section>
          </>
        )}

        {/* =========================================================================
            TAB 4: FACILITIES & AUTOMATIC RELOCATION ENGINE
            ========================================================================= */}
        {activeTab === "Facilities" && (
          <>
            <PageHeading
              eyebrow="ADMINISTRATION · ROOM INFRASTRUCTURE"
              title="Classrooms & Laboratories."
              copy="Manage classroom capacity and maintenance. Classes in maintenance rooms are moved to a free suitable classroom where possible."
            />

            <div className="metrics compact-metrics">
              {[
                [
                  "Total campus rooms",
                  rooms.length.toString(),
                  `Across ${new Set(rooms.map((room) => room.building)).size} buildings`,
                ],
                ["Available now", availableRoomCount.toString(), "Free at the current time"],
                [
                  "In session",
                  inUseRoomCount.toString(),
                  `${currentRoomOccupancyPercent}% of operational rooms in a scheduled session`,
                ],
                ["Maintenance", maintenanceRoomCount.toString(), "Unavailable for classes"],
              ].map((item, index) => (
                <article className={index === 3 ? "attention" : ""} key={item[0]}>
                  <span>{item[0]}</span>
                  <strong>{item[1]}</strong>
                  <small>{item[2]}</small>
                </article>
              ))}
            </div>

            <RoomFacilityManager
              rooms={rooms}
              setRooms={setRooms}
              courses={courses}
              events={events}
              setEvents={setEvents}
              currentSemester={safeCurrentSemester}
              onNotify={showAppNotification}
              onUndo={handleAdminUndo}
              onRedo={handleAdminRedo}
              canUndo={undoStack.length > 0}
              canRedo={redoStack.length > 0}
            />
          </>
        )}

        {/* =========================================================================
            TAB 6: SYSTEM SETTINGS & SEMESTER ROLLOVER WORKFLOW
            ========================================================================= */}
        {activeTab === "Settings" && (
          <>
            <PageHeading
              eyebrow="ADMINISTRATION · SYSTEM RULES"
              title="Timetable & Calendar Settings."
              copy="Term calendar, period timing template, and semester rollover. Changes save automatically."
              action={
                <button
                  type="button"
                  onClick={() => setResetSettingsConfirmOpen(true)}
                  style={{
                    padding: "8px 14px",
                    border: "1px solid #d1d5db",
                    borderRadius: "6px",
                    background: "#fff",
                    fontSize: "12.5px",
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Reset Defaults
                </button>
              }
            />

            <div className="settings-layout">
              {/* Spreadsheet Upload Center */}
              <SettingsSpreadsheetUploadCenter
                courses={courses}
                setCourses={setCourses}
                rooms={rooms}
                setRooms={setRooms}
                events={events}
                setEvents={setEvents}
                departmentOptions={departmentOptions}
                facultyMembers={faculty}
                setFacultyMembers={setFaculty}
                currentSemester={currentSemester}
                academicYear={academicYear}
                uploadedSpreadsheets={uploadedSpreadsheets}
                setUploadedSpreadsheets={setUploadedSpreadsheets}
                spreadsheetHistory={spreadsheetHistory}
                setSpreadsheetHistory={setSpreadsheetHistory}
                accessToken={accessToken}
                cloudStatus={cloudStatus}
                autoSaveStatus={autoSaveStatus}
                onNotify={showAppNotification}
                onNavigate={(tab) => navigate(tab)}
                onOpenLecturers={() => {
                  setOpenLecturersOnCourses(true);
                  navigate("Academics");
                }}
              />

              {/* Academic Term Configuration */}
              <section className="settings-section">
                <div>
                  <h3>Academic Calendar</h3>
                  <p>
                    Current term configuration and teaching week rules. Student elective choices
                    follow the current semester.
                  </p>
                </div>
                <div className="settings-fields">
                  <label>
                    <span>Academic year</span>
                    <select value={academicYear} onChange={(e) => setAcademicYear(e.target.value)}>
                      {academicYearOptions.map((yr) => (
                        <option key={yr} value={yr}>
                          {yr}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>Current Semester</span>
                    <select
                      value={currentSemester}
                      onChange={(e) =>
                        setCurrentSemester(
                          e.target.value === "Semester 1" ? "Semester 1" : "Semester 2",
                        )
                      }
                    >
                      <option value="Semester 1">Semester 1</option>
                      <option value="Semester 2">Semester 2</option>
                    </select>
                  </label>
                  <label>
                    <span>Teaching Weeks</span>
                    <input
                      type="number"
                      min={1}
                      max={26}
                      value={teachingWeeks}
                      onChange={(e) => {
                        const wks = Math.max(
                          1,
                          Math.min(26, Number(e.target.value) || DEFAULT_TEACHING_WEEKS),
                        );
                        setTeachingWeeks(wks);
                        if (semesterStartDate) {
                          const computedEnd = computeSemesterEndDate(semesterStartDate, wks);
                          if (computedEnd) setSemesterEndDate(computedEnd);
                        }
                      }}
                    />
                  </label>
                  <label>
                    <span>Week Starting (Start Date)</span>
                    <input
                      type="date"
                      value={semesterStartDate}
                      onChange={(e) => {
                        const nextStart = e.target.value;
                        setSemesterStartDate(nextStart);
                        if (nextStart) {
                          const computedEnd = computeSemesterEndDate(
                            nextStart,
                            teachingWeeks || DEFAULT_TEACHING_WEEKS,
                          );
                          if (computedEnd) setSemesterEndDate(computedEnd);
                        }
                      }}
                    />
                  </label>
                  <label>
                    <span>Week Ending (End Date)</span>
                    <input
                      type="date"
                      value={semesterEndDate}
                      onChange={(e) => {
                        const nextEnd = e.target.value;
                        setSemesterEndDate(nextEnd);
                        if (semesterStartDate && nextEnd) {
                          const derivedWeeks = computeTeachingWeeksFromDates(
                            semesterStartDate,
                            nextEnd,
                          );
                          if (derivedWeeks !== null) {
                            setTeachingWeeks(derivedWeeks);
                          }
                        }
                      }}
                    />
                  </label>
                </div>
                <p style={{ margin: "10px 0 0", fontSize: "12px", color: "var(--muted)" }}>
                  {(() => {
                    const syncRange = resolveSemesterDateRange({
                      calendarName: "Academic City",
                      semesterStartDate,
                      semesterEndDate,
                      teachingWeeks,
                    });
                    return semesterEndDate &&
                      semesterStartDate &&
                      semesterEndDate < semesterStartDate
                      ? "End date is earlier than start date — calendar exports will fall back to the configured teaching weeks."
                      : `Google & Apple Calendar exports repeat weekly for ${syncRange.weeks} week${syncRange.weeks === 1 ? "" : "s"} (${syncRange.startStr} to ${syncRange.endStr}).`;
                  })()}
                </p>
              </section>

              <section className="settings-section">
                <div>
                  <h3>Admin dashboard access</h3>
                  <p>
                    Add @acity.edu.gh email addresses eligible for Admin access after Google
                    sign-in. Existing environment-configured administrators remain authorized.
                  </p>
                </div>
                <div>
                  <form
                    onSubmit={addAdminEmail}
                    style={{
                      display: "flex",
                      gap: "8px",
                      flexWrap: "wrap",
                      marginBottom: "12px",
                    }}
                  >
                    <label style={{ flex: "1 1 260px" }}>
                      <span className="sr-only">University email address</span>
                      <input
                        type="email"
                        value={adminEmailDraft}
                        onChange={(event) => setAdminEmailDraft(event.target.value)}
                        placeholder="name@acity.edu.gh"
                        required
                        style={{
                          width: "100%",
                          minHeight: "40px",
                          padding: "0 12px",
                          border: "1px solid #d4d4d4",
                          borderRadius: "8px",
                          fontSize: "13px",
                        }}
                      />
                    </label>
                    <button type="submit" className="spreadsheet-btn spreadsheet-btn--primary">
                      Add email
                    </button>
                  </form>
                  {additionalAdminEmails.length > 0 ? (
                    <ul style={{ display: "grid", gap: "8px", padding: 0, margin: 0 }}>
                      {[...new Set(additionalAdminEmails.map((email) => email.trim().toLowerCase()))]
                        .filter(Boolean)
                        .map((email) => (
                          <li
                            key={email}
                            style={{
                              display: "flex",
                              justifyContent: "space-between",
                              alignItems: "center",
                              gap: "12px",
                              padding: "10px 12px",
                              border: "1px solid #e5e7eb",
                              borderRadius: "6px",
                              background: "#fff",
                              listStyle: "none",
                            }}
                          >
                            <span>{email}</span>
                            <button
                              type="button"
                              onClick={() =>
                                setAdditionalAdminEmails((previous) =>
                                  previous.filter(
                                    (entry) => entry.trim().toLowerCase() !== email,
                                  ),
                                )
                              }
                              aria-label={`Remove Admin access for ${email}`}
                              style={{
                                border: "1px solid #d1d5db",
                                borderRadius: "5px",
                                background: "#fff",
                                padding: "5px 9px",
                                cursor: "pointer",
                              }}
                            >
                              Remove
                            </button>
                          </li>
                        ))}
                    </ul>
                  ) : (
                    <p style={{ margin: 0, fontSize: "12px", color: "var(--muted)" }}>
                      No additional Admin emails have been added.
                    </p>
                  )}
                  <p style={{ margin: "10px 0 0", fontSize: "12px", color: "var(--muted)" }}>
                    Lecturer dashboard access is granted to the email saved on each lecturer
                    record. Include an Email column when uploading the lecturers spreadsheet.
                    Changes sync automatically; access begins after the save completes.
                  </p>
                  {faculty.length > 0 && (
                    <div
                      style={{
                        display: "grid",
                        gap: "8px",
                        marginTop: "12px",
                        maxHeight: "360px",
                        overflowY: "auto",
                      }}
                    >
                      {faculty.map((member) => (
                        <label
                          key={member.id}
                          style={{
                            display: "grid",
                            gridTemplateColumns: "minmax(140px, 1fr) minmax(200px, 1.4fr)",
                            alignItems: "center",
                            gap: "12px",
                            padding: "8px 10px",
                            border: "1px solid #e5e7eb",
                            borderRadius: "6px",
                            background: "#fff",
                          }}
                        >
                          <span style={{ fontSize: "12px", fontWeight: 600 }}>{member.name}</span>
                          <input
                            type="email"
                            value={member.email}
                            placeholder="name@acity.edu.gh"
                            aria-label={`Lecturer dashboard email for ${member.name}`}
                            style={{
                              width: "100%",
                              minHeight: "38px",
                              padding: "0 10px",
                              border: "1px solid #d4d4d4",
                              borderRadius: "7px",
                              fontSize: "12px",
                            }}
                            onChange={(event) => {
                              const email = event.target.value.toLowerCase();
                              setFaculty((previous) =>
                                previous.map((lecturer) =>
                                  lecturer.id === member.id ? { ...lecturer, email } : lecturer,
                                ),
                              );
                            }}
                          />
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              </section>

              <section className="settings-section">
                <div>
                  <h3>Level 100 Intake Cohorts</h3>
                  <p>
                    Enable each intake independently. Disabled cohorts are removed from the Level
                    100 timetable picker immediately.
                  </p>
                </div>
                <div className="toggle-list" style={{ display: "grid", gap: "10px" }}>
                  {[
                    {
                      name: "Cohort 1 (September intake)",
                      enabled: cohortOneEnabled,
                      setEnabled: setCohortOneEnabled,
                    },
                    {
                      name: "Cohort 2 (January intake)",
                      enabled: cohortTwoEnabled,
                      setEnabled: setCohortTwoEnabled,
                    },
                  ].map((cohort) => (
                    <label
                      key={cohort.name}
                      style={{
                        padding: "12px 14px",
                        background: "#fff",
                        border: "1px solid #e5e7eb",
                        borderRadius: "8px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        cursor: "pointer",
                      }}
                    >
                      <span style={{ fontWeight: 600, fontSize: "13px" }}>{cohort.name}</span>
                      <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                        <span
                          style={{
                            fontSize: "10px",
                            fontWeight: 700,
                            padding: "2px 8px",
                            borderRadius: "4px",
                            background: cohort.enabled ? "#111" : "#e5e7eb",
                            color: cohort.enabled ? "#fff" : "#4b5563",
                          }}
                        >
                          {cohort.enabled ? "ACTIVE" : "DISABLED"}
                        </span>
                        <input
                          type="checkbox"
                          checked={cohort.enabled}
                          onChange={(e) => cohort.setEnabled(e.target.checked)}
                          style={{
                            width: "20px",
                            height: "20px",
                            cursor: "pointer",
                            accentColor: "#000",
                          }}
                        />
                      </div>
                    </label>
                  ))}
                </div>
              </section>

              {/* Timing Template Engine */}
              <section className="settings-section">
                <div>
                  <h3>Timing Template Engine</h3>
                  <p>
                    Set when classes start, how many periods run per day, and each period&apos;s
                    duration. All grids, auto-scheduling, and calendar exports update automatically.
                  </p>
                  <div style={{ marginTop: "12px", display: "flex", gap: "8px", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      onClick={() => {
                        setTimingTemplate(DEFAULT_TIMING_TEMPLATE);
                        showAppNotification(
                          "Reset timing template to 08:00 start, 9 periods × 60 min (+10 min break).",
                          "info",
                        );
                      }}
                      style={{
                        fontSize: "11px",
                        fontWeight: 600,
                        padding: "6px 12px",
                        border: "1px solid #d1d5db",
                        borderRadius: "4px",
                        background: "#fff",
                        color: "#374151",
                        cursor: "pointer",
                      }}
                    >
                      Reset Default
                    </button>
                  </div>
                </div>
                <div>
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                      gap: "12px",
                      marginBottom: "14px",
                    }}
                  >
                    <label
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "4px",
                        fontSize: "12px",
                      }}
                    >
                      <span style={{ fontWeight: 600, color: "#111" }}>Class Start Time</span>
                      <input
                        type="time"
                        value={timingTemplate.startTime}
                        onChange={(e) =>
                          setTimingTemplate((prev) =>
                            sanitizeTimingConfig({ ...prev, startTime: e.target.value }),
                          )
                        }
                        style={{
                          height: "36px",
                          padding: "0 10px",
                          border: "1px solid #d1d5db",
                          borderRadius: "6px",
                          background: "#fff",
                          fontSize: "13px",
                          fontWeight: 600,
                        }}
                      />
                    </label>
                    <label
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "4px",
                        fontSize: "12px",
                      }}
                    >
                      <span style={{ fontWeight: 600, color: "#111" }}>Periods per Day</span>
                      <input
                        type="number"
                        min={1}
                        max={16}
                        value={timingTemplate.periodsPerDay}
                        onChange={(e) =>
                          setTimingTemplate((prev) =>
                            sanitizeTimingConfig({
                              ...prev,
                              periodsPerDay: Number(e.target.value) || 1,
                            }),
                          )
                        }
                        style={{
                          height: "36px",
                          padding: "0 10px",
                          border: "1px solid #d1d5db",
                          borderRadius: "6px",
                          background: "#fff",
                          fontSize: "13px",
                          fontWeight: 600,
                        }}
                      />
                    </label>
                    <label
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "4px",
                        fontSize: "12px",
                      }}
                    >
                      <span style={{ fontWeight: 600, color: "#111" }}>Period Length (mins)</span>
                      <input
                        type="number"
                        min={15}
                        max={180}
                        step={5}
                        value={timingTemplate.periodDurationMinutes}
                        onChange={(e) =>
                          setTimingTemplate((prev) =>
                            sanitizeTimingConfig({
                              ...prev,
                              periodDurationMinutes: Number(e.target.value) || 15,
                            }),
                          )
                        }
                        style={{
                          height: "36px",
                          padding: "0 10px",
                          border: "1px solid #d1d5db",
                          borderRadius: "6px",
                          background: "#fff",
                          fontSize: "13px",
                          fontWeight: 600,
                        }}
                      />
                    </label>
                    <label
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: "4px",
                        fontSize: "12px",
                      }}
                    >
                      <span style={{ fontWeight: 600, color: "#111" }}>Break Buffer (mins)</span>
                      <input
                        type="number"
                        min={0}
                        max={60}
                        step={5}
                        value={timingTemplate.breakMinutes}
                        onChange={(e) =>
                          setTimingTemplate((prev) =>
                            sanitizeTimingConfig({
                              ...prev,
                              breakMinutes: Math.max(0, Number(e.target.value) || 0),
                            }),
                          )
                        }
                        style={{
                          height: "36px",
                          padding: "0 10px",
                          border: "1px solid #d1d5db",
                          borderRadius: "6px",
                          background: "#fff",
                          fontSize: "13px",
                          fontWeight: 600,
                        }}
                      />
                    </label>
                  </div>

                  <div
                    style={{
                      background: "#fafafa",
                      padding: "16px",
                      borderRadius: "8px",
                      border: "1px solid #e5e7eb",
                    }}
                  >
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
                        gap: "10px",
                        fontSize: "12px",
                      }}
                    >
                      {timeSlots.map((slot, idx) => (
                        <div
                          key={`${idx}-${slot}`}
                          style={{
                            padding: "8px 10px",
                            background: "#fff",
                            border: "1px solid #e2e8f0",
                            borderRadius: "6px",
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                          }}
                        >
                          <div>
                            <span style={{ fontWeight: 700, color: "#111", marginRight: "6px" }}>
                              Period {idx + 1}:
                            </span>
                            <span style={{ color: "#4b5563" }}>{slot}</span>
                          </div>
                          <span
                            style={{
                              fontSize: "10px",
                              fontWeight: 700,
                              background: "#f3f4f6",
                              color: "#374151",
                              padding: "2px 6px",
                              borderRadius: "4px",
                            }}
                          >
                            {timingTemplate.periodDurationMinutes} min
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div
                    style={{
                      marginTop: "10px",
                      display: "flex",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: "8px",
                      fontSize: "11.5px",
                      color: "#6b7280",
                    }}
                  >
                    <span>
                      * {timingTemplate.breakMinutes}-minute transition buffers enforced between
                      periods.
                    </span>
                    <span>
                      {timeSlots.length} standard periods / day (
                      {timeSlots[0]?.split(" - ")[0] ?? timingTemplate.startTime} –{" "}
                      {timeSlots[timeSlots.length - 1]?.split(" - ")[1] ?? ""})
                    </span>
                  </div>
                </div>
              </section>

              {/* Workweek Policy */}
              <section className="settings-section">
                <div>
                  <h3>Workweek Policy</h3>
                  <p>Optional Saturday scheduling for weekend classes.</p>
                </div>
                <div className="toggle-list" style={{ display: "grid", gap: "10px" }}>
                  <label
                    style={{
                      padding: "12px 14px",
                      background: "#fff",
                      border: "1px solid #e5e7eb",
                      borderRadius: "8px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      cursor: "pointer",
                    }}
                  >
                    <div style={{ display: "grid", gap: "2px" }}>
                      <span style={{ fontWeight: 600, fontSize: "13px" }}>
                        Allow Saturday scheduling
                      </span>
                      <span style={{ fontSize: "11.5px", color: "#6b7280" }}>
                        Lets admins schedule Saturday classes; each lecturer must opt in separately.
                        Student timetables show Saturday only when a class is scheduled there.
                      </span>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                      <span
                        style={{
                          fontSize: "10px",
                          fontWeight: 700,
                          padding: "2px 8px",
                          borderRadius: "4px",
                          background: saturdayEnabled ? "#111" : "#e5e7eb",
                          color: saturdayEnabled ? "#fff" : "#4b5563",
                        }}
                      >
                        {saturdayEnabled ? "ACTIVE" : "INACTIVE"}
                      </span>
                      <input
                        type="checkbox"
                        checked={saturdayEnabled}
                        onChange={(e) => setSaturdayEnabled(e.target.checked)}
                        style={{
                          width: "20px",
                          height: "20px",
                          cursor: "pointer",
                          accentColor: "#000",
                        }}
                      />
                    </div>
                  </label>
                </div>
              </section>

              {/* Academic Term Rollover */}
              <section
                className="settings-section"
                style={{ borderTop: "2px solid #000", paddingTop: "28px" }}
              >
                <div>
                  <h3 style={{ color: "#000" }}>Academic Term Rollover</h3>
                  <p>
                    Advance to the next semester or academic year and archive or update schedules.
                  </p>
                </div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: "12px",
                    background: "#fff",
                    border: "1px solid #e0e0e0",
                    borderRadius: "8px",
                    padding: "16px 20px",
                  }}
                >
                  <div>
                    <div style={{ fontSize: "11px", color: "#6b7280", fontWeight: 600 }}>
                      CURRENT ACTIVE TERM
                    </div>
                    <div style={{ marginTop: "2px", fontSize: "14px", fontWeight: 700 }}>
                      {currentSemester} · {academicYear}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="primary-action"
                    style={{ background: "#000", padding: "10px 18px", fontSize: "13px" }}
                    onClick={() => setAcademicRolloverModalOpen(true)}
                  >
                    <Icon name="refresh" /> Open Term Rollover
                  </button>
                </div>
              </section>

              {/* Danger Zone: Clear All Data */}
              <section className="settings-section">
                <div>
                  <h3>Clear Workspace Data</h3>
                  <p>
                    Remove courses, lecturers, schedules, elective data, exams, upcoming events, and
                    mock student data while preserving classrooms and capacities.
                  </p>
                </div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    flexWrap: "wrap",
                    gap: "12px",
                    padding: "14px 16px",
                    background: "#fff5f5",
                    border: "1px solid #fecaca",
                    borderRadius: "8px",
                  }}
                >
                  <span style={{ fontSize: "12.5px", color: "#7f1d1d" }}>
                    {courses.length} courses · {faculty.length} lecturers · {events.length}{" "}
                    scheduled sessions currently stored
                  </span>
                  <button
                    type="button"
                    className="spreadsheet-btn spreadsheet-btn--danger"
                    onClick={() => setClearAllConfirmOpen(true)}
                    title="Clear workspace data while preserving classrooms and capacities"
                  >
                    Clear All Data
                  </button>
                </div>
              </section>
            </div>
          </>
        )}
      </div>

      {/* Floating Permanent Liquid Glass Navigation Bar */}
      <LiquidGlassBottomBar
        items={adminNav.map(([label, icon]) => ({
          id: label,
          label,
          icon,
          badge: label === "Overview" && conflictCount > 0 ? conflictCount : undefined,
        }))}
        selectedIndex={adminNav.findIndex(([l]) => l === activeTab)}
        onSelect={(idx) => navigate(adminNav[idx][0])}
      />

      {/* =========================================================================
          MODAL: RESCHEDULE WITH AUTOMATIC CONFLICT RELOCATION ENGINE
          ========================================================================= */}
      {rescheduleModalOpen &&
        createPortal(
          <div className="modal-backdrop" onClick={() => setRescheduleModalOpen(false)}>
            <div className="modal-dialog reschedule-dialog" onClick={(e) => e.stopPropagation()}>
              <div className="modal-header">
                <h3>
                  <Icon name="calendar-03" /> Reschedule Session
                </h3>
                <button className="close-btn" onClick={() => setRescheduleModalOpen(false)}>
                  &times;
                </button>
              </div>
              <div className="modal-body reschedule-modal-body">
                <label style={{ display: "grid", gap: "4px", fontWeight: 600 }}>
                  <span>Select Class Session:</span>
                  <select
                    className="reschedule-modal-control"
                    value={targetEvent?.id || ""}
                    onChange={(e) => {
                      const found = events.find((ev) => ev.id === e.target.value);
                      if (found) handleOpenReschedule(found);
                    }}
                    style={{ padding: "8px", borderRadius: "6px", border: "1px solid #ccc" }}
                  >
                    {events.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.code} - {ev.title}
                      </option>
                    ))}
                  </select>
                </label>

                {targetEvent && (
                  <div
                    className="reschedule-event-details"
                    style={{
                      background: "#f8f9fa",
                      padding: "12px",
                      borderRadius: "8px",
                      fontSize: "12.5px",
                    }}
                  >
                    <p style={{ margin: "0 0 4px" }}>
                      <strong>Course:</strong> {targetEvent.code} — {targetEvent.title}
                    </p>
                    <p style={{ margin: "0 0 4px" }}>
                      <strong>Instructor:</strong> {targetEvent.person}
                    </p>
                    <p style={{ margin: "0 0 4px" }}>
                      <strong>Current:</strong>{" "}
                      {targetEvent.onlineMeeting ? ONLINE_MEETING_ROOM : targetEvent.room} ·{" "}
                      {weekDays6[targetEvent.day]} {timeSlots[targetEvent.start]}
                    </p>
                    <p style={{ margin: 0 }}>
                      <strong>Duration:</strong> {targetEvent.span || 1} period(s) (
                      {(targetEvent.span || 1) * 60 + ((targetEvent.span || 1) > 1 ? 10 : 0)} mins)
                    </p>
                  </div>
                )}

                <label className="teacher-reschedule-label">
                  <span>
                    <input
                      type="checkbox"
                      checked={rescheduleOnlineMeeting}
                      onChange={(e) => {
                        const onlineMeeting = e.target.checked;
                        const suggestions = targetEvent
                          ? getAdminScheduleSuggestions(targetEvent, onlineMeeting)
                          : [];
                        const next =
                          suggestions.find(
                            (suggestion) =>
                              suggestion.day === newDay && suggestion.slot === newSlot,
                          ) || suggestions[0];
                        setRescheduleOnlineMeeting(onlineMeeting);
                        setNewDay(next?.day ?? -1);
                        setNewSlot(next?.slot ?? -1);
                        setNewRoom(next?.roomCode ?? "");
                        setRescheduleError(null);
                      }}
                    />{" "}
                    Online meeting (no room needed)
                  </span>
                </label>

                {adminRescheduleSuggestions.length > 0 ? (
                  <label style={{ display: "grid", gap: "4px", fontWeight: 600 }}>
                    <span>
                      {rescheduleOnlineMeeting
                        ? "Available day and time:"
                        : "Available day, time, and suitable room:"}
                    </span>
                    <select
                      className="reschedule-modal-control"
                      value={
                        isAdminRescheduleSelectionAvailable
                          ? getScheduleSuggestionKey({
                              day: newDay,
                              slot: newSlot,
                              roomCode: newRoom,
                            })
                          : ""
                      }
                      onChange={(e) => {
                        const suggestion = adminRescheduleSuggestions.find(
                          (option) => getScheduleSuggestionKey(option) === e.target.value,
                        );
                        if (!suggestion) return;
                        setNewDay(suggestion.day);
                        setNewSlot(suggestion.slot);
                        setNewRoom(suggestion.roomCode);
                        setRescheduleError(null);
                      }}
                      style={{ padding: "8px", borderRadius: "6px", border: "1px solid #ccc" }}
                    >
                      {adminRescheduleSuggestions.map((suggestion) => (
                        <option
                          key={getScheduleSuggestionKey(suggestion)}
                          value={getScheduleSuggestionKey(suggestion)}
                        >
                          {rescheduleOnlineMeeting
                            ? `${weekDays6[suggestion.day]} · ${getScheduleSuggestionTimeLabel(suggestion, targetEvent?.span || 1)}`
                            : getScheduleSuggestionLabel(suggestion, rooms, targetEvent?.span || 1)}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <p className="teacher-reschedule-empty" role="status">
                    No suitable free room and time are available for this class.
                  </p>
                )}

                {rescheduleError && (
                  <div
                    role="alert"
                    style={{
                      background: "#fff1f0",
                      border: "1px solid #f2b8b5",
                      color: "#8a1c17",
                      padding: "12px",
                      borderRadius: "6px",
                      fontSize: "12px",
                    }}
                  >
                    {rescheduleError}
                  </div>
                )}
              </div>
              <div className="modal-footer reschedule-modal-footer">
                <button
                  type="button"
                  style={{
                    padding: "8px 16px",
                    border: "1px solid #ccc",
                    background: "#fff",
                    borderRadius: "6px",
                    cursor: "pointer",
                  }}
                  onClick={() => setRescheduleModalOpen(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="primary-action"
                  onClick={handleExecuteReschedule}
                  disabled={!isAdminRescheduleSelectionAvailable}
                >
                  Save & Apply Move
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {courseToRemove && (
        <ActionConfirmModal
          title="Remove course?"
          description={
            <p>
              Remove{" "}
              <strong>
                {courseToRemove.code} · {courseToRemove.title}
              </strong>
              ? This also deletes its scheduled sessions, matching exam entry, and elective track
              assignments.
            </p>
          }
          confirmationText={courseToRemove.code}
          confirmLabel="Remove course"
          onCancel={() => setCourseToRemove(null)}
          onConfirm={handleRemoveCourse}
        />
      )}

      {courseEdit &&
        createPortal(
          <div className="modal-backdrop" onClick={() => setCourseEdit(null)}>
            <div
              className="modal-dialog"
              role="dialog"
              aria-modal="true"
              aria-labelledby="update-course-title"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="modal-header">
                <h3 id="update-course-title">Update Course · {courseEdit.course.code}</h3>
                <button
                  type="button"
                  className="close-btn"
                  aria-label="Close update course dialog"
                  onClick={() => setCourseEdit(null)}
                >
                  &times;
                </button>
              </div>
              <form onSubmit={handleUpdateCourse}>
                <div className="modal-body course-update-form">
                  <div className="course-update-form__section">
                    <span className="course-update-form__eyebrow">Course details</span>
                    <div className="course-update-form__grid">
                      <label>
                        <span>Course name</span>
                        <input
                          value={courseEdit.title}
                          onChange={(event) =>
                            setCourseEdit((current) =>
                              current ? { ...current, title: event.target.value } : current,
                            )
                          }
                          maxLength={100}
                          required
                        />
                      </label>
                      <label>
                        <span>Semester</span>
                        <select
                          value={courseEdit.semester}
                          onChange={(event) =>
                            setCourseEdit((current) =>
                              current
                                ? { ...current, semester: event.target.value as "1" | "2" }
                                : current,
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
                          value={courseEdit.isCore ? "Core" : "Elective"}
                          onChange={(event) =>
                            setCourseEdit((current) =>
                              current
                                ? {
                                    ...current,
                                    isCore: event.target.value === "Core",
                                    electiveTrack:
                                      event.target.value === "Core" ? "" : current.electiveTrack,
                                  }
                                : current,
                            )
                          }
                        >
                          <option value="Core">Core course</option>
                          <option value="Elective">Elective course</option>
                        </select>
                      </label>
                      <label>
                        <span>Teaching periods per week</span>
                        <input
                          type="number"
                          min={1}
                          max={9}
                          value={courseEdit.weeklyHours}
                          onChange={(event) =>
                            setCourseEdit((current) =>
                              current
                                ? {
                                    ...current,
                                    weeklyHours: Math.max(
                                      1,
                                      Math.min(9, Number(event.target.value) || 1),
                                    ),
                                  }
                                : current,
                            )
                          }
                          required
                        />
                      </label>
                    </div>
                    <p className="course-update-form__hint">
                      Sessions are calculated automatically: 2, 3, 2+2, 2+3, or 3+3 periods. Credits
                      and manual enrollment are not required.
                    </p>
                  </div>

                  <div className="course-update-form__section">
                    <span className="course-update-form__eyebrow">Academic association</span>
                    <div className="course-update-form__grid">
                      <div className="course-update-form__wide">
                        <span>Academic level</span>
                        <CourseLevelSelector
                          selectedLevels={courseEdit.levels}
                          onChange={(levels) =>
                            setCourseEdit((current) => (current ? { ...current, levels } : current))
                          }
                        />
                      </div>
                      <div className="course-update-form__wide">
                        <span>Majors taking this course</span>
                        <CourseMajorSelector
                          universal={courseEdit.universal}
                          selectedMajors={getCourseMajorCodes(courseEdit.programmes, false)}
                          selectedLevels={courseEdit.levels}
                          academicProgrammes={academicProgrammes}
                          onUniversalChange={(universal) =>
                            setCourseEdit((current) =>
                              current
                                ? {
                                    ...current,
                                    universal,
                                    programmes: universal
                                      ? ""
                                      : getProgrammeListValue(
                                          getCourseMajorCodes(current.programmes, false),
                                          academicProgrammes,
                                        ),
                                  }
                                : current,
                            )
                          }
                          onMajorsChange={(majors) =>
                            setCourseEdit((current) =>
                              current
                                ? {
                                    ...current,
                                    universal: false,
                                    programmes: getProgrammeListValue(majors, academicProgrammes),
                                  }
                                : current,
                            )
                          }
                        />
                      </div>
                      {!courseEdit.isCore && (
                        <label className="course-update-form__wide">
                          <span>Elective track</span>
                          <select
                            value={courseEdit.electiveTrack}
                            onChange={(event) =>
                              setCourseEdit((current) =>
                                current
                                  ? { ...current, electiveTrack: event.target.value }
                                  : current,
                              )
                            }
                            required
                          >
                            <option value="">Select an elective track</option>
                            {safeElectiveTracks
                              .filter(
                                (track) =>
                                  courseEdit.universal ||
                                  getCourseMajorCodes(courseEdit.programmes, false).includes(
                                    track.major,
                                  ),
                              )
                              .map((track) => (
                                <option key={`${track.major}-${track.name}`} value={track.name}>
                                  {track.name} ({track.major})
                                </option>
                              ))}
                          </select>
                        </label>
                      )}
                    </div>
                  </div>

                  <div className="course-update-form__section">
                    <span className="course-update-form__eyebrow">Lecturers</span>
                    <div className="course-update-form__grid">
                      {courseEditEnrollmentPlan?.requiresSplit ? (
                        <>
                          <p className="course-enrollment-warning">
                            Choose the same lecturer for both groups to assign one lecturer to the
                            whole class, or choose one lecturer for each group.
                          </p>
                          <div>
                            <span>Group A lecturers</span>
                            <FacultySearchPicker
                              selectedNames={courseEdit.groupLecturers["Group A"] ?? []}
                              facultyMembers={faculty}
                              maxSelections={1}
                              onChange={(names) =>
                                setCourseEdit((current) =>
                                  current
                                    ? {
                                        ...current,
                                        groupLecturers: {
                                          ...current.groupLecturers,
                                          "Group A": names,
                                        },
                                      }
                                    : current,
                                )
                              }
                            />
                          </div>
                          <div>
                            <span>Group B lecturers</span>
                            <FacultySearchPicker
                              selectedNames={courseEdit.groupLecturers["Group B"] ?? []}
                              facultyMembers={faculty}
                              maxSelections={1}
                              onChange={(names) =>
                                setCourseEdit((current) =>
                                  current
                                    ? {
                                        ...current,
                                        groupLecturers: {
                                          ...current.groupLecturers,
                                          "Group B": names,
                                        },
                                      }
                                    : current,
                                )
                              }
                            />
                          </div>
                        </>
                      ) : (
                        <div className="course-update-form__wide">
                          <span>Course lecturer</span>
                          <FacultySearchPicker
                            selectedNames={courseEdit.faculty
                              .split(/[;,]/)
                              .map((name) => name.trim())
                              .filter(Boolean)}
                            facultyMembers={faculty}
                            maxSelections={1}
                            onChange={(names) =>
                              setCourseEdit((current) =>
                                current
                                  ? { ...current, faculty: names.join("; ") || "Unassigned" }
                                  : current,
                              )
                            }
                          />
                        </div>
                      )}
                    </div>
                    {courseEditEnrollmentPlan && !courseEditEnrollmentPlan.groupingPossible && (
                      <p className="course-update-form__hint">
                        A valid two-group arrangement cannot be made with the available classroom
                        capacities.
                      </p>
                    )}
                  </div>

                  <div className="course-update-form__summary">
                    <strong>Calculated for this course</strong>
                    <span>
                      {deriveSessionDistribution(courseEdit.weeklyHours).join(" + ")} periods
                    </span>
                    <span>Enrollment from the selected term populations</span>
                    <span>Group A/B is generated only when room capacity requires it</span>
                  </div>
                </div>
                <div className="modal-footer">
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() => setCourseEdit(null)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="primary-action">
                    Update Course
                  </button>
                </div>
              </form>
            </div>
          </div>,
          document.body,
        )}
      {/* Timetable Auto-Generator Modal */}
      <TimetableAutoGeneratorModal
        isOpen={autoGenModalOpen}
        onClose={() => setAutoGenModalOpen(false)}
        courses={courses}
        academicProgrammes={academicProgrammes}
        setAcademicProgrammes={setAcademicProgrammes}
        studentPopulationRecords={studentPopulationRecords}
        setStudentPopulationRecords={setStudentPopulationRecords}
        rooms={rooms}
        faculty={faculty}
        electiveTracks={safeElectiveTracks}
        events={events}
        setEvents={setEvents}
        currentSemester={safeCurrentSemester}
        academicYear={academicYear}
        cohortOneEnabled={cohortOneEnabled}
        cohortTwoEnabled={cohortTwoEnabled}
        onNotify={showAppNotification}
      />

      {/* Academic Calendar Progression & Rollover Modal */}
      {clearAllConfirmOpen && (
        <ActionConfirmModal
          title="Clear all workspace data?"
          description={
            <p>
              This permanently removes all courses, lecturers, timetables, elective data, exams,
              upcoming events, and mock student data from this workspace. Classrooms and capacities
              will be kept. This action cannot be undone here.
            </p>
          }
          confirmationText="CLEAR ALL DATA"
          confirmLabel="Clear all data"
          onCancel={() => setClearAllConfirmOpen(false)}
          onConfirm={() => {
            setClearAllConfirmOpen(false);
            handleClearAllAdminData();
          }}
        />
      )}
      {reloadConfirmOpen && (
        <ActionConfirmModal
          title="Reload the shared workspace?"
          description={
            <p>
              Any local changes that have not synced to the cloud will be discarded. The latest
              shared workspace will replace the data currently shown here.
            </p>
          }
          confirmationText="RELOAD"
          confirmLabel="Reload workspace"
          onCancel={() => setReloadConfirmOpen(false)}
          onConfirm={() => {
            setReloadConfirmOpen(false);
            onReloadCloudWorkspace();
          }}
        />
      )}
      {resetSettingsConfirmOpen && (
        <ActionConfirmModal
          title="Reset calendar settings?"
          description={
            <p>
              This resets the academic year, semester dates, teaching weeks, cohort settings,
              Saturday scheduling, and timing template to their defaults.
            </p>
          }
          confirmationText="RESET"
          confirmLabel="Reset settings"
          onCancel={() => setResetSettingsConfirmOpen(false)}
          onConfirm={() => {
            setResetSettingsConfirmOpen(false);
            handleResetSettings();
          }}
        />
      )}
      {revisionRequestTarget && (
        <ActionConfirmModal
          title={`Request timetable revision`}
          description={
            <p>
              Add a clear reason for requesting a timetable revision from{" "}
              <strong>{revisionRequestTarget.name}</strong>.
            </p>
          }
          inputLabel="Revision reason"
          inputPlaceholder="Explain what needs to change"
          requireInput
          confirmLabel="Send revision request"
          danger={false}
          onCancel={() => setRevisionRequestTarget(null)}
          onConfirm={(reason) => {
            const target = revisionRequestTarget;
            setRevisionRequestTarget(null);
            if (!target) return;
            const now = new Date().toISOString();
            setFaculty((previous) =>
              previous.map((item) =>
                item.id === target.id
                  ? requestTimetableRevision(item, "Admin", reason.trim(), now)
                  : item,
              ),
            );
            showAppNotification(`Requested timetable review from ${target.name}.`, "info");
          }}
        />
      )}
      {approvalRevocationTarget && (
        <ActionConfirmModal
          title="Revoke timetable approval?"
          description={
            <p>
              This removes admin approval from <strong>{approvalRevocationTarget.name}</strong>'s
              timetable.
            </p>
          }
          confirmationText="REVOKE"
          confirmLabel="Revoke approval"
          onCancel={() => setApprovalRevocationTarget(null)}
          onConfirm={() => {
            const target = approvalRevocationTarget;
            setApprovalRevocationTarget(null);
            if (target) handleUpdateLecturerApproval(target);
          }}
        />
      )}
      <AcademicRolloverModal
        isOpen={academicRolloverModalOpen}
        onClose={() => setAcademicRolloverModalOpen(false)}
        currentSemester={safeCurrentSemester}
        setCurrentSemester={setCurrentSemester}
        academicYear={academicYear}
        setAcademicYear={setAcademicYear}
        events={events}
        setEvents={setEvents}
        cohortOneEnabled={cohortOneEnabled}
        cohortTwoEnabled={cohortTwoEnabled}
        setCohortOneEnabled={setCohortOneEnabled}
        setCohortTwoEnabled={setCohortTwoEnabled}
        onNotify={showAppNotification}
        onOpenAutoScheduler={() => setAutoGenModalOpen(true)}
      />
    </main>
  );
}

// ============================================================================
// LECTURER PORTAL (TEACHER VIEW)
// ============================================================================

function TeacherPortal({
  events,
  setEvents,
  faculty,
  setFaculty,
  rooms,
  courses,
  electiveTracks,
  teacherEmail = "",
  academicYear = "2025/26",
  currentSemester = "Semester 2",
  teachingWeeks = DEFAULT_TEACHING_WEEKS,
  semesterStartDate = "2026-01-19",
  semesterEndDate = "2026-04-12",
  autoSaveStatus = "idle",
  onRetryCloudSync,
  onLogout,
}: {
  events: TimetableEvent[];
  setEvents: TimetableEventsSetter;
  faculty: FacultyMember[];
  setFaculty: React.Dispatch<React.SetStateAction<FacultyMember[]>>;
  rooms: RoomFacility[];
  courses: CourseData[];
  electiveTracks: ElectiveTrack[];
  teacherEmail?: string;
  academicYear?: string;
  currentSemester?: "Semester 1" | "Semester 2";
  teachingWeeks?: number;
  semesterStartDate?: string;
  semesterEndDate?: string;
  autoSaveStatus?: AutoSaveStatus;
  onRetryCloudSync?: () => void;
  onLogout: () => void;
}) {
  const [activeTab, setActiveTab] = useState(() => {
    try {
      return sessionStorage.getItem("ac_active_tab_Teacher") || "Home";
    } catch {
      return "Home";
    }
  });
  const [direction, setDirection] = useState<"left" | "right">("right");
  const [animKey, setAnimKey] = useState(0);
  const prevIndexRef = useRef(0);
  const timetableRef = useRef<HTMLElement | null>(null);
  const [teacherCalendarApp, setTeacherCalendarApp] = useState<"google" | "apple">("google");
  const [teacherRescheduleOpen, setTeacherRescheduleOpen] = useState(false);
  const [teacherTargetEvent, setTeacherTargetEvent] = useState<TimetableEvent | null>(null);
  const [teacherNewDay, setTeacherNewDay] = useState(0);
  const [teacherNewSlot, setTeacherNewSlot] = useState(0);
  const [teacherNewRoom, setTeacherNewRoom] = useState("");
  const [teacherOnlineMeeting, setTeacherOnlineMeeting] = useState(false);
  const [teacherRescheduleError, setTeacherRescheduleError] = useState<string | null>(null);
  const [teacherRevisionReason, setTeacherRevisionReason] = useState("");
  const timeSlots = getActiveTimeSlots();

  const matchedFaculty = useMemo(() => {
    const normalizedEmail = teacherEmail.trim().toLowerCase();
    if (!normalizedEmail) return null;
    return faculty.find((member) => member.email.trim().toLowerCase() === normalizedEmail) ?? null;
  }, [faculty, teacherEmail]);

  const currentFaculty: FacultyMember = matchedFaculty || {
    id: "fac-empty",
    name: teacherEmail ? teacherEmail.split("@")[0] : "Unassigned Lecturer",
    department: "Not registered in lecturer database",
    email: teacherEmail,
    confirmed: false,
    confirmedAt: null,
    loadHours: 0,
    unavailability: [],
  };

  const safeTeacherSemester = currentSemester === "Semester 2" ? "Semester 2" : "Semester 1";
  const activeTeacherSemester: 1 | 2 = safeTeacherSemester === "Semester 1" ? 1 : 2;
  const lecturerDisplayName = getLecturerDisplayName(currentFaculty.name);

  // Personal schedule (strictly filtered to active semester and matched database lecturer)
  const teacherEvents = useMemo(
    () =>
      matchedFaculty
        ? events.filter(
            (ev) =>
              ev.semester === activeTeacherSemester &&
              eventIncludesLecturer(ev, matchedFaculty.name),
          )
        : [],
    [events, matchedFaculty, activeTeacherSemester],
  );
  const teacherCourses = useMemo(() => {
    if (!matchedFaculty) return [];

    const lecturerName = normalizeLecturerName(matchedFaculty.name);

    return courses.filter((course) => {
      if ((course.semester ?? activeTeacherSemester) !== activeTeacherSemester) return false;
      return getAssignedLecturers(course).some(
        (name) => normalizeLecturerName(name) === lecturerName,
      );
    });
  }, [courses, matchedFaculty, activeTeacherSemester]);

  const areAllEventLecturersOptedIn = (event: TimetableEvent) => {
    const assignedNames = event.person
      .split(/[;,]/)
      .map((name) => name.trim())
      .filter((name) => name && name.toLowerCase() !== "unassigned");
    return (
      assignedNames.length > 0 &&
      assignedNames.every((name) => {
        const matches = faculty.filter(
          (member) => member.name.trim().toLowerCase() === name.toLowerCase(),
        );
        return matches.length === 1 && matches[0].saturdayOptIn === true;
      })
    );
  };

  const getTeacherScheduleSuggestions = (event: TimetableEvent, onlineMeeting = false) => {
    const canMoveToSaturday =
      currentFaculty.saturdayOptIn === true && areAllEventLecturersOptedIn(event);
    const days = event.day === 5 || canMoveToSaturday ? [0, 1, 2, 3, 4, 5] : [0, 1, 2, 3, 4];

    return getAvailableScheduleSuggestions({
      event,
      events,
      rooms,
      courses,
      facultyMember: currentFaculty,
      facultyMembers: faculty,
      electiveTracks,
      days,
      includeOnline: onlineMeeting,
    }).filter((suggestion) =>
      onlineMeeting
        ? suggestion.roomCode === ONLINE_MEETING_ROOM
        : suggestion.roomCode !== ONLINE_MEETING_ROOM,
    );
  };

  useEffect(() => {
    if (!teacherRescheduleOpen) return;

    const body = document.body;
    const root = document.documentElement;
    const previousBodyOverflow = body.style.overflow;
    const previousRootOverflow = root.style.overflow;
    const previousBodyPaddingRight = body.style.paddingRight;
    const scrollbarWidth = window.innerWidth - root.clientWidth;

    body.style.overflow = "hidden";
    root.style.overflow = "hidden";
    if (scrollbarWidth > 0) body.style.paddingRight = `${scrollbarWidth}px`;

    return () => {
      body.style.overflow = previousBodyOverflow;
      root.style.overflow = previousRootOverflow;
      body.style.paddingRight = previousBodyPaddingRight;
    };
  }, [teacherRescheduleOpen]);

  const teacherNav = [
    ["Home", "dashboard-square-01"],
    ["Timetable", "calendar-03"],
    ["Courses", "book-open-01"],
    ["Unavailability", "time-02"],
    ["Export", "download-04"],
  ];

  const navigate = (label: string) => {
    const nextIndex = teacherNav.findIndex(([l]) => l === label);
    const dir = nextIndex > prevIndexRef.current ? "right" : "left";
    setDirection(dir);
    setAnimKey((k) => k + 1);
    prevIndexRef.current = nextIndex >= 0 ? nextIndex : prevIndexRef.current;
    try {
      sessionStorage.setItem("ac_active_tab_Teacher", label);
    } catch {}
    setActiveTab(label);
    window.scrollTo({ top: 0, left: 0, behavior: "smooth" });
    document.documentElement.scrollTo({ top: 0, left: 0, behavior: "smooth" });
    document.body.scrollTo({ top: 0, left: 0, behavior: "smooth" });
  };

  useEffect(() => {
    try {
      sessionStorage.setItem("ac_active_tab_Teacher", activeTab);
    } catch {}
    const idx = teacherNav.findIndex(([l]) => l === activeTab);
    if (idx >= 0) {
      prevIndexRef.current = idx;
    }
  }, [activeTab]);

  const handleOpenTeacherReschedule = (event: TimetableEvent) => {
    const onlineMeeting = event.onlineMeeting === true;
    const suggestions = getTeacherScheduleSuggestions(event, onlineMeeting);
    const currentRoom = onlineMeeting ? ONLINE_MEETING_ROOM : event.room;
    const suggestion =
      suggestions.find(
        (option) =>
          option.day === event.day &&
          option.slot === event.start &&
          option.roomCode === currentRoom,
      ) || suggestions[0];

    setTeacherTargetEvent(event);
    setTeacherOnlineMeeting(onlineMeeting);
    setTeacherNewDay(suggestion?.day ?? event.day);
    setTeacherNewSlot(suggestion?.slot ?? event.start);
    setTeacherNewRoom(suggestion?.roomCode ?? "");
    setTeacherRescheduleError(null);
    setTeacherRescheduleOpen(true);
  };

  const handleTeacherReschedule = () => {
    if (!teacherTargetEvent) return;

    if (
      teacherNewDay === 5 &&
      teacherTargetEvent.day !== 5 &&
      (currentFaculty.saturdayOptIn !== true || !areAllEventLecturersOptedIn(teacherTargetEvent))
    ) {
      setTeacherRescheduleError(
        "You and every lecturer assigned to this shared class must opt in to Saturday classes.",
      );
      return;
    }

    const isSuggested = getTeacherScheduleSuggestions(
      teacherTargetEvent,
      teacherOnlineMeeting,
    ).some(
      (suggestion) =>
        suggestion.day === teacherNewDay &&
        suggestion.slot === teacherNewSlot &&
        suggestion.roomCode === teacherNewRoom,
    );
    if (!isSuggested) {
      setTeacherRescheduleError(
        "That room and time are no longer available. Choose one of the suggested options.",
      );
      return;
    }

    if (
      !setEvents((prev) =>
        prev.map((event) =>
          event.id === teacherTargetEvent.id
            ? {
                ...event,
                day: teacherNewDay,
                start: teacherNewSlot,
                room: teacherOnlineMeeting ? event.room : teacherNewRoom,
                onlineMeeting: teacherOnlineMeeting,
              }
            : event,
        ),
      )
    )
      return;
    setTeacherRescheduleOpen(false);
    setTeacherRescheduleError(null);
    showAppNotification(
      `${teacherTargetEvent.code} moved. Saving the timetable to the shared workspace.`,
      "info",
    );
  };

  const teacherRescheduleSuggestions = teacherTargetEvent
    ? getTeacherScheduleSuggestions(teacherTargetEvent, teacherOnlineMeeting)
    : [];
  const isTeacherRescheduleSelectionAvailable = teacherRescheduleSuggestions.some(
    (suggestion) =>
      suggestion.day === teacherNewDay &&
      suggestion.slot === teacherNewSlot &&
      suggestion.roomCode === teacherNewRoom,
  );
  const teacherAvailabilityDays = currentFaculty.saturdayOptIn === true ? weekDays6 : weekDays5;

  // Toggle timetable confirmation sign-off
  const handleToggleConfirm = () => {
    const now = new Date().toISOString();
    setFaculty((prev) =>
      prev.map((f) =>
        f.id === currentFaculty.id
          ? f.confirmed
            ? {
                ...f,
                confirmed: false,
                confirmedAt: null,
                adminApproved: false,
                adminApprovedAt: null,
                approvalStatus: "Awaiting lecturer confirmation",
              }
            : markLecturerConfirmed(f, teacherEmail, now)
          : f,
      ),
    );
  };

  const handleRequestRevision = () => {
    const reason = teacherRevisionReason.trim();
    if (!reason) {
      showAppNotification("Enter a reason for the timetable revision.", "error");
      return;
    }
    const now = new Date().toISOString();
    setFaculty((previous) =>
      previous.map((member) =>
        member.id === currentFaculty.id
          ? requestTimetableRevision(member, teacherEmail, reason, now)
          : member,
      ),
    );
    setTeacherRevisionReason("");
    showAppNotification("Revision request sent to the Admin.", "success");
  };

  const handleToggleSaturdayOptIn = (saturdayOptIn: boolean) => {
    setFaculty((prev) =>
      prev.map((member) =>
        member.id === currentFaculty.id ? { ...member, saturdayOptIn } : member,
      ),
    );
  };

  const handleSetOnlineMeeting = (event: TimetableEvent, onlineMeeting: boolean) => {
    if (!onlineMeeting && event.onlineMeeting) {
      const roomConflict = events.find(
        (other) =>
          other.id !== event.id &&
          !other.onlineMeeting &&
          other.day === event.day &&
          other.room === event.room &&
          Math.max(other.start, event.start) <
            Math.min(other.start + (other.span || 1), event.start + (event.span || 1)),
      );
      if (roomConflict) {
        showAppNotification(
          `${event.room} is already occupied by ${roomConflict.code} during that time.`,
          "error",
        );
        return;
      }
    }

    setEvents((prev) =>
      prev.map((item) => (item.id === event.id ? { ...item, onlineMeeting } : item)),
    );
  };

  // Toggle unavailability slot in interactive matrix
  const handleToggleSlotUnavailability = (day: number, slot: number) => {
    setFaculty((prev) =>
      prev.map((f) => {
        if (f.id !== currentFaculty.id) return f;
        const exists = f.unavailability.some((u) => u.day === day && u.slot === slot);
        const updated = exists
          ? f.unavailability.filter((u) => !(u.day === day && u.slot === slot))
          : [...f.unavailability, { day, slot, reason: "Research / Focus Block" }];
        return { ...f, unavailability: updated };
      }),
    );
  };

  return (
    <main className="portal teacher-portal">
      <Header
        role="Teacher"
        onLogout={onLogout}
        userName={lecturerDisplayName}
        term={`${currentSemester} · ${academicYear}`}
        navItems={teacherNav.map(([label, icon]) => ({
          id: label,
          label,
          icon,
        }))}
        activeTab={activeTab}
        onNavigate={navigate}
      />

      <div key={animKey} className={`portal-content page-slide page-slide--${direction}`}>
        {/* =========================================================================
            TEACHER TAB 1: HOME & RADAR
            ========================================================================= */}
        {activeTab === "Home" && (
          <>
            <PageHeading
              eyebrow="FACULTY PORTAL · OVERVIEW"
              title={`Welcome back, ${lecturerDisplayName}.`}
              copy="Review your weekly teaching sessions, room locations, and timetable sign-off status."
              action={
                <button className="date-button" onClick={() => navigate("Timetable")}>
                  <Icon name="calendar-03" /> {currentSemester} · {academicYear}
                </button>
              }
            />

            <section className="operations teacher-saturday-opt-in">
              <div>
                <strong>Saturday teaching preference</strong>
                <p>
                  Your opt-in is available even when Saturday classes are not enabled for general
                  scheduling. Shared classes require every assigned lecturer to opt in.
                </p>
              </div>
              <label className="tt-sat-pill" title="Opt in to being assigned Saturday classes">
                <input
                  type="checkbox"
                  checked={currentFaculty.saturdayOptIn === true}
                  disabled={!matchedFaculty}
                  onChange={(event) => handleToggleSaturdayOptIn(event.target.checked)}
                  aria-label="Accept Saturday classes"
                />
                <span>Accept Saturday classes</span>
              </label>
            </section>

            {/* Timetable Sign-Off Banner */}
            <div
              style={{
                background: currentFaculty.confirmed ? "#e6f4ea" : "#fef7e0",
                border: `1px solid ${currentFaculty.confirmed ? "#ceead6" : "#feefc3"}`,
                borderRadius: "12px",
                padding: "18px 24px",
                marginBottom: "24px",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: "14px",
              }}
            >
              <div>
                <span
                  style={{
                    fontSize: "11px",
                    fontWeight: 700,
                    textTransform: "uppercase",
                    letterSpacing: "0.08em",
                    color: currentFaculty.adminApproved
                      ? "#137333"
                      : currentFaculty.confirmed
                        ? "#15803d"
                        : "#b06000",
                  }}
                >
                  ACADEMIC CITY TIMETABLE SIGN-OFF
                </span>
                <h3 style={{ margin: "4px 0 0", fontSize: "16px", color: "#111" }}>
                  {!matchedFaculty
                    ? `No lecturer profile found for ${teacherEmail || "your account"}`
                    : currentFaculty.adminApproved
                      ? `✓ Your ${safeTeacherSemester} schedule is Approved by Admin`
                      : currentFaculty.confirmed
                        ? `✓ Confirmed — awaiting Admin review & approval`
                        : currentFaculty.approvalStatus === "Revision requested"
                          ? "Revision requested — update your timetable review"
                          : `Please review and confirm your ${safeTeacherSemester} schedule`}
                </h3>
                <p style={{ margin: "2px 0 0", fontSize: "12px", color: "#666" }}>
                  {!matchedFaculty
                    ? "Ask an Admin to add your name and @acity.edu.gh email in Academics → Lecturers."
                    : currentFaculty.adminApproved
                      ? `Approved on ${currentFaculty.adminApprovedAt || "Verified"}. Finalized for ${safeTeacherSemester}.`
                      : currentFaculty.confirmed
                        ? `Signed off on ${currentFaculty.confirmedAt}. Visible to Admin for final approval.`
                        : currentFaculty.approvalStatus === "Revision requested"
                          ? "Your revision request is visible to the Admin."
                          : "Confirming locks your schedule and sends it to the Admin for review and approval."}
                </p>
              </div>
              {matchedFaculty && (
                <div style={{ display: "grid", gap: "8px", minWidth: "280px" }}>
                  <textarea
                    value={teacherRevisionReason}
                    onChange={(event) => setTeacherRevisionReason(event.target.value)}
                    placeholder="Reason for timetable revision (optional)"
                    rows={2}
                    style={{ padding: "8px", borderRadius: "8px", border: "1px solid #d4d4d8" }}
                  />
                  <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end" }}>
                    <button
                      type="button"
                      className="spreadsheet-btn"
                      onClick={handleRequestRevision}
                    >
                      Request Revision
                    </button>
                    <button
                      className="primary-action"
                      style={{
                        background: currentFaculty.confirmed ? "#bbf7d0" : "#000",
                        borderColor: currentFaculty.confirmed ? "#86efac" : "#000",
                        color: currentFaculty.confirmed ? "#166534" : "#fff",
                      }}
                      onClick={handleToggleConfirm}
                    >
                      {currentFaculty.confirmed ? "Update Sign-Off" : "Confirm My Timetable"}
                    </button>
                  </div>
                </div>
              )}
            </div>

            <NextClassRadar
              role="Teacher"
              events={teacherEvents}
              activeSemester={activeTeacherSemester}
              timingGrid={getActiveTimingGrid()}
              facultyName={lecturerDisplayName}
            />

            <div className="section-title spaced">
              <h3>Today's Agenda</h3>
              <span className="muted-label">Monday Teaching Day</span>
            </div>

            <div className="data-list teacher-agenda-list" style={{ marginTop: "12px" }}>
              {teacherEvents
                .filter((ev) => ev.day === 0)
                .map((ev) => (
                  <article key={ev.id}>
                    <time>{timeSlots[ev.start]}</time>
                    <div>
                      <span>
                        {ev.code} · {ev.type}
                      </span>
                      <h3>{ev.title}</h3>
                      <p>
                        <Icon name="building-03" />{" "}
                        {ev.onlineMeeting ? ONLINE_MEETING_ROOM : ev.room} · Level{" "}
                        {(ev.levels?.length ? ev.levels : [ev.level]).join(", ")}
                      </p>
                    </div>
                    <span className={`confirmed-text ${ev.onlineMeeting ? "is-online" : ""}`}>
                      {ev.onlineMeeting ? "Online Meeting" : "Confirmed Room"}
                    </span>
                  </article>
                ))}
            </div>
          </>
        )}

        {/* =========================================================================
            TEACHER TAB 2: TIMETABLE SHEET
            ========================================================================= */}
        {activeTab === "Timetable" && (
          <>
            <PageHeading
              eyebrow="FACULTY PORTAL · SCHEDULE"
              title="Your Teaching Timetable."
              copy="Official 9-period weekly schedule rendered with uniform Academic City borders."
              action={
                <div
                  style={{
                    display: "flex",
                    gap: "10px",
                    flexWrap: "wrap",
                    justifyContent: "flex-end",
                  }}
                >
                  <label className="tt-sat-pill" title="Opt in to being assigned Saturday classes">
                    <input
                      type="checkbox"
                      checked={currentFaculty.saturdayOptIn === true}
                      disabled={!matchedFaculty}
                      onChange={(e) => handleToggleSaturdayOptIn(e.target.checked)}
                    />
                    <span>Accept Saturday classes</span>
                  </label>
                  <TimetablePdfButton
                    targetRef={timetableRef}
                    filename="academic-city-teaching-timetable.pdf"
                    pdfData={{
                      title: `Academic City University · ${lecturerDisplayName} (${currentFaculty.department})`,
                      subtitle: `${safeTeacherSemester} · ${academicYear} Academic Year`,
                      events: teacherEvents,
                      timeSlots,
                      includeSaturday:
                        currentFaculty.saturdayOptIn === true ||
                        teacherEvents.some((event) => event.day === 5),
                    }}
                  />
                  <TimetablePngButton
                    targetRef={timetableRef}
                    filename="academic-city-teaching-timetable.png"
                  />
                </div>
              }
            />

            {autoSaveStatus === "error" && (
              <div className="operations" role="alert" aria-live="assertive">
                The shared timetable could not be saved. Retry the sync or contact an administrator
                before relying on this change.
                {onRetryCloudSync && (
                  <button type="button" className="spreadsheet-btn" onClick={onRetryCloudSync}>
                    Retry sync
                  </button>
                )}
              </div>
            )}
            {autoSaveStatus === "conflict" && (
              <div className="operations" role="alert" aria-live="assertive">
                The shared timetable changed elsewhere. Your move needs administrator review before
                it can be saved.
              </div>
            )}

            <section ref={timetableRef} className="timetable-shell">
              <div className="timetable-toolbar">
                <div>
                  <strong>
                    Academic City University · {lecturerDisplayName} ({currentFaculty.department})
                  </strong>
                  <span>
                    {safeTeacherSemester} · {academicYear} Academic Year
                  </span>
                </div>
                <button
                  style={{
                    fontSize: "11.5px",
                    padding: "4px 10px",
                    border: "1px solid #ccc",
                    borderRadius: "4px",
                    background: "#fff",
                    cursor: "pointer",
                  }}
                  disabled={teacherEvents.length === 0}
                  onClick={() => {
                    if (teacherEvents[0]) handleOpenTeacherReschedule(teacherEvents[0]);
                  }}
                >
                  <Icon name="calendar-add-01" /> Reschedule Class
                </button>
              </div>

              <WeeklyTimetableGrid
                events={teacherEvents}
                saturday={
                  currentFaculty.saturdayOptIn === true ||
                  teacherEvents.some((event) => event.day === 5)
                }
                onEventClick={handleOpenTeacherReschedule}
              />
              {teacherEvents.length === 0 ? (
                <p className="teacher-empty-state">
                  No scheduled classes are assigned to {lecturerDisplayName}.
                </p>
              ) : (
                <details className="teacher-online-options">
                  <summary>Choose online meeting for a class</summary>
                  <div className="teacher-online-options__list">
                    {teacherEvents.map((event) => (
                      <label className="teacher-online-options__row" key={event.id}>
                        <span>
                          <strong>
                            {event.code} · {event.title}
                          </strong>
                          <small>
                            {weekDays6[event.day]} · {timeSlots[event.start]}
                          </small>
                        </span>
                        <select
                          aria-label={`Meeting mode for ${event.code}`}
                          value={event.onlineMeeting ? "online" : "in-person"}
                          onChange={(e) =>
                            handleSetOnlineMeeting(event, e.target.value === "online")
                          }
                        >
                          <option value="in-person">In person · {event.room}</option>
                          <option value="online">{ONLINE_MEETING_ROOM}</option>
                        </select>
                      </label>
                    ))}
                  </div>
                </details>
              )}
            </section>

            {teacherRescheduleOpen &&
              teacherTargetEvent &&
              createPortal(
                <div className="modal-backdrop" onClick={() => setTeacherRescheduleOpen(false)}>
                  <div
                    className="modal-dialog reschedule-dialog"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="teacher-reschedule-title"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="modal-header">
                      <h3 id="teacher-reschedule-title">
                        <Icon name="calendar-03" /> Reschedule Your Class
                      </h3>
                      <button
                        className="close-btn"
                        aria-label="Close reschedule dialog"
                        onClick={() => setTeacherRescheduleOpen(false)}
                      >
                        &times;
                      </button>
                    </div>
                    <div className="modal-body reschedule-modal-body">
                      <label className="teacher-reschedule-label">
                        <span>Class session</span>
                        <select
                          className="reschedule-modal-control"
                          value={teacherTargetEvent.id}
                          onChange={(e) => {
                            const selectedEvent = teacherEvents.find(
                              (event) => event.id === e.target.value,
                            );
                            if (selectedEvent) handleOpenTeacherReschedule(selectedEvent);
                          }}
                        >
                          {teacherEvents.map((event) => (
                            <option key={event.id} value={event.id}>
                              {event.code} · {event.title}
                            </option>
                          ))}
                        </select>
                      </label>

                      <div className="reschedule-event-details">
                        <p>
                          <strong>Current schedule:</strong> {weekDays6[teacherTargetEvent.day]} ·{" "}
                          {timeSlots[teacherTargetEvent.start]}
                        </p>
                        <p>
                          <strong>Classroom:</strong>{" "}
                          {teacherTargetEvent.onlineMeeting
                            ? ONLINE_MEETING_ROOM
                            : teacherTargetEvent.room}
                        </p>
                      </div>

                      <p className="teacher-reschedule-guidance">
                        Only suitable rooms and times that fit your availability and avoid your
                        other classes are suggested. Your “Accept Saturday classes” opt-in enables
                        Saturday moves even when the admin-wide Saturday setting is off. For shared
                        classes, every assigned lecturer must opt in.
                      </p>

                      <label className="teacher-reschedule-label">
                        <span>
                          <input
                            type="checkbox"
                            checked={teacherOnlineMeeting}
                            onChange={(e) => {
                              const onlineMeeting = e.target.checked;
                              const suggestions = teacherTargetEvent
                                ? getTeacherScheduleSuggestions(teacherTargetEvent, onlineMeeting)
                                : [];
                              const next =
                                suggestions.find(
                                  (suggestion) =>
                                    suggestion.day === teacherNewDay &&
                                    suggestion.slot === teacherNewSlot,
                                ) || suggestions[0];
                              setTeacherOnlineMeeting(onlineMeeting);
                              setTeacherNewDay(next?.day ?? -1);
                              setTeacherNewSlot(next?.slot ?? -1);
                              setTeacherNewRoom(next?.roomCode ?? "");
                              setTeacherRescheduleError(null);
                            }}
                          />{" "}
                          Online meeting (no room needed)
                        </span>
                      </label>

                      {teacherRescheduleSuggestions.length > 0 ? (
                        <label className="teacher-reschedule-label">
                          <span>
                            {teacherOnlineMeeting
                              ? "Available day and time"
                              : "Available day, time, and suitable room"}
                          </span>
                          <select
                            className="reschedule-modal-control"
                            value={
                              isTeacherRescheduleSelectionAvailable
                                ? getScheduleSuggestionKey({
                                    day: teacherNewDay,
                                    slot: teacherNewSlot,
                                    roomCode: teacherNewRoom,
                                  })
                                : ""
                            }
                            onChange={(e) => {
                              const suggestion = teacherRescheduleSuggestions.find(
                                (option) => getScheduleSuggestionKey(option) === e.target.value,
                              );
                              if (!suggestion) return;
                              setTeacherNewDay(suggestion.day);
                              setTeacherNewSlot(suggestion.slot);
                              setTeacherNewRoom(suggestion.roomCode);
                              setTeacherRescheduleError(null);
                            }}
                          >
                            {teacherRescheduleSuggestions.map((suggestion) => (
                              <option
                                key={getScheduleSuggestionKey(suggestion)}
                                value={getScheduleSuggestionKey(suggestion)}
                              >
                                {teacherOnlineMeeting
                                  ? `${weekDays6[suggestion.day]} · ${getScheduleSuggestionTimeLabel(suggestion, teacherTargetEvent?.span || 1)}`
                                  : getScheduleSuggestionLabel(
                                      suggestion,
                                      rooms,
                                      teacherTargetEvent?.span || 1,
                                    )}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : (
                        <p className="teacher-reschedule-empty" role="status">
                          No suitable free room and time match this class and your availability.
                        </p>
                      )}

                      {teacherRescheduleError && (
                        <p className="teacher-reschedule-error" role="alert">
                          {teacherRescheduleError}
                        </p>
                      )}
                    </div>
                    <div className="modal-footer reschedule-modal-footer">
                      <button
                        type="button"
                        className="secondary-action"
                        onClick={() => setTeacherRescheduleOpen(false)}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="primary-action"
                        onClick={handleTeacherReschedule}
                        disabled={!isTeacherRescheduleSelectionAvailable}
                      >
                        Save New Schedule
                      </button>
                    </div>
                  </div>
                </div>,
                document.body,
              )}
          </>
        )}

        {/* =========================================================================
            TEACHER TAB 3: ASSIGNED COURSES
            ========================================================================= */}
        {activeTab === "Courses" && (
          <>
            <PageHeading
              eyebrow="FACULTY PORTAL · CURRICULUM"
              title="Your Courses & Contact Hours."
              copy={`Course sections assigned to you for ${safeTeacherSemester}, including lecture and laboratory allocations.`}
            />
            <div className="data-table teacher-course-table" role="table">
              <div className="table-head" role="row">
                <span>Course</span>
                <span>Department</span>
                <span>Sections</span>
                <span>Enrollment / Groups</span>
                <span>Contact Hours</span>
                <span>Status</span>
              </div>
              {teacherCourses.length > 0 ? (
                teacherCourses.map((course) => (
                  <div className="table-row" role="row" key={course.code}>
                    <span>
                      <b>{course.code}</b>
                      <small>{course.title}</small>
                    </span>
                    <span data-label="Department">{course.department}</span>
                    <span data-label="Sections">
                      {course.sections && course.sections > 1
                        ? `${course.sections} sections`
                        : "1 section"}
                    </span>
                    <span data-label="Enrollment / groups">
                      {course.requiresSplit
                        ? course.groupAllocation
                        : `${course.enrollment} students`}
                    </span>
                    <span data-label="Contact hours">
                      {course.lectureHours > 0 && `${course.lectureHours}h Lecture`}
                      {course.lectureHours > 0 && course.labHours > 0 && " + "}
                      {course.labHours > 0 && `${course.labHours}h Lab`}
                    </span>
                    <span data-label="Status">
                      <span className="badge-confirmed">Active</span>
                    </span>
                  </div>
                ))
              ) : (
                <div className="table-row" role="row">
                  <span style={{ gridColumn: "1 / -1" }}>
                    No courses are currently assigned to you.
                  </span>
                </div>
              )}
            </div>
          </>
        )}

        {/* =========================================================================
            TEACHER TAB 4: INTERACTIVE UNAVAILABILITY DECLARATION MATRIX
            ========================================================================= */}
        {activeTab === "Unavailability" && (
          <>
            <PageHeading
              eyebrow="FACULTY PORTAL · AVAILABILITY"
              title="Declare Teaching Unavailability."
              copy="Click on slots in the interactive weekly grid below to block times you cannot teach."
            />

            <div className="split-box">
              <p style={{ margin: 0, fontSize: "12.5px" }}>
                <strong>Interactive Mode:</strong> Click any cell in the 9-period matrix to toggle
                unavailability. Red cross-hatched slots are communicated directly to the Automated
                Scheduling Engine.
              </p>
            </div>

            {/* Interactive Unavailability Matrix Grid */}
            <div className="unavail-matrix-shell">
              <div
                className={`unavail-matrix ${teacherAvailabilityDays.length === 6 ? "has-saturday" : ""}`}
              >
                <div className="unavail-header-cell">Time</div>
                {teacherAvailabilityDays.map((d) => (
                  <div className="unavail-header-cell" key={d}>
                    {d}
                  </div>
                ))}

                {timeSlots.map((time, rowIdx) => {
                  return (
                    <React.Fragment key={time}>
                      <div className="unavail-time-cell">{time}</div>
                      {teacherAvailabilityDays.map((_, colIdx) => {
                        const isBlocked = currentFaculty.unavailability.some(
                          (u) => u.day === colIdx && u.slot === rowIdx,
                        );
                        return (
                          <div
                            key={`${colIdx}-${rowIdx}`}
                            className={`unavail-slot ${isBlocked ? "is-blocked" : ""}`}
                            onClick={() => handleToggleSlotUnavailability(colIdx, rowIdx)}
                            title={
                              isBlocked
                                ? "Blocked: Click to unblock"
                                : "Available: Click to mark unavailable"
                            }
                          >
                            {isBlocked ? "Unavailable" : ""}
                          </div>
                        );
                      })}
                    </React.Fragment>
                  );
                })}
              </div>
            </div>

            <div style={{ marginTop: "18px" }}>
              <span className="muted-label">Active Blocked Windows:</span>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "6px" }}>
                {currentFaculty.unavailability.map((u, i) => (
                  <span
                    key={i}
                    style={{
                      background: "#f5f5f5",
                      color: "#111",
                      border: "1px solid #bbb",
                      padding: "4px 8px",
                      borderRadius: "4px",
                      fontSize: "11px",
                      fontWeight: 600,
                    }}
                  >
                    {weekDays6[u.day]} {timeSlots[u.slot]} ({u.reason})
                  </span>
                ))}
              </div>
            </div>
          </>
        )}

        {/* =========================================================================
            TEACHER TAB 5: EXPORT & CALENDAR
            ========================================================================= */}
        {activeTab === "Export" && (
          <>
            <div className="timetable-pdf-source" aria-hidden="true">
              <section ref={timetableRef} className="timetable-shell">
                <div className="timetable-toolbar">
                  <div>
                    <strong>
                      Academic City University · {lecturerDisplayName} ({currentFaculty.department})
                    </strong>
                    <span>
                      {safeTeacherSemester} · {academicYear} Academic Year
                    </span>
                  </div>
                </div>
                <WeeklyTimetableGrid
                  events={teacherEvents}
                  saturday={
                    currentFaculty.saturdayOptIn === true ||
                    teacherEvents.some((event) => event.day === 5)
                  }
                />
                {teacherEvents.length === 0 && (
                  <p className="teacher-empty-state">
                    No scheduled classes are assigned to {lecturerDisplayName}.
                  </p>
                )}
              </section>
            </div>
            <PageHeading
              eyebrow="FACULTY PORTAL · EXPORT"
              title="Export Your Schedule."
              copy="Download print-ready PDFs, export Apple/Google calendar files, or subscribe to live feeds."
            />
            <div className="export-grid">
              <article>
                <Icon name="pdf-02" />
                <h3>PDF Timetable</h3>
                <p>Print-ready landscape sheet with complete room and cohort details.</p>
                <TimetablePdfButton
                  targetRef={timetableRef}
                  filename="academic-city-teaching-timetable.pdf"
                  label="Download PDF"
                  iconName="download-04"
                  className="export-pdf-button"
                  pdfData={{
                    title: `Academic City University · ${lecturerDisplayName} (${currentFaculty.department})`,
                    subtitle: `${safeTeacherSemester} · ${academicYear} Academic Year`,
                    events: teacherEvents,
                    timeSlots,
                    includeSaturday:
                      currentFaculty.saturdayOptIn === true ||
                      teacherEvents.some((event) => event.day === 5),
                  }}
                />
              </article>
              <article>
                <Icon name="calendar-03" />
                <h3>Apple &amp; Google Calendar</h3>
                <div style={{ display: "flex", gap: "6px", marginBottom: "8px" }}>
                  {(["google", "apple"] as const).map((app) => (
                    <button
                      key={app}
                      type="button"
                      onClick={() => setTeacherCalendarApp(app)}
                      style={{
                        flex: 1,
                        padding: "6px 10px",
                        borderRadius: "6px",
                        border: teacherCalendarApp === app ? "1px solid #000" : "1px solid #d4d4d8",
                        background: teacherCalendarApp === app ? "#000" : "#fff",
                        color: teacherCalendarApp === app ? "#fff" : "#111",
                        fontSize: "12px",
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      {app === "google" ? "Google Calendar" : "Apple Calendar"}
                    </button>
                  ))}
                </div>
                {(() => {
                  const syncRange = resolveSemesterDateRange({
                    calendarName: `ACity Teaching · ${lecturerDisplayName}`,
                    semesterStartDate,
                    semesterEndDate,
                    teachingWeeks,
                  });
                  return (
                    <>
                      <p>
                        {teacherCalendarApp === "google"
                          ? `Exports ${syncRange.weeks} weeks (${syncRange.startStr} to ${syncRange.endStr}) and opens Google Calendar Import.`
                          : `Downloads a ${syncRange.weeks}-week .ics file (${syncRange.startStr} to ${syncRange.endStr}) for Apple Calendar.`}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          const opts = {
                            calendarName: `ACity Teaching · ${lecturerDisplayName}`,
                            semesterStartDate,
                            semesterEndDate,
                            teachingWeeks,
                          };
                          if (teacherCalendarApp === "google") {
                            triggerGoogleCalendarSync(
                              "teacher-timetable.ics",
                              teacherEvents,
                              opts,
                              "No classes scheduled yet to export.",
                            );
                            return;
                          }
                          const ok = downloadTimetableICS(
                            "teacher-timetable.ics",
                            teacherEvents,
                            opts,
                          );
                          showAppNotification(
                            !ok
                              ? "No classes scheduled yet to export."
                              : `Downloaded teacher-timetable.ics for Apple Calendar (${syncRange.weeks} weeks: ${syncRange.startStr} to ${syncRange.endStr}).`,
                            ok ? "success" : "info",
                          );
                        }}
                      >
                        {teacherCalendarApp === "google"
                          ? "Sync with Google Calendar"
                          : "Download for Apple Calendar (.ics)"}{" "}
                        <Icon
                          name={teacherCalendarApp === "google" ? "arrow-right-01" : "download-04"}
                        />
                      </button>
                    </>
                  );
                })()}
              </article>
            </div>
          </>
        )}
      </div>

      <LiquidGlassBottomBar
        items={teacherNav.map(([label, icon]) => ({ id: label, label, icon }))}
        selectedIndex={teacherNav.findIndex(([l]) => l === activeTab)}
        onSelect={(idx) => navigate(teacherNav[idx][0])}
      />
    </main>
  );
}

// ============================================================================
// STUDENT PORTAL (STUDENT EXPERIENCE)
// ============================================================================

function StudentElectiveTrackSelect({
  value,
  tracks = [],
  onChange,
}: {
  value: string;
  tracks?: ElectiveTrack[];
  onChange: (trackName: string) => void;
}) {
  const safeTracks = Array.isArray(tracks) ? tracks : [];
  return (
    <label className="tt-filter-item">
      <span className="tt-filter-label">Elective track</span>
      <select
        className="tt-filter-select"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">Regular programme · core courses only</option>
        {safeTracks.map((track) => (
          <option key={track.name} value={track.name}>
            {track.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function StudentPortal({
  events,
  rooms,
  courses,
  cloudStatus,
  onRetryCloudWorkspace,
  academicProgrammes,
  trackElectiveCourses,
  electiveTracks,
  exams,
  demoAccount,
  currentSemester,
  academicYear = "2025/26",
  teachingWeeks = DEFAULT_TEACHING_WEEKS,
  semesterStartDate = "2026-01-19",
  semesterEndDate = "2026-04-12",
  upcomingEvents = initialUpcomingEvents,
  onLogout,
}: {
  events: TimetableEvent[];
  rooms: RoomFacility[];
  courses: CourseData[];
  cloudStatus: "checking" | "connected" | "local" | "error";
  onRetryCloudWorkspace: () => void;
  academicProgrammes: AcademicProgrammeRecord[];
  trackElectiveCourses: CourseData[];
  electiveTracks: ElectiveTrack[];
  exams: ExamEntry[];
  demoAccount: DemoAccount;
  currentSemester: "Semester 1" | "Semester 2";
  academicYear?: string;
  teachingWeeks?: number;
  semesterStartDate?: string;
  semesterEndDate?: string;
  upcomingEvents?: UpcomingEventItem[];
  onLogout: () => void;
}) {
  const [activeTab, setActiveTab] = useState(() => {
    try {
      return sessionStorage.getItem("ac_active_tab_Student") || "Home";
    } catch {
      return "Home";
    }
  });
  const [direction, setDirection] = useState<"left" | "right">("right");
  const [animKey, setAnimKey] = useState(0);
  const prevIndexRef = useRef(0);
  const timetableRef = useRef<HTMLElement | null>(null);
  const [studentCalendarApp, setStudentCalendarApp] = useState<"google" | "apple">("google");

  // Safe array fallbacks preventing null/undefined crashes from storage (no mock data fallbacks)
  const safeElectiveTracks =
    Array.isArray(electiveTracks) && electiveTracks.length > 0
      ? electiveTracks
      : initialElectiveTracks;
  const safeCourses = Array.isArray(courses) ? courses : [];
  const safeTrackElectiveCourses =
    Array.isArray(trackElectiveCourses) && trackElectiveCourses.length > 0
      ? trackElectiveCourses
      : initialTrackElectiveCourses;
  const safeEvents = Array.isArray(events) ? events : [];
  const safeExams = Array.isArray(exams) ? exams : [];
  const safeUpcomingEvents = Array.isArray(upcomingEvents) ? upcomingEvents : [];
  const safeCurrentSemester: "Semester 1" | "Semester 2" =
    typeof currentSemester === "string" &&
    (currentSemester === "Semester 1" || currentSemester === "Semester 2")
      ? currentSemester
      : (currentSemester as unknown as { data?: string })?.data === "Semester 2"
        ? "Semester 2"
        : "Semester 1";

  // Student Major & Level Selection State (shared by route/programme, not individualized)
  const validMajorCodes = useMemo(
    () => new Set<string>(academicProgrammes.map((p) => p.code)),
    [academicProgrammes],
  );
  const [studentMajor, setStudentMajor] = useState<Programme>(() => {
    try {
      const urlMajor = new URLSearchParams(window.location.search).get("major")?.toUpperCase();
      if (urlMajor && validMajorCodes.has(urlMajor)) {
        return urlMajor;
      }
      const saved = localStorage.getItem("ac_student_major");
      if (saved && validMajorCodes.has(saved)) {
        return saved;
      }
    } catch {}
    return demoAccount.major ?? "CS";
  });
  const [studentLevel, setStudentLevel] = useState<AcademicLevel>(() => {
    try {
      const urlLevel = new URLSearchParams(window.location.search).get("level");
      if (urlLevel === "100" || urlLevel === "200" || urlLevel === "300" || urlLevel === "400") {
        return urlLevel;
      }
      const saved = localStorage.getItem("ac_student_level");
      if (saved === "100" || saved === "200" || saved === "300" || saved === "400") {
        return saved;
      }
    } catch {}
    return demoAccount.level ?? "400";
  });
  const studentProgrammesForLevel = academicProgrammes.filter((programme) =>
    programme.levels.includes(studentLevel),
  );

  useEffect(() => {
    try {
      localStorage.setItem("ac_student_major", studentMajor);
      localStorage.setItem("ac_student_level", studentLevel);
    } catch {}
  }, [studentMajor, studentLevel]);

  useEffect(() => {
    if (!studentProgrammesForLevel.some((programme) => programme.code === studentMajor)) {
      setStudentMajor(studentProgrammesForLevel[0]?.code ?? "CS");
    }
  }, [studentMajor, studentProgrammesForLevel]);

  const majorLabels: Record<string, string> = useMemo(() => {
    const map: Record<string, string> = {};
    academicProgrammes.forEach((p) => {
      map[p.code] = `${p.name} (${p.code})`;
    });
    return map;
  }, [academicProgrammes]);

  // Elective Selection State
  const [selectedTrack, setSelectedTrack] = useSessionState(
    `ac_student_track:${demoAccount.email}`,
    demoAccount.track ?? "",
    (value): value is string =>
      typeof value === "string" &&
      (!value ||
        safeElectiveTracks.some((track) => track.name === value && track.major === studentMajor)),
  );
  const [selectedElectives, setSelectedElectives] = useSessionState<string[]>(
    `ac_student_electives:${demoAccount.email}`,
    demoAccount.track ? [] : (demoAccount.electives ?? []),
    (value): value is string[] =>
      Array.isArray(value) && value.every((code) => typeof code === "string"),
  );
  const selectedSemester = safeCurrentSemester === "Semester 1" ? 1 : 2;
  const activeTrack = safeElectiveTracks.find(
    (track) => track.name === selectedTrack && track.major === studentMajor,
  );
  const isTrackDemo = activeTrack !== undefined;
  const activeTrackElectiveCourses = [
    ...safeTrackElectiveCourses,
    ...safeCourses.filter((course) => course.electiveTrack !== undefined),
  ];
  const activeTrackSchedule = activeTrack
    ? getTrackElectiveEvents(
        activeTrack,
        activeTrackElectiveCourses,
        safeElectiveTracks,
        safeEvents,
        rooms,
      )
    : { events: [], unscheduledCourseCodes: [] };
  const activeTrackElectiveEvents = activeTrackSchedule.events;
  const trackElectiveCodes = activeTrack
    ? [...activeTrack.semester1, ...activeTrack.semester2]
    : [];
  const enrolledElectiveCodes = isTrackDemo ? trackElectiveCodes : selectedElectives;
  const [activeStudentElective, setActiveStudentElective] = useSessionState(
    `ac_student_active_elective:${demoAccount.email}`,
    demoAccount.electives?.[0] ?? "core",
    (value): value is string => typeof value === "string",
  );
  const handleTrackSelection = (trackName: string) => {
    setSelectedTrack(trackName);
    setSelectedElectives([]);
    setActiveStudentElective("core");
  };
  const activeTimetableElective = activeStudentElective;
  const setActiveTimetableElective = setActiveStudentElective;
  const studentElectiveCourses = isTrackDemo
    ? [...safeCourses, ...safeTrackElectiveCourses]
    : safeCourses;
  const currentStudentElectives = studentElectiveCourses
    .filter((course) => {
      const levels = getCourseLevels(course);
      const majors = getCourseMajorCodes(course.programmes, course.universal, studentLevel);
      const semester = course.electiveSemester ?? course.semester;
      return (
        (/\(Elective\)/i.test(course.title) || course.electiveTrack !== undefined) &&
        (semester === undefined || semester === selectedSemester) &&
        (levels.length === 0 || levels.includes(studentLevel)) &&
        (course.electiveMajor
          ? course.electiveMajor === studentMajor
          : !course.programmes ||
            majors.length === 0 ||
            majors.includes("ALL") ||
            majors.includes(studentMajor))
      );
    })
    .map((course) => ({
      ...course,
      prereqs: course.prerequisites ?? [],
      seats: Math.max(8, 50 - (course.enrollment ?? 0)),
    }));
  const selectedElectiveCourses = enrolledElectiveCodes.map((code) =>
    studentElectiveCourses.find(
      (course) => normalizeCourseIdentifier(course.code) === normalizeCourseIdentifier(code),
    ),
  );
  const selectedElectiveCourse = selectedElectiveCourses[0];
  const studentElectiveOptions = activeTrack
    ? activeTrackElectiveCourses
        .filter((course) =>
          (selectedSemester === 1 ? activeTrack.semester1 : activeTrack.semester2).some(
            (code) => normalizeCourseIdentifier(code) === normalizeCourseIdentifier(course.code),
          ),
        )
        .map((course) => ({
          ...course,
          seats: Math.max(8, 50 - course.enrollment),
          prereqs: course.prerequisites ?? [],
          semester: activeTrack.semester1.some(
            (code) => normalizeCourseIdentifier(code) === normalizeCourseIdentifier(course.code),
          )
            ? 1
            : 2,
        }))
        .sort((a, b) => a.semester - b.semester)
    : [];
  const timetableElectiveOptions = studentElectiveOptions.filter((course) => {
    if (
      !enrolledElectiveCodes.some(
        (code) => normalizeCourseIdentifier(code) === normalizeCourseIdentifier(course.code),
      )
    ) {
      return false;
    }
    return !isTrackDemo || ("semester" in course && course.semester === selectedSemester);
  });
  const hasCurrentSemesterElectives = timetableElectiveOptions.length > 0;
  const selectedSemesterElectives = activeTrack
    ? selectedSemester === 1
      ? activeTrack.semester1
      : activeTrack.semester2
    : [];
  const availableSemesterTracks = safeElectiveTracks.filter(
    (track) =>
      track.major === studentMajor &&
      (selectedSemester === 1 ? track.semester1 : track.semester2).some((code) =>
        activeTrackElectiveCourses.some(
          (course) => normalizeCourseIdentifier(course.code) === normalizeCourseIdentifier(code),
        ),
      ),
  );
  useEffect(() => {
    if (
      activeStudentElective !== "core" &&
      !timetableElectiveOptions.some(
        (course) =>
          normalizeCourseIdentifier(course.code) ===
          normalizeCourseIdentifier(activeStudentElective),
      )
    ) {
      setActiveStudentElective("core");
    }
  }, [activeStudentElective, setActiveStudentElective, timetableElectiveOptions]);
  const studentPassedCourses = ["CS 101", "CS 102", "CS 201", "MATH 201", "CS 301"];
  const studentProgressionStatus = "Approved";

  const studentNav = [
    ["Home", "dashboard-square-01"],
    ["Timetable", "calendar-03"],
    ["Courses", "book-open-01"],
    ["Rooms", "building-01"],
    ["Export", "download-04"],
  ];

  const navigate = (label: string) => {
    const nextIndex = studentNav.findIndex(([l]) => l === label);
    const dir = nextIndex > prevIndexRef.current ? "right" : "left";
    setDirection(dir);
    setAnimKey((k) => k + 1);
    prevIndexRef.current = nextIndex >= 0 ? nextIndex : prevIndexRef.current;
    try {
      sessionStorage.setItem("ac_active_tab_Student", label);
    } catch {}
    setActiveTab(label);
    window.scrollTo({ top: 0, left: 0, behavior: "smooth" });
    document.documentElement.scrollTo({ top: 0, left: 0, behavior: "smooth" });
    document.body.scrollTo({ top: 0, left: 0, behavior: "smooth" });
  };

  useEffect(() => {
    try {
      sessionStorage.setItem("ac_active_tab_Student", activeTab);
    } catch {}
    const idx = studentNav.findIndex(([l]) => l === activeTab);
    if (idx >= 0) {
      prevIndexRef.current = idx;
    }
  }, [activeTab]);

  // Apply major-specific split groups and show only the student's selected electives.
  const studentEvents = useMemo(() => {
    const regularCoreCourseCodes = new Set<string>();
    const activeTrackCoreEvents =
      courses.length === 0
        ? []
        : getConflictFreeTrackCoreEvents(events, electiveTracks, rooms).filter((event) => {
            const originalCourse = safeCourses.find((course) => eventMatchesCourse(event, course));
            return (
              !originalCourse ||
              courses.some(
                (course) =>
                  normalizeCourseIdentifier(course.code) ===
                  normalizeCourseIdentifier(originalCourse.code),
              )
            );
          });
    return (
      events.length === 0
        ? []
        : [
            ...events,
            ...(selectedSemester === 1 ? activeTrackCoreEvents : []),
            ...activeTrackElectiveEvents,
          ]
    ).filter((event) => {
      if (event.semester !== selectedSemester) return false;
      const eventMajors: (Programme | "ALL")[] =
        event.majors && event.majors.length > 0 ? event.majors : [event.major];
      if (
        (!eventMajors.includes(studentMajor) && !eventMajors.includes("ALL")) ||
        !timetableEventIncludesLevel(event, studentLevel)
      ) {
        return false;
      }

      const course = findCourseForEvent(event, courses);
      if (event.group && event.group !== "All") {
        if (event.majors?.length) {
          if (!event.majors.includes(studentMajor)) return false;
        } else if (course?.requiresSplit) {
          const assignedGroup = getAssignedGroupForMajor(course, studentMajor);
          if (assignedGroup === undefined || event.group !== assignedGroup) return false;
        }
      }

      const electiveCourse = getElectiveCourseForEvent(event, studentElectiveCourses);
      const isTrackElectiveEvent = trackElectiveCatalog.some((course) =>
        normalizeCourseIdentifier(event.code).includes(normalizeCourseIdentifier(course.code)),
      );
      if (isTrackDemo && electiveCourse) {
        return (
          event.id.startsWith("track-elective-") &&
          selectedSemesterElectives.some(
            (code) =>
              normalizeCourseIdentifier(code) === normalizeCourseIdentifier(electiveCourse.code),
          )
        );
      }

      if (!isTrackDemo && (electiveCourse || isTrackElectiveEvent)) {
        return (
          electiveCourse !== undefined &&
          activeTimetableElective !== "core" &&
          normalizeCourseIdentifier(activeTimetableElective) ===
            normalizeCourseIdentifier(electiveCourse.code)
        );
      }

      if (isTrackDemo) {
        return trackCoreCourseCodes.some((code) =>
          normalizeCourseIdentifier(event.code).includes(normalizeCourseIdentifier(code)),
        );
      }

      if (!isTrackDemo) {
        const courseCode = normalizeCourseIdentifier(event.code);
        if (!regularCoreCourseCodes.has(courseCode) && regularCoreCourseCodes.size >= 9) {
          return false;
        }
        regularCoreCourseCodes.add(courseCode);
      }

      return (
        !electiveCourse ||
        (activeTimetableElective !== "core" &&
          normalizeCourseIdentifier(activeTimetableElective) ===
            normalizeCourseIdentifier(electiveCourse.code))
      );
    });
  }, [
    activeTimetableElective,
    activeTrackElectiveEvents,
    courses,
    events,
    isTrackDemo,
    selectedSemesterElectives,
    selectedSemester,
    studentElectiveCourses,
    studentMajor,
    studentLevel,
    electiveTracks,
    rooms,
  ]);

  const studentCoreCourses = getCoursesForStudent(
    safeCourses,
    studentMajor,
    studentLevel,
    selectedSemester,
  );
  const studentExamElectiveCourses = [...courses, ...trackElectiveCourses].filter((course) =>
    /\(Elective\)/i.test(course.title),
  );
  const studentExams = exams.filter((exam) => {
    const examCode = normalizeCourseIdentifier(exam.code);
    const electiveCodes = new Set([
      ...events
        .filter((event) => normalizeCourseIdentifier(event.code).includes(examCode))
        .map(
          (event) =>
            getElectiveCourseForEvent(event, studentElectiveCourses.concat(trackElectiveCourses))
              ?.code,
        )
        .filter((code): code is string => code !== undefined),
      ...studentExamElectiveCourses
        .filter((course) => examCode.includes(normalizeCourseIdentifier(course.code)))
        .map((course) => course.code),
    ]);

    return (
      electiveCodes.size === 0 ||
      Array.from(electiveCodes).some((electiveCode) =>
        currentStudentElectives.some(
          (course) =>
            normalizeCourseIdentifier(course.code) === normalizeCourseIdentifier(electiveCode),
        ),
      )
    );
  });

  return (
    <main className="portal student-portal">
      <Header
        role="Student"
        onLogout={onLogout}
        logoutLabel="Change portal"
        userName={`${studentMajor} · Level ${studentLevel}`}
        term={`${safeCurrentSemester} · ${academicYear}`}
        navItems={studentNav.map(([label, icon]) => ({
          id: label,
          label,
          icon,
        }))}
        activeTab={activeTab}
        onNavigate={navigate}
      />

      <div key={animKey} className={`portal-content page-slide page-slide--${direction}`}>
        <StudentWorkspaceNotice status={cloudStatus} onRetry={onRetryCloudWorkspace} />

        {/* =========================================================================
            STUDENT TAB 1: HOME (RADAR + GHANA HOLIDAYS + ACADEMIC STANDING)
            ========================================================================= */}
        {activeTab === "Home" && (
          <>
            <PageHeading
              eyebrow="STUDENT PORTAL · TIMETABLE LOOKUP"
              title="Find Your Class Timetable."
              copy="Select your academic major and level to view your weekly class schedule."
              action={
                <button className="date-button" onClick={() => navigate("Timetable")}>
                  <Icon name="calendar-03" /> View {studentMajor} L{studentLevel} Timetable
                </button>
              }
            />

            {/* Major & Level Route Picker */}
            <section
              className="operations"
              style={{
                marginBottom: "20px",
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                gap: "12px",
                alignItems: "end",
              }}
            >
              <label style={{ display: "grid", gap: "6px", fontSize: "12.5px", fontWeight: 600 }}>
                <span>Select Major / Programme</span>
                <select
                  className="tt-filter-select"
                  value={studentMajor}
                  onChange={(e) => setStudentMajor(e.target.value as Programme)}
                >
                  {studentProgrammesForLevel.map((programme) => (
                    <option key={programme.code} value={programme.code}>
                      {majorLabels[programme.code]}
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ display: "grid", gap: "6px", fontSize: "12.5px", fontWeight: 600 }}>
                <span>Select Level</span>
                <select
                  className="tt-filter-select"
                  value={studentLevel}
                  onChange={(e) => setStudentLevel(e.target.value as AcademicLevel)}
                >
                  {(["100", "200", "300", "400"] as AcademicLevel[]).map((lvl) => (
                    <option key={lvl} value={lvl}>
                      Level {lvl}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="primary-action"
                onClick={() => navigate("Timetable")}
                style={{ height: "40px", justifyContent: "center" }}
              >
                Show Timetable <Icon name="arrow-right-01" />
              </button>
            </section>

            <NextClassRadar
              role="Student"
              events={studentEvents}
              activeSemester={selectedSemester}
              timingGrid={getActiveTimingGrid()}
            />

            {/* Timetable Quick Summary */}
            <div className="metrics" style={{ marginTop: "24px" }}>
              <article>
                <span>Programme &amp; Level</span>
                <strong>
                  {studentMajor} · L{studentLevel}
                </strong>
                <small>{safeCurrentSemester}</small>
              </article>
              <article>
                <span>Scheduled Sessions</span>
                <strong>{studentEvents.length}</strong>
                <small>Weekly classes on your timetable</small>
              </article>
            </div>
          </>
        )}

        {/* =========================================================================
            STUDENT TAB 2: TIMETABLE SHEET
            ========================================================================= */}
        {activeTab === "Timetable" && (
          <>
            <PageHeading
              eyebrow="STUDENT PORTAL · SCHEDULE"
              title={`${majorLabels[studentMajor]} · Level ${studentLevel}`}
              copy={`Showing ${safeCurrentSemester} classes for ${majorLabels[studentMajor]}, Level ${studentLevel}.`}
              action={
                <div
                  style={{ display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "center" }}
                >
                  <div className="tt-filter-item">
                    <span className="tt-filter-label">Major</span>
                    <select
                      className="tt-filter-select"
                      value={studentMajor}
                      onChange={(e) => setStudentMajor(e.target.value as Programme)}
                    >
                      {studentProgrammesForLevel.map((programme) => (
                        <option key={programme.code} value={programme.code}>
                          {majorLabels[programme.code]}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="tt-filter-item">
                    <span className="tt-filter-label">Level</span>
                    <select
                      className="tt-filter-select"
                      value={studentLevel}
                      onChange={(e) => setStudentLevel(e.target.value as AcademicLevel)}
                    >
                      {(["100", "200", "300", "400"] as AcademicLevel[]).map((lvl) => (
                        <option key={lvl} value={lvl}>
                          Level {lvl}
                        </option>
                      ))}
                    </select>
                  </div>
                  {availableSemesterTracks.length > 0 && (
                    <StudentElectiveTrackSelect
                      value={selectedTrack}
                      tracks={availableSemesterTracks}
                      onChange={handleTrackSelection}
                    />
                  )}
                  {hasCurrentSemesterElectives &&
                    (isTrackDemo ? (
                      <span className="badge-confirmed">
                        {safeCurrentSemester} electives: {selectedSemesterElectives.join(" · ")}
                      </span>
                    ) : (
                      <div className="tt-filter-item">
                        <span className="tt-filter-label">Elective schedule</span>
                        <select
                          className="tt-filter-select"
                          value={activeTimetableElective}
                          onChange={(event) => setActiveTimetableElective(event.target.value)}
                        >
                          <option value="core">Core courses only</option>
                          {timetableElectiveOptions.map((course) => (
                            <option key={course.code} value={course.code}>
                              {course.code} · {course.title.replace(/\s*\(Elective\)/i, "")}
                            </option>
                          ))}
                        </select>
                      </div>
                    ))}
                  <span className="badge-confirmed">Course groups assigned automatically</span>
                  {activeTrackSchedule.unscheduledCourseCodes.some((code) =>
                    code.endsWith(`Semester ${selectedSemester}`),
                  ) && (
                    <span className="badge-pending" role="alert">
                      Could not schedule all sessions for{" "}
                      {activeTrackSchedule.unscheduledCourseCodes
                        .filter((code) => code.endsWith(`Semester ${selectedSemester}`))
                        .join(", ")}
                      .
                    </span>
                  )}
                  <TimetablePdfButton
                    targetRef={timetableRef}
                    filename="academic-city-student-timetable.pdf"
                    pdfData={{
                      title: `Academic City University · ${majorLabels[studentMajor] || studentMajor} · Level ${studentLevel}`,
                      subtitle:
                        hasCurrentSemesterElectives && isTrackDemo
                          ? `${safeCurrentSemester} · ${academicYear} · Core courses + ${selectedSemesterElectives.join(", ")}`
                          : hasCurrentSemesterElectives
                            ? `${safeCurrentSemester} · ${academicYear} Academic Year · Core courses + ${activeTimetableElective === "core" ? "no elective" : (selectedElectiveCourse?.code ?? activeTimetableElective)}`
                            : `${safeCurrentSemester} · ${academicYear} Academic Year · Core courses only`,
                      events: studentEvents,
                      timeSlots: getActiveTimeSlots(),
                      includeSaturday: studentEvents.some((event) => event.day === 5),
                    }}
                  />
                  <TimetablePngButton
                    targetRef={timetableRef}
                    filename="academic-city-student-timetable.png"
                  />
                  <button
                    type="button"
                    className="timetable-print-btn"
                    onClick={() =>
                      triggerGoogleCalendarSync(
                        `${studentMajor}-L${studentLevel}-timetable.ics`,
                        studentEvents,
                        {
                          calendarName: `ACity ${studentMajor} L${studentLevel} Timetable`,
                          semesterStartDate,
                          semesterEndDate,
                          teachingWeeks,
                        },
                        "No classes scheduled yet for this major and level.",
                      )
                    }
                    title="Export timetable for Google Calendar"
                  >
                    <Icon name="calendar-03" /> Google Calendar
                  </button>
                </div>
              }
            />

            <section ref={timetableRef} className="timetable-shell">
              <div className="timetable-toolbar">
                <div>
                  <strong>
                    Academic City University · {majorLabels[studentMajor] || studentMajor} · Level{" "}
                    {studentLevel}
                  </strong>
                  <span>
                    {hasCurrentSemesterElectives && isTrackDemo
                      ? `${safeCurrentSemester} · ${academicYear} Academic Year · Core courses + ${selectedSemesterElectives.join(", ")}`
                      : hasCurrentSemesterElectives
                        ? `${safeCurrentSemester} · ${academicYear} Academic Year · Core courses + ${activeTimetableElective === "core" ? "no elective" : (selectedElectiveCourse?.code ?? activeTimetableElective)}`
                        : `${safeCurrentSemester} · ${academicYear} Academic Year · Core courses only`}
                  </span>
                </div>
              </div>

              <WeeklyTimetableGrid
                events={studentEvents}
                saturday={studentEvents.some((event) => event.day === 5)}
              />
            </section>
          </>
        )}

        {/* =========================================================================
            STUDENT TAB 3: COURSES
            ========================================================================= */}
        {(activeTab === "Courses" || activeTab === "Academics") && (
          <>
            <PageHeading
              eyebrow="STUDENT PORTAL · COURSES"
              title="My Courses."
              copy={
                hasCurrentSemesterElectives
                  ? `Your core courses and electives for ${safeCurrentSemester}.`
                  : `Your core courses for ${safeCurrentSemester}.`
              }
              action={
                <span className="badge-confirmed">
                  <Icon name="checkmark-circle-02" /> REGISTRATION OPEN
                </span>
              }
            />

            {hasCurrentSemesterElectives && (
              <section className="operations" style={{ marginTop: "16px" }}>
                <div className="section-title">
                  <div>
                    <span>COMPUTER SCIENCE · LEVEL 400</span>
                    <h3>Course Plan</h3>
                  </div>
                  {availableSemesterTracks.length > 0 && (
                    <StudentElectiveTrackSelect
                      value={selectedTrack}
                      tracks={availableSemesterTracks}
                      onChange={handleTrackSelection}
                    />
                  )}
                </div>
                <p style={{ marginTop: "10px", fontSize: "12px", color: "#666" }}>
                  Your elective track and courses for {safeCurrentSemester}.
                </p>
              </section>
            )}

            <div className="section-title spaced">
              <h3>Core Courses</h3>
              <span className="muted-label">{safeCurrentSemester}</span>
            </div>
            {studentCoreCourses.length > 0 ? (
              <div className="card-grid" style={{ marginTop: "16px" }}>
                {studentCoreCourses.map((course) => (
                  <article className="course-card" key={course.code}>
                    <span>{course.code}</span>
                    <h3 style={{ marginTop: "8px" }}>{course.title}</h3>
                    <p>{course.faculty || "Lecturer to be assigned"}</p>
                    <p>{course.lectureHours + course.labHours} teaching periods per week</p>
                  </article>
                ))}
              </div>
            ) : (
              <p style={{ marginTop: "16px", color: "#666", fontSize: "13px" }}>
                No core courses are scheduled for {safeCurrentSemester}.
              </p>
            )}

            {hasCurrentSemesterElectives && (
              <>
                <div className="feature-banner">
                  <div>
                    <span>{isTrackDemo ? "YOUR SELECTED TRACK" : "YOUR CONFIRMED ELECTIVE"}</span>
                    <h2>
                      {isTrackDemo
                        ? activeTrack.name
                        : selectedElectiveCourse?.title.replace(/\s*\(Elective\)/i, "")}
                    </h2>
                    {isTrackDemo ? (
                      <p>
                        Semester 1: {activeTrack.semester1.join(", ")} · Semester 2:{" "}
                        {activeTrack.semester2.join(", ")}
                      </p>
                    ) : (
                      selectedElectiveCourse && (
                        <p>
                          {selectedElectiveCourse.code} · {selectedElectiveCourse.credits} Credits ·{" "}
                          {selectedElectiveCourse.faculty}
                        </p>
                      )
                    )}
                  </div>
                  <strong>
                    {isTrackDemo
                      ? `${selectedSemesterElectives.length} ${safeCurrentSemester.toUpperCase()} ELECTIVES`
                      : "ENROLLED"}
                  </strong>
                </div>

                <div className="section-title spaced">
                  <h3>{safeCurrentSemester} Electives</h3>
                  <span className="muted-label">Current semester enrollment</span>
                </div>
                <div className="card-grid" style={{ marginTop: "16px" }}>
                  {currentStudentElectives.map((course) => {
                    const isEligible = true;
                    const isSelected = enrolledElectiveCodes.includes(course.code);

                    return (
                      <article
                        className={`course-card ${isSelected ? "selected" : ""}`}
                        key={course.code}
                      >
                        <div
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            alignItems: "center",
                          }}
                        >
                          <span>
                            {course.code} · {course.credits} CREDITS
                            {"semester" in course ? ` · SEMESTER ${course.semester}` : ""}
                          </span>
                          {isEligible ? (
                            <span className="badge-confirmed" style={{ fontSize: "10px" }}>
                              Eligible
                            </span>
                          ) : (
                            <span
                              className="badge-locked"
                              style={{ fontSize: "10px", color: "#000" }}
                            >
                              Prereq Missing
                            </span>
                          )}
                        </div>

                        <h3 style={{ marginTop: "8px" }}>{course.title}</h3>
                        <p>{course.faculty}</p>

                        <div style={{ margin: "8px 0", fontSize: "11px", color: "#666" }}>
                          Prerequisites: {course.prereqs.join(", ")}
                        </div>

                        <div>
                          <small>{course.seats} seats remaining</small>
                          {isTrackDemo ? (
                            <button type="button" disabled>
                              Enrolled · Semester{" "}
                              {"semester" in course ? String(course.semester) : 2}
                            </button>
                          ) : isEligible ? (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedElectives([course.code]);
                                setActiveTimetableElective(course.code);
                                showAppNotification(
                                  `Enrolled into ${course.code} - ${course.title}. Timetable updated!`,
                                  "success",
                                );
                              }}
                            >
                              {isSelected ? "Selected" : "Select Elective"}
                            </button>
                          ) : (
                            <button disabled style={{ opacity: 0.5, cursor: "not-allowed" }}>
                              Locked (CS 310)
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </>
            )}
          </>
        )}

        {/* =========================================================================
            STUDENT TAB 4: LIVE ROOM AVAILABILITY
            ========================================================================= */}
        {activeTab === "Rooms" && (
          <StudentRoomAvailability
            rooms={rooms}
            events={safeEvents}
            activeSemester={selectedSemester}
          />
        )}

        {/* =========================================================================
            STUDENT TAB 5: EXPORT & CALENDAR
            ========================================================================= */}
        {activeTab === "Export" && (
          <>
            <div className="timetable-pdf-source" aria-hidden="true">
              <section ref={timetableRef} className="timetable-shell">
                <div className="timetable-toolbar">
                  <div>
                    <strong>
                      Academic City University · {majorLabels[studentMajor] || studentMajor} · Level{" "}
                      {studentLevel}
                    </strong>
                    <span>
                      {hasCurrentSemesterElectives && isTrackDemo
                        ? `${safeCurrentSemester} · ${academicYear} Academic Year · Core courses + ${selectedSemesterElectives.join(", ")}`
                        : hasCurrentSemesterElectives
                          ? `${safeCurrentSemester} · ${academicYear} Academic Year · Core courses + ${activeTimetableElective === "core" ? "no elective" : (selectedElectiveCourse?.code ?? activeTimetableElective)}`
                          : `${safeCurrentSemester} · ${academicYear} Academic Year · Core courses only`}
                    </span>
                  </div>
                </div>
                <WeeklyTimetableGrid
                  events={studentEvents}
                  saturday={studentEvents.some((event) => event.day === 5)}
                />
              </section>
            </div>
            <PageHeading
              eyebrow="STUDENT PORTAL · EXPORT"
              title="Export Your Schedule."
              copy="Download print-ready timetable sheets, iCalendar feeds, or examination hall slips."
            />
            <div className="export-grid">
              <article>
                <Icon name="pdf-02" />
                <h3>PDF Timetable</h3>
                <p>Official print-ready landscape weekly timetable sheet.</p>
                <TimetablePdfButton
                  targetRef={timetableRef}
                  filename="academic-city-student-timetable.pdf"
                  label="Print / Download PDF"
                  iconName="download-04"
                  className="export-pdf-button"
                  pdfData={{
                    title: `Academic City University · ${majorLabels[studentMajor] || studentMajor} · Level ${studentLevel}`,
                    subtitle:
                      hasCurrentSemesterElectives && isTrackDemo
                        ? `${safeCurrentSemester} · ${academicYear} Academic Year · Core courses + ${selectedSemesterElectives.join(", ")}`
                        : hasCurrentSemesterElectives
                          ? `${safeCurrentSemester} · ${academicYear} Academic Year · Core courses + ${activeTimetableElective === "core" ? "no elective" : (selectedElectiveCourse?.code ?? activeTimetableElective)}`
                          : `${safeCurrentSemester} · ${academicYear} Academic Year · Core courses only`,
                    events: studentEvents,
                    timeSlots: getActiveTimeSlots(),
                    includeSaturday: studentEvents.some((event) => event.day === 5),
                  }}
                />
              </article>
              <article>
                <Icon name="calendar-03" />
                <h3>Apple &amp; Google Calendar</h3>
                <div style={{ display: "flex", gap: "6px", marginBottom: "8px" }}>
                  {(["google", "apple"] as const).map((app) => (
                    <button
                      key={app}
                      type="button"
                      onClick={() => setStudentCalendarApp(app)}
                      style={{
                        flex: 1,
                        padding: "6px 10px",
                        borderRadius: "6px",
                        border: studentCalendarApp === app ? "1px solid #000" : "1px solid #d4d4d8",
                        background: studentCalendarApp === app ? "#000" : "#fff",
                        color: studentCalendarApp === app ? "#fff" : "#111",
                        fontSize: "12px",
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      {app === "google" ? "Google Calendar" : "Apple Calendar"}
                    </button>
                  ))}
                </div>
                {(() => {
                  const syncRange = resolveSemesterDateRange({
                    calendarName: `ACity ${studentMajor} L${studentLevel} Timetable`,
                    semesterStartDate,
                    semesterEndDate,
                    teachingWeeks,
                  });
                  return (
                    <>
                      <p>
                        {studentCalendarApp === "google"
                          ? `Exports ${syncRange.weeks} weeks (${syncRange.startStr} to ${syncRange.endStr}) and opens Google Calendar Import.`
                          : `Downloads a ${syncRange.weeks}-week .ics file (${syncRange.startStr} to ${syncRange.endStr}) for Apple Calendar.`}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          const filename = `${studentMajor}-L${studentLevel}-timetable.ics`;
                          const opts = {
                            calendarName: `ACity ${studentMajor} L${studentLevel} Timetable`,
                            semesterStartDate,
                            semesterEndDate,
                            teachingWeeks,
                          };
                          if (studentCalendarApp === "google") {
                            triggerGoogleCalendarSync(
                              filename,
                              studentEvents,
                              opts,
                              "No classes scheduled yet for this major and level.",
                            );
                            return;
                          }
                          const ok = downloadTimetableICS(filename, studentEvents, opts);
                          showAppNotification(
                            !ok
                              ? "No classes scheduled yet for this major and level."
                              : `Downloaded ${filename} for Apple Calendar (${syncRange.weeks} weeks: ${syncRange.startStr} to ${syncRange.endStr}).`,
                            ok ? "success" : "info",
                          );
                        }}
                      >
                        {studentCalendarApp === "google"
                          ? "Sync with Google Calendar"
                          : "Download for Apple Calendar (.ics)"}{" "}
                        <Icon
                          name={studentCalendarApp === "google" ? "arrow-right-01" : "download-04"}
                        />
                      </button>
                    </>
                  );
                })()}
              </article>
            </div>
          </>
        )}
      </div>

      <LiquidGlassBottomBar
        items={studentNav.map(([label, icon]) => ({ id: label, label, icon }))}
        selectedIndex={studentNav.findIndex(([l]) => l === activeTab)}
        onSelect={(idx) => navigate(studentNav[idx][0])}
      />
    </main>
  );
}

// ============================================================================
// MAIN APP COMPONENT (ROUTER & ROOT STATE)
// ============================================================================

function usePersistentState<T>(
  key: string,
  initialValue: T,
  validateStorageUpdate?: (candidate: T) => boolean,
  normalizeStorageValue?: (candidate: T) => T,
  serializeStorageValue?: (value: T) => unknown,
): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [state, setState] = useState<T>(() => {
    try {
      const item = localStorage.getItem(key);
      if (item !== null && item !== "undefined" && item !== "null") {
        let parsed = JSON.parse(item);
        // Automatically unwrap metadata envelope if present
        if (parsed && typeof parsed === "object" && "data" in parsed) {
          parsed = (parsed as { data: unknown }).data;
        }

        if (typeof initialValue === "string") {
          return (typeof parsed === "string" ? parsed : initialValue) as T;
        }
        if (typeof initialValue === "boolean") {
          return (typeof parsed === "boolean" ? parsed : initialValue) as T;
        }
        if (typeof initialValue === "number") {
          return (typeof parsed === "number" ? parsed : initialValue) as T;
        }
        if (Array.isArray(initialValue)) {
          if (Array.isArray(parsed)) {
            const candidate = parsed as T;
            return normalizeStorageValue ? normalizeStorageValue(candidate) : candidate;
          }
          return initialValue;
        }
        if (typeof initialValue === "object" && initialValue !== null) {
          if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
            return parsed as T;
          }
          return initialValue;
        }
        return (parsed ?? initialValue) as T;
      }
    } catch (e) {
      console.warn(`Error reading localStorage key "${key}":`, e);
    }
    return initialValue;
  });

  useEffect(() => {
    try {
      localStorage.setItem(
        key,
        JSON.stringify(serializeStorageValue ? serializeStorageValue(state) : state),
      );
    } catch (e) {
      console.warn(`Error writing to localStorage key "${key}":`, e);
    }
  }, [key, state]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.storageArea !== localStorage || event.key !== key) return;
      if (event.newValue === null || event.newValue === "undefined" || event.newValue === "null") {
        setState(initialValue);
        return;
      }
      try {
        let parsed = JSON.parse(event.newValue);
        if (parsed && typeof parsed === "object" && "data" in parsed) {
          parsed = (parsed as { data: unknown }).data;
        }
        const parsedCandidate = parsed as T;
        const candidate = normalizeStorageValue
          ? normalizeStorageValue(parsedCandidate)
          : parsedCandidate;
        if (validateStorageUpdate && !validateStorageUpdate(candidate)) {
          console.error(`Ignored invalid update for localStorage key "${key}".`);
          return;
        }
        setState(candidate);
      } catch (e) {
        console.warn(`Error synchronizing localStorage key "${key}":`, e);
      }
    };

    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [key, initialValue, validateStorageUpdate, normalizeStorageValue]);

  return [state, setState];
}

function useSessionState<T>(
  key: string,
  initialValue: T,
  isValid: (candidate: unknown) => candidate is T,
): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [state, setState] = useState<T>(() => {
    try {
      const item = sessionStorage.getItem(key);
      if (item !== null) {
        const parsed: unknown = JSON.parse(item);
        if (isValid(parsed)) return parsed;
        console.warn(`Ignored invalid sessionStorage value for key "${key}".`);
      }
    } catch (error) {
      console.warn(`Error reading sessionStorage key "${key}":`, error);
    }
    return initialValue;
  });

  useEffect(() => {
    try {
      sessionStorage.setItem(key, JSON.stringify(state));
    } catch (error) {
      console.warn(`Error writing sessionStorage key "${key}":`, error);
    }
  }, [key, state]);

  return [state, setState];
}

const sourcedDemoFaculty = demoTimetableData.faculty as unknown as FacultyMember[];
const sourcedDemoCourses = demoTimetableData.courses as unknown as CourseData[];
const demoEventsWithAudiences = demoTimetableData.events.map((event) => {
  const course = findCourseForTimetableEvent(sourcedDemoCourses, event);
  const majors = getTimetableEventMajorCodes(event, course);
  return {
    ...event,
    ...(majors.length > 0 ? { majors } : {}),
  };
}) as unknown as TimetableEvent[];
const sourcedDemoSchedule = repairDemoSchedule(
  demoEventsWithAudiences,
  sourcedDemoCourses,
  initialElectiveTracks,
  initialRooms,
  getActiveTimeSlots().length,
);
if (sourcedDemoSchedule.unscheduledCourseCodes.length > 0) {
  console.error(
    "Demo timetable repair could not place these courses:",
    sourcedDemoSchedule.unscheduledCourseCodes,
  );
}
const sourcedDemoEvents = sourcedDemoSchedule.events;

function correctBA400CoreDurations(
  events: TimetableEvent[],
  courses: CourseData[],
): { events: TimetableEvent[]; targetEventIds: Set<string> } {
  const businessMajorCodes = new Set<string>(
    ACADEMIC_PROGRAMMES.filter((programme) => programme.catalogueId.startsWith("bba-")).map(
      (programme) => programme.code,
    ),
  );
  const targetEventIds = new Set<string>();
  const correctedEvents = events.map((event) => {
    if (!timetableEventIncludesLevel(event, "400") || event.semester !== 1) return event;
    const course = findCourseForTimetableEvent(courses, event);
    if (!course?.isCore || course.weeklySessionHours?.length !== 1) return event;

    const courseMajors = [
      ...new Set(
        getCourseLevels(course).flatMap((level) =>
          getCourseMajorCodes(course.programmes, course.universal, level),
        ),
      ),
    ];
    if (
      !courseMajors.includes("ALL") &&
      !courseMajors.some((major) => businessMajorCodes.has(major))
    ) {
      return event;
    }

    targetEventIds.add(event.id);
    const requiredSpan = course.weeklySessionHours[0];
    return event.span === requiredSpan ? event : { ...event, span: requiredSpan };
  });

  return { events: correctedEvents, targetEventIds };
}

function addCourseAudiencesToEvents(
  events: TimetableEvent[],
  courses: CourseData[],
): TimetableEvent[] {
  return events.map((event) => {
    const course = findCourseForTimetableEvent(courses, event);
    return {
      ...event,
      majors: getTimetableEventMajorCodes(event, course),
      isCore: course
        ? course.isCore !== false && !course.electiveTrack && !/\(Elective\)/i.test(course.title)
        : event.isCore,
    };
  });
}

// Seed the attached spreadsheet demo once, while preserving later admin or lecturer edits.
function ensureDemoDataStorage() {
  if (typeof window === "undefined") return;
  try {
    if (!localStorage.getItem("ac_demo_spreadsheets_seed_v2")) {
      localStorage.setItem("ac_faculty", JSON.stringify(sourcedDemoFaculty));
      localStorage.setItem("ac_courses", JSON.stringify(sourcedDemoCourses));
      localStorage.setItem("ac_master_events", JSON.stringify(sourcedDemoEvents));
      localStorage.setItem("ac_demo_spreadsheets_seed_v2", "1");
    }
    localStorage.removeItem("ac_preserve_source_sheet_seed");
    if (!localStorage.getItem("ac_demo_event_audience_migration_v2")) {
      const storedEvents = localStorage.getItem("ac_master_events");
      const storedCourses = localStorage.getItem("ac_courses");
      if (storedEvents && storedCourses) {
        const savedEvents = JSON.parse(storedEvents) as TimetableEvent[];
        const savedCourses = JSON.parse(storedCourses) as CourseData[];
        const eventsWithAudiences = addCourseAudiencesToEvents(savedEvents, savedCourses);
        localStorage.setItem("ac_master_events", JSON.stringify(eventsWithAudiences));
      }
      localStorage.setItem("ac_demo_event_audience_migration_v2", "1");
    }
    if (!localStorage.getItem("ac_demo_timetable_conflict_guard_v6")) {
      const storedEvents = localStorage.getItem("ac_master_events");
      const storedCourses = localStorage.getItem("ac_courses");
      if (storedEvents) {
        const savedEvents = JSON.parse(storedEvents) as TimetableEvent[];
        const savedCourses = storedCourses
          ? (JSON.parse(storedCourses) as CourseData[])
          : sourcedDemoCourses;
        const savedTracks = JSON.parse(
          localStorage.getItem("ac_elective_tracks") || "[]",
        ) as ElectiveTrack[];
        const savedRooms = JSON.parse(localStorage.getItem("ac_rooms") || "[]") as RoomFacility[];
        const repairedSchedule = repairDemoSchedule(
          savedEvents,
          savedCourses,
          savedTracks.length > 0 ? savedTracks : initialElectiveTracks,
          savedRooms.length > 0 ? savedRooms : initialRooms,
          getActiveTimeSlots().length,
        );
        if (repairedSchedule.unscheduledCourseCodes.length > 0) {
          localStorage.setItem("ac_timetable_repair_backup_v1", storedEvents);
          localStorage.setItem(
            "ac_timetable_repair_warning_v1",
            JSON.stringify(repairedSchedule.unscheduledCourseCodes),
          );
          console.error(
            "Some timetable sessions could not be placed without conflicts:",
            repairedSchedule.unscheduledCourseCodes,
          );
        } else {
          localStorage.setItem("ac_master_events", JSON.stringify(repairedSchedule.events));
        }
      }
      localStorage.setItem("ac_demo_timetable_conflict_guard_v6", "1");
    }
    if (!localStorage.getItem("ac_ba400_duration_repair_v1")) {
      const storedEvents = localStorage.getItem("ac_master_events");
      const storedCourses = localStorage.getItem("ac_courses");
      if (storedEvents && storedCourses) {
        const savedEvents = JSON.parse(storedEvents) as TimetableEvent[];
        const savedCourses = JSON.parse(storedCourses) as CourseData[];
        const { events: eventsWithCorrectDurations, targetEventIds } = correctBA400CoreDurations(
          savedEvents,
          savedCourses,
        );

        if (targetEventIds.size > 0) {
          const savedTracks = JSON.parse(
            localStorage.getItem("ac_elective_tracks") || "[]",
          ) as ElectiveTrack[];
          const savedRooms = JSON.parse(localStorage.getItem("ac_rooms") || "[]") as RoomFacility[];
          const repairedSchedule = repairDemoSchedule(
            eventsWithCorrectDurations,
            savedCourses,
            savedTracks.length > 0 ? savedTracks : initialElectiveTracks,
            savedRooms.length > 0 ? savedRooms : initialRooms,
            getActiveTimeSlots().length,
          );
          const complete =
            repairedSchedule.events.length === savedEvents.length &&
            repairedSchedule.unscheduledCourseCodes.length === 0 &&
            [...targetEventIds].every((id) =>
              repairedSchedule.events.some(
                (event) =>
                  event.id === id &&
                  event.span === eventsWithCorrectDurations.find((item) => item.id === id)?.span,
              ),
            ) &&
            getTimetableScheduleConflicts(
              repairedSchedule.events,
              savedTracks.length > 0 ? savedTracks : initialElectiveTracks,
            ).length === 0;

          if (complete) {
            localStorage.setItem("ac_ba400_duration_repair_backup_v1", storedEvents);
            localStorage.setItem("ac_master_events", JSON.stringify(repairedSchedule.events));
          } else {
            localStorage.setItem(
              "ac_ba400_duration_repair_warning_v1",
              JSON.stringify(repairedSchedule.unscheduledCourseCodes),
            );
            console.error(
              "BA Level 400 core course durations could not be repaired without conflicts. The existing timetable was preserved.",
              repairedSchedule.unscheduledCourseCodes,
            );
          }
        }
      }
      localStorage.setItem("ac_ba400_duration_repair_v1", "1");
    }
    if (!localStorage.getItem("ac_course_audience_repair_v1")) {
      const storedEvents = localStorage.getItem("ac_master_events");
      const storedCourses = localStorage.getItem("ac_courses");
      if (storedEvents && storedCourses) {
        const savedEvents = JSON.parse(storedEvents) as TimetableEvent[];
        const savedCourses = JSON.parse(storedCourses) as CourseData[];
        const eventsWithAudiences = addCourseAudiencesToEvents(savedEvents, savedCourses);
        const savedTracks = JSON.parse(
          localStorage.getItem("ac_elective_tracks") || "[]",
        ) as ElectiveTrack[];
        const effectiveTracks = savedTracks.length > 0 ? savedTracks : initialElectiveTracks;
        const conflicts = getTimetableScheduleConflicts(eventsWithAudiences, effectiveTracks);

        if (conflicts.length === 0) {
          localStorage.setItem("ac_master_events", JSON.stringify(eventsWithAudiences));
        } else {
          const savedRooms = JSON.parse(localStorage.getItem("ac_rooms") || "[]") as RoomFacility[];
          const repairedSchedule = repairDemoSchedule(
            eventsWithAudiences,
            savedCourses,
            effectiveTracks,
            savedRooms.length > 0 ? savedRooms : initialRooms,
            getActiveTimeSlots().length,
          );
          const complete =
            repairedSchedule.events.length === savedEvents.length &&
            repairedSchedule.unscheduledCourseCodes.length === 0 &&
            getTimetableScheduleConflicts(repairedSchedule.events, effectiveTracks).length === 0;

          if (complete) {
            localStorage.setItem("ac_course_audience_repair_backup_v1", storedEvents);
            localStorage.setItem("ac_master_events", JSON.stringify(repairedSchedule.events));
          } else {
            localStorage.setItem(
              "ac_course_audience_repair_warning_v1",
              JSON.stringify(repairedSchedule.unscheduledCourseCodes),
            );
            console.error(
              "Course audiences revealed timetable conflicts that could not be repaired. The existing timetable was preserved.",
              repairedSchedule.unscheduledCourseCodes,
            );
          }
        }
      }
      localStorage.setItem("ac_course_audience_repair_v1", "1");
    }
  } catch (e) {
    console.error("Demo timetable initialization failed:", e);
  }
}

export default function App() {
  ensureDemoDataStorage();
  const [route, setRoute] = useState<PortalRoute>(() => getPortalRoute(window.location.pathname));
  const [portal, setPortal] = useState<Role | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [loginError, setLoginError] = useState("");
  const [teacherEmail, setTeacherEmail] = useState("");
  const [workspaceLoadVersion, setWorkspaceLoadVersion] = useState(0);
  const [cloudRetryVersion, setCloudRetryVersion] = useState(0);
  const navigateToRoute = useCallback((nextRoute: PortalRoute) => {
    const path = getPortalRoutePath(nextRoute);
    if (window.location.pathname !== path) {
      window.history.pushState(null, "", path);
    }
    setRoute(nextRoute);
  }, []);

  const [currentSemester, setCurrentSemester] = usePersistentState<"Semester 1" | "Semester 2">(
    "ac_current_semester",
    "Semester 1",
  );
  const [academicProgrammes, setAcademicProgrammes] = usePersistentState<AcademicProgrammeRecord[]>(
    "ac_academic_programmes_v1",
    DEFAULT_ACADEMIC_PROGRAMME_RECORDS,
  );
  const [studentPopulationRecords, setStudentPopulationRecords] = usePersistentState<
    StudentPopulationRecord[]
  >("ac_student_population_records_v1", []);
  const [saturdayEnabled, setSaturdayEnabled] = usePersistentState<boolean>(
    "ac_saturday_enabled",
    false,
  );
  const [faculty, setFaculty] = usePersistentState<FacultyMember[]>(
    "ac_faculty",
    sourcedDemoFaculty,
    undefined,
    (value) => ensureUniqueFacultyIds(removeFacultyEmails(value)),
    removeFacultyEmails,
  );
  const [rooms, setRooms] = usePersistentState<RoomFacility[]>("ac_rooms", initialRooms);
  const [courses, setCourses] = usePersistentState<CourseData[]>("ac_courses", sourcedDemoCourses);
  const [trackElectiveCourses, setTrackElectiveCourses] = usePersistentState<CourseData[]>(
    "ac_track_elective_courses",
    [],
  );
  const [electiveTracks, setElectiveTracks] = usePersistentState<ElectiveTrack[]>(
    "ac_elective_tracks",
    [],
  );
  const electiveTracksRef = useRef(electiveTracks);
  electiveTracksRef.current = electiveTracks;
  const validateStoredEvents = useCallback(
    (candidate: TimetableEvent[]) => {
      const eventsWithAudiences = addCourseAudiencesToEvents(candidate, courses);
      return (
        findTimetableScheduleConflict(
          eventsWithAudiences,
          electiveTracks.length > 0 ? electiveTracks : initialElectiveTracks,
        ) === null
      );
    },
    [courses, electiveTracks],
  );
  const [events, setStoredEvents] = usePersistentState<TimetableEvent[]>(
    "ac_master_events",
    sourcedDemoEvents,
    validateStoredEvents,
  );
  const eventStateRef = useRef(events);
  eventStateRef.current = events;
  const getEventApprovalSignature = (event: TimetableEvent) =>
    JSON.stringify([
      event.id,
      event.code,
      event.person,
      event.room,
      event.day,
      event.start,
      event.span,
      event.onlineMeeting ?? false,
      event.type,
      event.group ?? "All",
      event.major,
      event.majors ?? [],
      event.level,
      event.levels ?? [],
      event.cohort ?? "Both",
    ]);
  const setEvents: TimetableEventsSetter = useCallback(
    (action) => {
      const currentEvents = eventStateRef.current;
      const nextEvents = typeof action === "function" ? action(currentEvents) : action;
      const eventsWithAudiences = addCourseAudiencesToEvents(nextEvents, courses);
      const conflict = findTimetableScheduleConflict(
        eventsWithAudiences,
        electiveTracks.length > 0 ? electiveTracks : initialElectiveTracks,
      );

      if (conflict) {
        const firstCode = conflict.first.code || "Class";
        const secondCode = conflict.second.code || "another class";
        const reason =
          conflict.type === "room"
            ? `both use ${conflict.first.room || "the same room"}`
            : conflict.type === "lecturer"
              ? `both assign ${conflict.first.person || "the same lecturer"}`
              : "share students";
        showAppNotification(
          `Timetable change blocked: ${firstCode} and ${secondCode} overlap and ${reason}.`,
          "error",
        );
        return false;
      }

      eventStateRef.current = eventsWithAudiences;
      setStoredEvents(eventsWithAudiences);
      const changedEventIds = new Set(
        eventsWithAudiences
          .filter((nextEvent) => {
            const previousEvent = currentEvents.find((event) => event.id === nextEvent.id);
            return (
              !previousEvent ||
              getEventApprovalSignature(previousEvent) !== getEventApprovalSignature(nextEvent)
            );
          })
          .map((event) => event.id),
      );
      const removedEventIds = new Set(
        currentEvents
          .filter((event) => !eventsWithAudiences.some((nextEvent) => nextEvent.id === event.id))
          .map((event) => event.id),
      );
      if (changedEventIds.size > 0 || removedEventIds.size > 0) {
        const affectedEvents = [...currentEvents, ...eventsWithAudiences].filter(
          (event) => changedEventIds.has(event.id) || removedEventIds.has(event.id),
        );
        const affectedLecturers = new Set(
          affectedEvents.flatMap((event) =>
            event.person
              .split(/[;,]/)
              .map((name) => name.trim())
              .filter((name) => name && name.toLowerCase() !== "unassigned")
              .map((name) => name.toLowerCase()),
          ),
        );
        if (affectedLecturers.size > 0) {
          const now = new Date().toISOString();
          setFaculty((previous) =>
            previous.map((member) =>
              affectedLecturers.has(member.name.trim().toLowerCase())
                ? invalidateTimetableApproval(
                    member,
                    "System",
                    now,
                    "A timetable session changed after confirmation.",
                  )
                : member,
            ),
          );
        }
      }
      return true;
    },
    [courses, electiveTracks, setStoredEvents],
  );
  const [exams, setExams] = usePersistentState<ExamEntry[]>("ac_exams", []);
  const [upcomingEvents, setUpcomingEvents] = usePersistentState<UpcomingEventItem[]>(
    "ac_upcoming_events",
    [],
  );
  const [academicYear, setAcademicYear] = usePersistentState<string>("ac_academic_year", "2025/26");
  const [teachingWeeks, setTeachingWeeks] = usePersistentState<number>(
    "ac_teaching_weeks",
    DEFAULT_TEACHING_WEEKS,
  );
  const [semesterStartDate, setSemesterStartDate] = usePersistentState<string>(
    "ac_semester_start_date",
    "2026-01-19",
  );
  const [semesterEndDate, setSemesterEndDate] = usePersistentState<string>(
    "ac_semester_end_date",
    "2026-04-12",
  );
  const [uploadedSpreadsheets, setUploadedSpreadsheets] =
    usePersistentState<UploadedSpreadsheetsState>("ac_uploaded_spreadsheets_v1", {});
  const [additionalAdminEmails, setAdditionalAdminEmails] = useState<string[]>([]);
  const [spreadsheetHistory, setSpreadsheetHistory] = usePersistentState<SpreadsheetHistoryEntry[]>(
    "ac_spreadsheet_history_v1",
    [],
  );
  const [timingTemplate, setTimingTemplate] = usePersistentState<TimingTemplateConfig>(
    "ac_timing_template_v1",
    DEFAULT_TIMING_TEMPLATE,
  );
  const timingTemplateRef = useRef(timingTemplate);
  timingTemplateRef.current = timingTemplate;
  setActiveTimingTemplate(timingTemplate);
  const [cloudStatus, setCloudStatus] = useState<"checking" | "connected" | "local" | "error">(
    "local",
  );
  const [autoSaveStatus, setAutoSaveStatus] = useState<AutoSaveStatus>("idle");
  const cloudHydratedRef = useRef(false);
  const lastCloudDataRef = useRef<Record<string, string>>({});

  const handleRetryCloudSync = useCallback(() => {
    lastCloudDataRef.current = {};
    setCloudRetryVersion((version) => version + 1);
  }, []);

  const handleReloadCloudWorkspace = useCallback(() => {
    clearCloudSyncSession();
    cloudHydratedRef.current = false;
    lastCloudDataRef.current = {};
    setCloudStatus("checking");
    setWorkspaceLoadVersion((version) => version + 1);
  }, []);

  useEffect(() => {
    const syncRoute = () => setRoute(getPortalRoute(window.location.pathname));
    window.addEventListener("popstate", syncRoute);
    return () => window.removeEventListener("popstate", syncRoute);
  }, []);

  useEffect(() => {
    if (!accessToken || !portal || portal === "Student") return;
    if (getPortalRouteForRole(portal) === route) return;
    clearCloudSyncSession();
    cloudHydratedRef.current = false;
    lastCloudDataRef.current = {};
    setAccessToken(null);
    setPortal(null);
    setTeacherEmail("");
    setCloudStatus("local");
  }, [accessToken, portal, route]);

  useEffect(() => {
    const unsubscribeStatus = subscribeAutoSaveStatus(setAutoSaveStatus);
    const unsubscribeAuth = subscribeAuthExpired(() => {
      clearCloudSyncSession();
      cloudHydratedRef.current = false;
      setPortal(null);
      setAccessToken(null);
      setTeacherEmail("");
      setCloudStatus("local");
      setLoginError("Your Google session expired. Sign in again to continue.");
    });
    try {
      localStorage.removeItem("ac_active_session_role");
      localStorage.removeItem("ac_active_student_email");
      localStorage.removeItem("ac_active_teacher_email");
    } catch (error) {
      console.warn("Could not clear the previous local sign-in state:", error);
    }
    return () => {
      unsubscribeStatus();
      unsubscribeAuth();
    };
  }, []);

  useEffect(() => {
    const warning = localStorage.getItem("ac_timetable_repair_warning_v1");
    if (!warning) return;
    try {
      const unscheduledCodes = JSON.parse(warning) as string[];
      showAppNotification(
        `Some sessions could not be safely rescheduled: ${unscheduledCodes.join(", ")}. The existing timetable was preserved and backed up locally.`,
        "error",
      );
    } finally {
      localStorage.removeItem("ac_timetable_repair_warning_v1");
    }
  }, []);

  useEffect(() => {
    const warning = localStorage.getItem("ac_ba400_duration_repair_warning_v1");
    if (!warning) return;
    try {
      const unscheduledCodes = JSON.parse(warning) as string[];
      showAppNotification(
        `BA Level 400 core course durations could not be corrected safely${unscheduledCodes.length > 0 ? `: ${unscheduledCodes.join(", ")}` : "."} The existing timetable was preserved.`,
        "error",
      );
    } finally {
      localStorage.removeItem("ac_ba400_duration_repair_warning_v1");
    }
  }, []);

  useEffect(() => {
    const warning = localStorage.getItem("ac_course_audience_repair_warning_v1");
    if (!warning) return;
    try {
      const unscheduledCodes = JSON.parse(warning) as string[];
      showAppNotification(
        `Correct course-to-programme mapping revealed conflicts that could not be repaired${unscheduledCodes.length > 0 ? `: ${unscheduledCodes.join(", ")}` : "."} The existing timetable was preserved.`,
        "error",
      );
    } finally {
      localStorage.removeItem("ac_course_audience_repair_warning_v1");
    }
  }, []);

  // Load the public timetable for students and protected workspace data for staff.
  useEffect(() => {
    const publicStudentRoute = route === "student" && !accessToken;
    if (
      accessToken &&
      (!portal || portal === "Student" || getPortalRouteForRole(portal) !== route)
    ) {
      cloudHydratedRef.current = false;
      return;
    }
    if (!accessToken && !publicStudentRoute) {
      cloudHydratedRef.current = false;
      setCloudStatus("local");
      return;
    }

    let active = true;
    const controller = new AbortController();
    cloudHydratedRef.current = false;
    lastCloudDataRef.current = {};
    setCloudStatus("checking");
    fetchWorkspaceFromCloud(
      accessToken,
      controller.signal,
      portal === "Admin" || portal === "Teacher" ? portal : undefined,
    )
      .then((payload) => {
        if (!active) return;
        let repairedCloudEvents: TimetableEvent[] | undefined;
        if (Array.isArray(payload.events) && payload.events.length > 0) {
          const cloudCourses = Array.isArray(payload.courses) ? payload.courses : [];
          const cloudRooms = Array.isArray(payload.rooms) ? payload.rooms : [];
          const cloudTracks = Array.isArray(payload.settings?.electiveTracks)
            ? payload.settings.electiveTracks
            : electiveTracksRef.current.length > 0
              ? electiveTracksRef.current
              : initialElectiveTracks;
          const cloudTimingTemplate = payload.settings?.timingTemplate
            ? sanitizeTimingConfig(payload.settings.timingTemplate)
            : timingTemplateRef.current;
          const cloudEventsWithAudiences = addCourseAudiencesToEvents(payload.events, cloudCourses);
          const {
            events: cloudEventsWithCorrectDurations,
            targetEventIds: cloudDurationTargetIds,
          } = correctBA400CoreDurations(cloudEventsWithAudiences, cloudCourses);
          const repairedSchedule = repairDemoSchedule(
            cloudEventsWithCorrectDurations,
            cloudCourses,
            cloudTracks,
            cloudRooms,
            computeTimingGrid(cloudTimingTemplate).slots.length,
            payload.settings?.saturdayEnabled === true ? 6 : 5,
          );
          const cloudScheduleComplete =
            repairedSchedule.events.length === payload.events.length &&
            repairedSchedule.unscheduledCourseCodes.length === 0 &&
            [...cloudDurationTargetIds].every((id) =>
              repairedSchedule.events.some(
                (event) =>
                  event.id === id &&
                  event.span ===
                    cloudEventsWithCorrectDurations.find((item) => item.id === id)?.span,
              ),
            ) &&
            getTimetableScheduleConflicts(repairedSchedule.events, cloudTracks).length === 0;
          if (!cloudScheduleComplete) {
            console.error(
              "Cloud timetable conflicts could not be repaired:",
              repairedSchedule.unscheduledCourseCodes,
            );
            showAppNotification(
              `Cloud timetable rejected because these sessions could not be placed without conflicts: ${repairedSchedule.unscheduledCourseCodes.join(", ")}.`,
              "error",
            );
            if (accessToken) {
              clearCloudSyncSession();
              cloudHydratedRef.current = false;
              setPortal(null);
              setAccessToken(null);
              setLoginError(
                "The cloud timetable could not be safely loaded. Ask an administrator to review it.",
              );
              setCloudStatus("local");
            } else {
              setCloudStatus("error");
            }
            return;
          }
          repairedCloudEvents = repairedSchedule.events;
        }
        if (Array.isArray(payload.courses)) setCourses(payload.courses);
        if (Array.isArray(payload.faculty)) {
          setFaculty(ensureUniqueFacultyIds(payload.faculty));
        }
        if (Array.isArray(payload.rooms)) setRooms(payload.rooms);
        if (Array.isArray(payload.events)) {
          setStoredEvents(repairedCloudEvents ?? payload.events);
        }
        if (payload.settings) {
          if (payload.settings.academicYear) setAcademicYear(payload.settings.academicYear);
          if (payload.settings.currentSemester)
            setCurrentSemester(payload.settings.currentSemester);
          if (typeof payload.settings.saturdayEnabled === "boolean") {
            setSaturdayEnabled(payload.settings.saturdayEnabled);
          }
          if (typeof payload.settings.teachingWeeks === "number") {
            setTeachingWeeks(payload.settings.teachingWeeks);
          }
          if (payload.settings.semesterStartDate) {
            setSemesterStartDate(payload.settings.semesterStartDate);
          }
          if (payload.settings.semesterEndDate) {
            setSemesterEndDate(payload.settings.semesterEndDate);
          }
          if (payload.settings.uploadedSpreadsheets) {
            setUploadedSpreadsheets(payload.settings.uploadedSpreadsheets);
          }
          if (Array.isArray(payload.settings.additionalAdminEmails)) {
            setAdditionalAdminEmails([
              ...new Set(
                payload.settings.additionalAdminEmails
                  .filter((email): email is string => typeof email === "string")
                  .map((email) => email.trim().toLowerCase())
                  .filter(Boolean),
              ),
            ]);
          }
          if (Array.isArray(payload.settings.academicProgrammes)) {
            setAcademicProgrammes(payload.settings.academicProgrammes);
          }
          if (Array.isArray(payload.settings.studentPopulationRecords)) {
            setStudentPopulationRecords(payload.settings.studentPopulationRecords);
          }
          if (Array.isArray(payload.settings.electiveTracks)) {
            setElectiveTracks(payload.settings.electiveTracks);
          }
          if (Array.isArray(payload.settings.trackElectiveCourses)) {
            setTrackElectiveCourses(payload.settings.trackElectiveCourses);
          }
          if (payload.settings.timingTemplate) {
            setTimingTemplate(sanitizeTimingConfig(payload.settings.timingTemplate));
          }
        }
        if (Array.isArray(payload.spreadsheetHistory)) {
          setSpreadsheetHistory(payload.spreadsheetHistory);
        } else if (Array.isArray(payload.settings?.spreadsheetHistory)) {
          setSpreadsheetHistory(payload.settings.spreadsheetHistory);
        }
        lastCloudDataRef.current = {
          courses: JSON.stringify(payload.courses ?? []),
          faculty: JSON.stringify(payload.faculty ?? []),
          rooms: JSON.stringify(payload.rooms ?? []),
          events: JSON.stringify(payload.events ?? []),
          settings: JSON.stringify(payload.settings ?? {}),
        };
        setCloudStatus("connected");
        cloudHydratedRef.current = true;
      })
      .catch((error: unknown) => {
        if (!active) return;
        console.error("Cloud workspace could not be loaded:", error);
        cloudHydratedRef.current = false;
        if (accessToken) {
          clearCloudSyncSession();
          setPortal(null);
          setAccessToken(null);
          setLoginError(
            "The workspace could not be loaded. Check the database configuration and sign in again.",
          );
        }
        setCloudStatus("error");
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [accessToken, portal, route, workspaceLoadVersion]);

  const shouldSyncCollection = (collection: string, value: unknown) => {
    const snapshot = JSON.stringify(value);
    if (lastCloudDataRef.current[collection] === snapshot) return false;
    lastCloudDataRef.current[collection] = snapshot;
    return true;
  };

  // Only authenticated administrators can sync workspace-wide edits.
  useEffect(() => {
    if (
      !cloudHydratedRef.current ||
      cloudStatus !== "connected" ||
      portal !== "Admin" ||
      !accessToken ||
      !shouldSyncCollection("courses", courses)
    ) {
      return;
    }
    saveCollectionToCloud(accessToken, "courses", courses, "Admin");
  }, [accessToken, courses, cloudRetryVersion, cloudStatus, portal]);

  useEffect(() => {
    if (
      !cloudHydratedRef.current ||
      cloudStatus !== "connected" ||
      (portal !== "Admin" && portal !== "Teacher") ||
      !accessToken ||
      !shouldSyncCollection("faculty", faculty)
    ) {
      return;
    }
    saveCollectionToCloud(
      accessToken,
      "faculty",
      faculty,
      portal === "Teacher" ? "Teacher" : "Admin",
    );
  }, [accessToken, cloudRetryVersion, faculty, cloudStatus, portal]);

  useEffect(() => {
    if (
      !cloudHydratedRef.current ||
      cloudStatus !== "connected" ||
      portal !== "Admin" ||
      !accessToken ||
      !shouldSyncCollection("rooms", rooms)
    ) {
      return;
    }
    saveCollectionToCloud(accessToken, "rooms", rooms, "Admin");
  }, [accessToken, cloudRetryVersion, rooms, cloudStatus, portal]);

  useEffect(() => {
    if (
      !cloudHydratedRef.current ||
      cloudStatus !== "connected" ||
      (portal !== "Admin" && portal !== "Teacher") ||
      !accessToken ||
      !shouldSyncCollection("events", events)
    ) {
      return;
    }
    saveCollectionToCloud(
      accessToken,
      "events",
      events,
      portal === "Teacher" ? "Teacher" : "Admin",
    );
  }, [accessToken, cloudRetryVersion, events, cloudStatus, portal]);

  useEffect(() => {
    const settings = {
      academicYear,
      currentSemester,
      saturdayEnabled,
      teachingWeeks,
      semesterStartDate,
      semesterEndDate,
      uploadedSpreadsheets,
      additionalAdminEmails,
      timingTemplate,
      academicProgrammes,
      electiveTracks,
      trackElectiveCourses,
      studentPopulationRecords,
    };
    if (
      !cloudHydratedRef.current ||
      cloudStatus !== "connected" ||
      portal !== "Admin" ||
      !accessToken ||
      !shouldSyncCollection("settings", settings)
    ) {
      return;
    }
    saveCollectionToCloud(accessToken, "settings", settings, "Admin");
  }, [
    accessToken,
    academicYear,
    currentSemester,
    saturdayEnabled,
    teachingWeeks,
    semesterStartDate,
    semesterEndDate,
    uploadedSpreadsheets,
    additionalAdminEmails,
    timingTemplate,
    academicProgrammes,
    electiveTracks,
    trackElectiveCourses,
    studentPopulationRecords,
    cloudRetryVersion,
    cloudStatus,
    portal,
  ]);

  const handleLogout = () => {
    clearCloudSyncSession();
    cloudHydratedRef.current = false;
    lastCloudDataRef.current = {};
    try {
      localStorage.removeItem("ac_active_session_role");
      localStorage.removeItem("ac_active_student_email");
      localStorage.removeItem("ac_active_teacher_email");
      localStorage.removeItem("ac_student_major");
      localStorage.removeItem("ac_student_level");
      sessionStorage.removeItem("ac_active_tab_Admin");
      sessionStorage.removeItem("ac_active_tab_Teacher");
      sessionStorage.removeItem("ac_active_tab_Student");
    } catch (e) {
      console.warn("Error during logout:", e);
    }
    setAccessToken(null);
    setPortal(null);
    setTeacherEmail("");
    setCloudStatus("local");
    setLoginError("");
    navigateToRoute("home");
  };

  if (accessToken && portal && portal !== "Student" && getPortalRouteForRole(portal) !== route) {
    return (
      <main className="portal-data-state" role="status" aria-live="polite">
        <p className="eyebrow">PORTAL ACCESS</p>
        <h1>Switching portal</h1>
      </main>
    );
  }

  if (route === "home") {
    return <PortalChooser onSelect={navigateToRoute} />;
  }

  if (route === "student") {
    return (
      <StudentPortal
        events={events}
        rooms={rooms}
        courses={courses}
        cloudStatus={cloudStatus}
        onRetryCloudWorkspace={() => setWorkspaceLoadVersion((version) => version + 1)}
        academicProgrammes={academicProgrammes}
        trackElectiveCourses={trackElectiveCourses}
        electiveTracks={electiveTracks}
        exams={exams}
        demoAccount={demoStudentProfile}
        currentSemester={currentSemester}
        academicYear={academicYear}
        teachingWeeks={teachingWeeks}
        semesterStartDate={semesterStartDate}
        semesterEndDate={semesterEndDate}
        upcomingEvents={upcomingEvents}
        onLogout={handleLogout}
      />
    );
  }

  const requiredRole = getRequiredPortalRole(route);
  if (!requiredRole) {
    return <PortalChooser onSelect={navigateToRoute} />;
  }

  if (portal !== requiredRole || cloudStatus !== "connected") {
    return (
      <Login
        currentSemester={currentSemester}
        academicYear={academicYear}
        requiredRole={requiredRole}
        authLoading={Boolean(accessToken && cloudStatus !== "connected")}
        externalError={loginError}
        onBack={() => navigateToRoute("home")}
        onSuccess={(role, email, verifiedAccessToken) => {
          if (role !== requiredRole) {
            setLoginError(
              role === "Student"
                ? "Students can view the timetable without signing in. Use the Student portal."
                : `This account does not have ${requiredRole === "Teacher" ? "lecturer" : "administrator"} access.`,
            );
            return;
          }
          clearCloudSyncSession();
          lastCloudDataRef.current = {};
          setLoginError("");
          if (role === "Teacher") setTeacherEmail(email);
          setAccessToken(verifiedAccessToken);
          setPortal(role);
        }}
      />
    );
  }

  if (portal === "Admin") {
    return (
      <AdminPortal
        accessToken={accessToken}
        events={events}
        setEvents={setEvents}
        academicProgrammes={academicProgrammes}
        setAcademicProgrammes={setAcademicProgrammes}
        studentPopulationRecords={studentPopulationRecords}
        setStudentPopulationRecords={setStudentPopulationRecords}
        faculty={faculty}
        setFaculty={setFaculty}
        rooms={rooms}
        setRooms={setRooms}
        courses={courses}
        setCourses={setCourses}
        trackElectiveCourses={trackElectiveCourses}
        setTrackElectiveCourses={setTrackElectiveCourses}
        electiveTracks={electiveTracks}
        setElectiveTracks={setElectiveTracks}
        exams={exams}
        setExams={setExams}
        currentSemester={currentSemester}
        setCurrentSemester={setCurrentSemester}
        academicYear={academicYear}
        setAcademicYear={setAcademicYear}
        upcomingEvents={upcomingEvents}
        setUpcomingEvents={setUpcomingEvents}
        saturdayEnabled={saturdayEnabled}
        setSaturdayEnabled={setSaturdayEnabled}
        teachingWeeks={teachingWeeks}
        setTeachingWeeks={setTeachingWeeks}
        semesterStartDate={semesterStartDate}
        setSemesterStartDate={setSemesterStartDate}
        semesterEndDate={semesterEndDate}
        setSemesterEndDate={setSemesterEndDate}
        cloudStatus={cloudStatus}
        autoSaveStatus={autoSaveStatus}
        onRetryCloudSync={handleRetryCloudSync}
        onReloadCloudWorkspace={handleReloadCloudWorkspace}
        uploadedSpreadsheets={uploadedSpreadsheets}
        setUploadedSpreadsheets={setUploadedSpreadsheets}
        spreadsheetHistory={spreadsheetHistory}
        setSpreadsheetHistory={setSpreadsheetHistory}
        timingTemplate={timingTemplate}
        setTimingTemplate={setTimingTemplate}
        additionalAdminEmails={additionalAdminEmails}
        setAdditionalAdminEmails={setAdditionalAdminEmails}
        onLogout={handleLogout}
      />
    );
  }

  if (portal === "Teacher") {
    return (
      <TeacherPortal
        events={events}
        setEvents={setEvents}
        faculty={faculty}
        setFaculty={setFaculty}
        rooms={rooms}
        courses={courses}
        electiveTracks={electiveTracks}
        teacherEmail={teacherEmail}
        academicYear={academicYear}
        currentSemester={currentSemester}
        teachingWeeks={teachingWeeks}
        semesterStartDate={semesterStartDate}
        semesterEndDate={semesterEndDate}
        autoSaveStatus={autoSaveStatus}
        onRetryCloudSync={handleRetryCloudSync}
        onLogout={handleLogout}
      />
    );
  }

  return <PortalChooser onSelect={navigateToRoute} />;
}
