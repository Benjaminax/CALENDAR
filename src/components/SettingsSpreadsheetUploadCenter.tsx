import React, { useState, useRef } from "react";
import type {
  CourseData,
  FacultyMember,
  RoomFacility,
  TimetableEvent,
  TimetableEventsSetter,
} from "../App";
import {
  readSpreadsheetFile,
  downloadCSV,
  parseCoursesFromSpreadsheetRows,
  parseLecturersFromSpreadsheetRows,
  parseRoomsFromSpreadsheetRows,
  formatUnavailabilityString,
} from "../lib/csvSpreadsheetUtils";
import { getCourseLevels } from "../lib/courseProgrammes";
import { appendSpreadsheetHistoryToCloud } from "../lib/mongoSync";
import ActionConfirmModal from "./ActionConfirmModal";
import type {
  AutoSaveStatus,
  SpreadsheetHistoryEntry,
  UploadedSpreadsheetsState,
} from "../lib/mongoSync";

type SpreadsheetKey = "courses" | "lecturers" | "rooms";

interface SettingsSpreadsheetUploadCenterProps {
  courses: CourseData[];
  setCourses: React.Dispatch<React.SetStateAction<CourseData[]>>;
  rooms: RoomFacility[];
  setRooms: React.Dispatch<React.SetStateAction<RoomFacility[]>>;
  events: TimetableEvent[];
  setEvents: TimetableEventsSetter;
  departmentOptions: string[];
  facultyMembers: FacultyMember[];
  setFacultyMembers?: React.Dispatch<React.SetStateAction<FacultyMember[]>>;
  currentSemester: "Semester 1" | "Semester 2";
  academicYear: string;
  uploadedSpreadsheets: UploadedSpreadsheetsState;
  setUploadedSpreadsheets: React.Dispatch<React.SetStateAction<UploadedSpreadsheetsState>>;
  spreadsheetHistory: SpreadsheetHistoryEntry[];
  setSpreadsheetHistory: React.Dispatch<React.SetStateAction<SpreadsheetHistoryEntry[]>>;
  accessToken: string | null;
  cloudStatus?: "checking" | "connected" | "local" | "error";
  autoSaveStatus?: AutoSaveStatus;
  onNotify: (message: string, type: "success" | "error" | "info") => void;
  onNavigate?: (tab: string) => void;
  onOpenLecturers?: () => void;
}

export default function SettingsSpreadsheetUploadCenter({
  courses,
  setCourses,
  rooms,
  setRooms,
  events,
  setEvents,
  facultyMembers,
  setFacultyMembers,
  uploadedSpreadsheets,
  setUploadedSpreadsheets,
  spreadsheetHistory,
  setSpreadsheetHistory,
  accessToken,
  cloudStatus = "local",
  autoSaveStatus = "idle",
  onNotify,
  onNavigate,
  onOpenLecturers,
}: SettingsSpreadsheetUploadCenterProps) {
  const [isUploadingCourses, setIsUploadingCourses] = useState(false);
  const [isUploadingLecturers, setIsUploadingLecturers] = useState(false);
  const [isUploadingRooms, setIsUploadingRooms] = useState(false);
  const [dragTarget, setDragTarget] = useState<string | null>(null);
  const [lastCourseUploadMsg, setLastCourseUploadMsg] = useState<string | null>(null);
  const [lastLecturerUploadMsg, setLastLecturerUploadMsg] = useState<string | null>(null);
  const [lastRoomUploadMsg, setLastRoomUploadMsg] = useState<string | null>(null);
  const [pendingReplacement, setPendingReplacement] = useState<{
    key: SpreadsheetKey;
    file: File;
  } | null>(null);
  const [pendingRestore, setPendingRestore] = useState<SpreadsheetHistoryEntry | null>(null);

  const courseFileInputRef = useRef<HTMLInputElement>(null);
  const lecturerFileInputRef = useRef<HTMLInputElement>(null);
  const roomFileInputRef = useRef<HTMLInputElement>(null);

  const readSpreadsheetRows = async (file: File): Promise<string[][]> => {
    return readSpreadsheetFile(file);
  };

  const recordSpreadsheetUpload = (key: SpreadsheetKey, fileName: string, rowCount: number) => {
    const uploadedAt = new Date().toISOString();
    setUploadedSpreadsheets((prev) => ({
      ...prev,
      [key]: {
        key,
        fileName,
        uploadedAt,
        rowCount,
      },
    }));
  };

  const archiveCurrentSnapshot = async (key: SpreadsheetKey) => {
    const metadata = uploadedSpreadsheets[key];
    if (!metadata) return;
    if (cloudStatus !== "connected" || !accessToken) {
      throw new Error("Connect to the shared database before replacing this spreadsheet.");
    }
    if (
      spreadsheetHistory.some(
        (entry) => entry.key === key && entry.uploadedAt === metadata.uploadedAt,
      )
    ) {
      return;
    }

    const data = key === "courses" ? courses : key === "lecturers" ? facultyMembers : rooms;
    const entry = {
      id: `active-${key}-${metadata.uploadedAt}`,
      key,
      fileName: metadata.fileName,
      uploadedAt: metadata.uploadedAt,
      rowCount: data.length,
      data,
    } as SpreadsheetHistoryEntry;
    await appendSpreadsheetHistoryToCloud(accessToken, entry);
    setSpreadsheetHistory((previous) =>
      [entry, ...previous.filter((item) => item.id !== entry.id)].sort((a, b) =>
        b.uploadedAt.localeCompare(a.uploadedAt),
      ),
    );
  };

  const formatUploadTimestamp = (iso: string) => {
    try {
      return new Date(iso).toLocaleString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return iso;
    }
  };

  const toCsvDownloadName = (originalName: string | undefined, fallback: string) => {
    if (!originalName) return fallback;
    const base = originalName.replace(/\.(xlsx|xls|csv)$/i, "");
    return `${base}.csv`;
  };

  const dbSyncLabel =
    autoSaveStatus === "saving"
      ? "Saving to database..."
      : autoSaveStatus === "conflict"
        ? "Cloud data changed elsewhere; reload before saving"
        : autoSaveStatus === "error"
          ? "Cloud save failed; changes may not be synced"
          : cloudStatus === "error"
            ? "Cloud unavailable; using local storage"
            : cloudStatus === "connected"
              ? "Saved to MongoDB"
              : "Saved locally";

  const courseCsvHeaders = [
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
  ];
  const courseCsvRows = (records: CourseData[]) =>
    records.map((c) => [
      c.code,
      c.title,
      c.semester === 2 ? "Semester 2" : "Semester 1",
      c.isCore === false ? "Elective" : "Core",
      getCourseLevels(c).join("; ") || c.level || "100",
      c.academicFaculty || "",
      c.department || "",
      c.universal ? "Yes" : "No",
      c.programmes || "",
      c.sections ?? 1,
      c.lectureHours + c.labHours,
      c.sessionSplit || "",
      c.credits ?? 3,
      c.enrollment,
      c.faculty || "",
    ]);
  const lecturerCsvHeaders = [
    "Teacher Name",
    "Department",
    "Email",
    "Courses Handled",
    "Weekly Periods",
    "Unavailable Days",
  ];
  const lecturerCsvRows = (records: FacultyMember[]) =>
    records.map((f) => [
      f.name,
      f.department || "",
      f.email || "",
      (f.coursesHandled || []).join("; "),
      f.loadHours ?? 0,
      formatUnavailabilityString(f.unavailability || []),
    ]);
  const roomCsvHeaders = [
    "Room Name",
    "Building",
    "Size (Capacity)",
    "Type",
    "Specialized",
    "Specialized For",
    "Features",
    "Status",
  ];
  const roomCsvRows = (records: RoomFacility[]) =>
    records.map((r) => [
      r.code,
      r.building || "",
      r.capacity,
      r.type,
      r.specialized ? "Yes" : "No",
      r.specializedFor || "",
      r.features || "",
      r.status || "Available",
    ]);

  // 1. Upload Course Master Spreadsheet
  const processCourseFileUpload = async (file: File) => {
    setIsUploadingCourses(true);
    setLastCourseUploadMsg(null);
    try {
      const rows = await readSpreadsheetRows(file);
      if (rows.length < 2) {
        throw new Error("Spreadsheet must contain a header row and at least 1 course row.");
      }

      const headers = rows[0].map((h) => h.toLowerCase().trim());
      if (
        !headers.some((h) => h.includes("code")) &&
        headers.some((h) => h.includes("teacher") || h.includes("lecturer")) &&
        setFacultyMembers
      ) {
        const facResult = parseLecturersFromSpreadsheetRows(rows, facultyMembers);
        await archiveCurrentSnapshot("lecturers");
        setFacultyMembers(facResult.mergedFaculty);
        recordSpreadsheetUpload("lecturers", file.name, facResult.mergedFaculty.length);
        const msg = `Processed ${file.name}: ${facResult.addedCount} lecturers added, ${facResult.updatedCount} updated (${facResult.mergedFaculty.length} total).`;
        setLastLecturerUploadMsg(msg);
        onNotify(msg, "success");
        if (onOpenLecturers) onOpenLecturers();
        else onNavigate?.("Courses");
        return;
      }

      const result = parseCoursesFromSpreadsheetRows(rows, courses);
      const lecturerResult =
        setFacultyMembers && result.extractedLecturers.length > 0
          ? parseLecturersFromSpreadsheetRows(
              [
                ["Teacher Name", "Department"],
                ...result.extractedLecturers.map((lecturer) => [
                  lecturer.name,
                  lecturer.department,
                ]),
              ],
              facultyMembers,
            )
          : null;
      await archiveCurrentSnapshot("courses");
      if (lecturerResult) await archiveCurrentSnapshot("lecturers");
      setCourses(result.mergedCourses);
      recordSpreadsheetUpload("courses", file.name, result.mergedCourses.length);

      if (lecturerResult) {
        setFacultyMembers?.(lecturerResult.mergedFaculty);
        recordSpreadsheetUpload("lecturers", file.name, lecturerResult.mergedFaculty.length);
      }

      const msg = `Processed ${file.name}: ${result.importedCount} courses added, ${result.updatedCount} updated (${result.mergedCourses.length} total).`;
      setLastCourseUploadMsg(msg);
      onNotify(msg, "success");
      onNavigate?.("Courses");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to parse course spreadsheet.", "error");
    } finally {
      setIsUploadingCourses(false);
      if (courseFileInputRef.current) courseFileInputRef.current.value = "";
    }
  };

  const handleCourseFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (uploadedSpreadsheets.courses) {
      setPendingReplacement({ key: "courses", file });
      return;
    }
    void processCourseFileUpload(file);
  };

  // 2. Upload Lecturers & Unavailability Spreadsheet
  const processLecturerFileUpload = async (file: File) => {
    setIsUploadingLecturers(true);
    setLastLecturerUploadMsg(null);
    try {
      const rows = await readSpreadsheetRows(file);
      if (!setFacultyMembers) {
        throw new Error("Lecturer storage handler is not connected.");
      }

      const facResult = parseLecturersFromSpreadsheetRows(rows, facultyMembers);
      await archiveCurrentSnapshot("lecturers");
      setFacultyMembers(facResult.mergedFaculty);
      recordSpreadsheetUpload("lecturers", file.name, facResult.mergedFaculty.length);
      const msg = `Processed ${file.name}: ${facResult.addedCount} lecturers added, ${facResult.updatedCount} updated (${facResult.mergedFaculty.length} total).`;
      setLastLecturerUploadMsg(msg);
      onNotify(msg, "success");
      if (onOpenLecturers) onOpenLecturers();
      else onNavigate?.("Courses");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to parse lecturer spreadsheet.",
        "error",
      );
    } finally {
      setIsUploadingLecturers(false);
      if (lecturerFileInputRef.current) lecturerFileInputRef.current.value = "";
    }
  };

  const handleLecturerFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (uploadedSpreadsheets.lecturers) {
      setPendingReplacement({ key: "lecturers", file });
      return;
    }
    void processLecturerFileUpload(file);
  };

  // 3. Upload Classrooms & Specialized Labs Spreadsheet
  const processRoomFileUpload = async (file: File) => {
    setIsUploadingRooms(true);
    setLastRoomUploadMsg(null);
    try {
      const rows = await readSpreadsheetRows(file);
      const res = parseRoomsFromSpreadsheetRows(rows, rooms);
      const maintenanceRoomCodes = new Set(
        res.mergedRooms.filter((room) => room.status === "Maintenance").map((room) => room.code),
      );
      const assignedEvents = events.filter(
        (event) => !event.onlineMeeting && maintenanceRoomCodes.has(event.room),
      );
      await archiveCurrentSnapshot("rooms");
      if (assignedEvents.length > 0) {
        const eventsUpdated = setEvents((prev) =>
          prev.map((event) =>
            !event.onlineMeeting && maintenanceRoomCodes.has(event.room)
              ? { ...event, room: "" }
              : event,
          ),
        );
        if (!eventsUpdated) {
          throw new Error("Could not clear timetable room assignments for maintenance rooms.");
        }
      }
      setRooms(res.mergedRooms);
      recordSpreadsheetUpload("rooms", file.name, res.mergedRooms.length);
      const msg = `Processed ${file.name}: ${res.addedCount} classrooms added, ${res.updatedCount} updated (${res.mergedRooms.length} total).${assignedEvents.length > 0 ? ` Cleared ${assignedEvents.length} timetable room assignment(s) for maintenance rooms.` : ""}`;
      setLastRoomUploadMsg(msg);
      onNotify(msg, "success");
      onNavigate?.("Facilities");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to parse classroom spreadsheet.",
        "error",
      );
    } finally {
      setIsUploadingRooms(false);
      if (roomFileInputRef.current) roomFileInputRef.current.value = "";
    }
  };

  const handleRoomFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (uploadedSpreadsheets.rooms) {
      setPendingReplacement({ key: "rooms", file });
      return;
    }
    void processRoomFileUpload(file);
  };

  const cancelReplacement = () => {
    setPendingReplacement(null);
    if (courseFileInputRef.current) courseFileInputRef.current.value = "";
    if (lecturerFileInputRef.current) lecturerFileInputRef.current.value = "";
    if (roomFileInputRef.current) roomFileInputRef.current.value = "";
  };

  const confirmReplacement = () => {
    if (!pendingReplacement) return;
    const { key, file } = pendingReplacement;
    setPendingReplacement(null);
    if (key === "courses") void processCourseFileUpload(file);
    else if (key === "lecturers") void processLecturerFileUpload(file);
    else void processRoomFileUpload(file);
  };

  const restoreSpreadsheetVersion = async (entry: SpreadsheetHistoryEntry) => {
    try {
      await archiveCurrentSnapshot(entry.key);
    } catch (error) {
      onNotify(
        error instanceof Error ? error.message : "Could not preserve the current spreadsheet.",
        "error",
      );
      return;
    }

    if (entry.key === "courses") {
      setCourses(entry.data);
    } else if (entry.key === "lecturers") {
      if (!setFacultyMembers) {
        onNotify("Lecturer storage handler is not connected.", "error");
        return;
      }
      setFacultyMembers(entry.data);
    } else {
      const maintenanceRoomCodes = new Set(
        entry.data.filter((room) => room.status === "Maintenance").map((room) => room.code),
      );
      const assignedEvents = events.filter(
        (event) => !event.onlineMeeting && maintenanceRoomCodes.has(event.room),
      );
      if (assignedEvents.length > 0) {
        const eventsUpdated = setEvents((prev) =>
          prev.map((event) =>
            !event.onlineMeeting && maintenanceRoomCodes.has(event.room)
              ? { ...event, room: "" }
              : event,
          ),
        );
        if (!eventsUpdated) {
          onNotify("Could not clear timetable room assignments for maintenance rooms.", "error");
          return;
        }
      }
      setRooms(entry.data);
    }

    setUploadedSpreadsheets((previous) => ({
      ...previous,
      [entry.key]: {
        key: entry.key,
        fileName: entry.fileName,
        uploadedAt: entry.uploadedAt,
        rowCount: entry.rowCount,
      },
    }));
    onNotify(`Restored ${entry.fileName} from upload history.`, "success");
  };
  const downloadUploadedCourses = () => {
    const fileName = toCsvDownloadName(
      uploadedSpreadsheets.courses?.fileName,
      "courses_master_database.csv",
    );
    downloadCSV(fileName, courseCsvHeaders, courseCsvRows(courses));
    onNotify(`Downloaded ${fileName} (${courses.length} courses).`, "success");
  };

  const downloadUploadedLecturers = () => {
    const fileName = toCsvDownloadName(
      uploadedSpreadsheets.lecturers?.fileName,
      "lecturers_database.csv",
    );
    downloadCSV(fileName, lecturerCsvHeaders, lecturerCsvRows(facultyMembers));
    onNotify(`Downloaded ${fileName} (${facultyMembers.length} lecturers).`, "success");
  };

  const downloadUploadedRooms = () => {
    const fileName = toCsvDownloadName(
      uploadedSpreadsheets.rooms?.fileName,
      "classrooms_database.csv",
    );
    downloadCSV(fileName, roomCsvHeaders, roomCsvRows(rooms));
    onNotify(`Downloaded ${fileName} (${rooms.length} classrooms).`, "success");
  };

  const downloadHistoryVersion = (entry: SpreadsheetHistoryEntry) => {
    const baseName = toCsvDownloadName(entry.fileName, `${entry.key}_database.csv`).replace(
      /\.csv$/i,
      "",
    );
    const versionTime = entry.uploadedAt.replace(/[:.]/g, "-");
    const fileName = `${baseName}_history_${versionTime}.csv`;
    if (entry.key === "courses") {
      downloadCSV(fileName, courseCsvHeaders, courseCsvRows(entry.data));
    } else if (entry.key === "lecturers") {
      downloadCSV(fileName, lecturerCsvHeaders, lecturerCsvRows(entry.data));
    } else {
      downloadCSV(fileName, roomCsvHeaders, roomCsvRows(entry.data));
    }
    onNotify(`Downloaded ${fileName}.`, "success");
  };

  const renderHistory = (key: SpreadsheetKey) => {
    const entries = spreadsheetHistory
      .filter((entry) => entry.key === key)
      .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));

    return (
      <section className="upload-history" aria-label={`${key} upload history`}>
        <h5>Upload History</h5>
        {entries.length === 0 ? (
          <p className="upload-history-empty">No previous uploads yet.</p>
        ) : (
          <ul>
            {entries.map((entry) => (
              <li key={entry.id}>
                <div>
                  <strong title={entry.fileName}>{entry.fileName}</strong>
                  <small>
                    {formatUploadTimestamp(entry.uploadedAt)} · {entry.rowCount} records
                  </small>
                </div>
                <div className="upload-history-actions">
                  <button type="button" onClick={() => downloadHistoryVersion(entry)}>
                    Download Spreadsheet
                  </button>
                  <button type="button" onClick={() => setPendingRestore(entry)}>
                    Restore
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    );
  };

  // Template Downloads
  const downloadCourseTemplate = () => {
    downloadCSV(
      "courses_template.csv",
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
          "Kwesi Crankson",
        ],
      ],
    );
  };

  const downloadLecturerTemplate = () => {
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

  const downloadRoomTemplate = () => {
    downloadCSV(
      "classrooms_template.csv",
      [
        "Room Name",
        "Building",
        "Size (Capacity)",
        "Type",
        "Specialized",
        "Specialized For",
        "Features",
        "Status",
      ],
      [
        ["L1", "Lecture Block", 45, "Lecture", "No", "", "Projector, Whiteboard", "Available"],
        [
          "Robotics Lab",
          "Engineering Block",
          50,
          "Lab",
          "Yes",
          "Robotics & Embedded Systems",
          "Workbenches, 3D printers, Oscilloscopes",
          "Available",
        ],
      ],
    );
  };

  return (
    <section className="settings-section settings-upload-section">
      <div className="settings-upload-intro">
        <span className="settings-upload-eyebrow">Admin Data Storage · Excel · CSV</span>
        <h3>Course, Lecturer &amp; Classroom Upload Center</h3>
        <p>
          Upload spreadsheets matching the templates below. Any edits, additions, or deletions made
          in the UI update live storage and can be exported back to CSV. Every previous upload is
          kept in its own spreadsheet history.
        </p>
      </div>

      <div className="settings-upload-cards-grid">
        {/* Card 1: Course Master Spreadsheet */}
        <details
          className={`settings-upload-card ${dragTarget === "courses" ? "is-drag-over" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragTarget("courses");
          }}
          onDragLeave={() => setDragTarget(null)}
          onDrop={(e) => {
            e.preventDefault();
            setDragTarget(null);
            const file = e.dataTransfer.files?.[0];
            if (file && courseFileInputRef.current) {
              const dt = new DataTransfer();
              dt.items.add(file);
              courseFileInputRef.current.files = dt.files;
              courseFileInputRef.current.dispatchEvent(new Event("change", { bubbles: true }));
            }
          }}
        >
          <summary className="settings-upload-card-summary">
            <div className="upload-card-header">
              <div className="upload-card-icon-box" aria-hidden="true">
                <i className="hgi-stroke hgi-book-open-01" />
              </div>
              <div className="upload-card-heading-group">
                <h4 className="upload-card-title">Courses &amp; Semester Curriculum</h4>
                <div className="upload-card-badges">
                  <span className="upload-card-badge">{courses.length} courses stored</span>
                  {uploadedSpreadsheets.courses && (
                    <span className="upload-card-badge upload-card-badge--live">
                      <span className="upload-card-upload-check" aria-hidden="true">
                        ✓
                      </span>
                      Uploaded Successfully
                    </span>
                  )}
                </div>
              </div>
            </div>
          </summary>

          <div className="settings-upload-card-content">
            <p className="upload-card-desc">
              Auto-reads Course Code, Name, <strong>Semester</strong>, <strong>Core</strong>,
              selected Levels, Majors, Sections, Split, enrollment, and Teachers.
            </p>

            <input
              type="file"
              ref={courseFileInputRef}
              style={{ display: "none" }}
              accept=".csv, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel"
              onChange={handleCourseFileUpload}
            />

            <div
              className="upload-dropzone"
              onClick={() => courseFileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") courseFileInputRef.current?.click();
              }}
            >
              <i className="hgi-stroke hgi-cloud-upload" aria-hidden="true" />
              <span>
                {isUploadingCourses
                  ? "Processing spreadsheet..."
                  : "Drop courses .xlsx or .csv here"}
              </span>
            </div>

            <div className="upload-card-actions">
              <button
                type="button"
                className="upload-btn upload-btn--primary"
                onClick={() => courseFileInputRef.current?.click()}
                disabled={isUploadingCourses}
              >
                {isUploadingCourses
                  ? "Processing..."
                  : uploadedSpreadsheets.courses
                    ? "Re-upload"
                    : "Upload Courses"}
              </button>
              {courses.length > 0 && (
                <button
                  type="button"
                  className="upload-btn"
                  onClick={downloadUploadedCourses}
                  title="Download stored courses spreadsheet as CSV"
                >
                  {uploadedSpreadsheets.courses ? "Download Spreadsheet" : "Download Data"}
                </button>
              )}
              <button
                type="button"
                className="upload-btn"
                onClick={downloadCourseTemplate}
                title="Download CSV course template"
              >
                Template
              </button>
            </div>

            {uploadedSpreadsheets.courses && (
              <div className="upload-saved-strip">
                <div className="upload-saved-row">
                  <strong>✓ Uploaded Successfully</strong>
                  <span className="upload-saved-db-pill">{dbSyncLabel}</span>
                </div>
                <small>
                  {uploadedSpreadsheets.courses.fileName} · Uploaded{" "}
                  {formatUploadTimestamp(uploadedSpreadsheets.courses.uploadedAt)} ·{" "}
                  {courses.length} rows in database
                </small>
              </div>
            )}

            {renderHistory("courses")}
            {lastCourseUploadMsg && (
              <div className="upload-success-strip">{lastCourseUploadMsg}</div>
            )}
          </div>
        </details>

        {/* Card 2: Lecturers & Unavailability */}
        <details
          className={`settings-upload-card ${dragTarget === "lecturers" ? "is-drag-over" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragTarget("lecturers");
          }}
          onDragLeave={() => setDragTarget(null)}
          onDrop={(e) => {
            e.preventDefault();
            setDragTarget(null);
            const file = e.dataTransfer.files?.[0];
            if (file && lecturerFileInputRef.current) {
              const dt = new DataTransfer();
              dt.items.add(file);
              lecturerFileInputRef.current.files = dt.files;
              lecturerFileInputRef.current.dispatchEvent(new Event("change", { bubbles: true }));
            }
          }}
        >
          <summary className="settings-upload-card-summary">
            <div className="upload-card-header">
              <div className="upload-card-icon-box" aria-hidden="true">
                <i className="hgi-stroke hgi-user-group" />
              </div>
              <div className="upload-card-heading-group">
                <h4 className="upload-card-title">Lecturers &amp; Unavailable Days</h4>
                <div className="upload-card-badges">
                  <span className="upload-card-badge">
                    {facultyMembers.length} lecturers stored
                  </span>
                  {uploadedSpreadsheets.lecturers && (
                    <span className="upload-card-badge upload-card-badge--live">
                      <span className="upload-card-upload-check" aria-hidden="true">
                        ✓
                      </span>
                      Uploaded Successfully
                    </span>
                  )}
                </div>
              </div>
            </div>
          </summary>

          <div className="settings-upload-card-content">
            <p className="upload-card-desc">
              Auto-reads Lecturer Name, Department, <strong>Courses Handled</strong>, and{" "}
              <strong>Unavailable Days / Slots</strong> for clash-free scheduling.
            </p>

            <input
              type="file"
              ref={lecturerFileInputRef}
              style={{ display: "none" }}
              accept=".csv, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel"
              onChange={handleLecturerFileUpload}
            />

            <div
              className="upload-dropzone"
              onClick={() => lecturerFileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") lecturerFileInputRef.current?.click();
              }}
            >
              <i className="hgi-stroke hgi-cloud-upload" aria-hidden="true" />
              <span>
                {isUploadingLecturers
                  ? "Processing lecturers..."
                  : "Drop lecturers .xlsx or .csv here"}
              </span>
            </div>

            <div className="upload-card-actions">
              <button
                type="button"
                className="upload-btn upload-btn--primary"
                onClick={() => lecturerFileInputRef.current?.click()}
                disabled={isUploadingLecturers}
              >
                {isUploadingLecturers
                  ? "Processing..."
                  : uploadedSpreadsheets.lecturers
                    ? "Re-upload"
                    : "Upload Lecturers"}
              </button>
              {facultyMembers.length > 0 && (
                <button
                  type="button"
                  className="upload-btn"
                  onClick={downloadUploadedLecturers}
                  title="Download stored lecturers spreadsheet as CSV"
                >
                  {uploadedSpreadsheets.lecturers ? "Download Spreadsheet" : "Download Data"}
                </button>
              )}
              <button
                type="button"
                className="upload-btn"
                onClick={downloadLecturerTemplate}
                title="Download CSV lecturer template"
              >
                Template
              </button>
            </div>

            {uploadedSpreadsheets.lecturers && (
              <div className="upload-saved-strip">
                <div className="upload-saved-row">
                  <strong>✓ Uploaded Successfully</strong>
                  <span className="upload-saved-db-pill">{dbSyncLabel}</span>
                </div>
                <small>
                  {uploadedSpreadsheets.lecturers.fileName} · Uploaded{" "}
                  {formatUploadTimestamp(uploadedSpreadsheets.lecturers.uploadedAt)} ·{" "}
                  {facultyMembers.length} rows in database
                </small>
              </div>
            )}

            {renderHistory("lecturers")}
            {lastLecturerUploadMsg && (
              <div className="upload-success-strip">{lastLecturerUploadMsg}</div>
            )}
          </div>
        </details>

        {/* Card 3: Classrooms & Specialized Labs */}
        <details
          className={`settings-upload-card ${dragTarget === "rooms" ? "is-drag-over" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragTarget("rooms");
          }}
          onDragLeave={() => setDragTarget(null)}
          onDrop={(e) => {
            e.preventDefault();
            setDragTarget(null);
            const file = e.dataTransfer.files?.[0];
            if (file && roomFileInputRef.current) {
              const dt = new DataTransfer();
              dt.items.add(file);
              roomFileInputRef.current.files = dt.files;
              roomFileInputRef.current.dispatchEvent(new Event("change", { bubbles: true }));
            }
          }}
        >
          <summary className="settings-upload-card-summary">
            <div className="upload-card-header">
              <div className="upload-card-icon-box" aria-hidden="true">
                <i className="hgi-stroke hgi-building-03" />
              </div>
              <div className="upload-card-heading-group">
                <h4 className="upload-card-title">Classrooms &amp; Specialized Labs</h4>
                <div className="upload-card-badges">
                  <span className="upload-card-badge">{rooms.length} rooms stored</span>
                  {uploadedSpreadsheets.rooms && (
                    <span className="upload-card-badge upload-card-badge--live">
                      <span className="upload-card-upload-check" aria-hidden="true">
                        ✓
                      </span>
                      Uploaded Successfully
                    </span>
                  )}
                </div>
              </div>
            </div>
          </summary>

          <div className="settings-upload-card-content">
            <p className="upload-card-desc">
              Auto-reads Room Name, <strong>Size (Capacity)</strong>,{" "}
              <strong>Specialized (Yes/No)</strong>, and <strong>Specialized For</strong>.
            </p>

            <input
              type="file"
              ref={roomFileInputRef}
              style={{ display: "none" }}
              accept=".csv, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel"
              onChange={handleRoomFileUpload}
            />

            <div
              className="upload-dropzone"
              onClick={() => roomFileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") roomFileInputRef.current?.click();
              }}
            >
              <i className="hgi-stroke hgi-cloud-upload" aria-hidden="true" />
              <span>
                {isUploadingRooms ? "Processing rooms..." : "Drop classrooms .xlsx or .csv here"}
              </span>
            </div>

            <div className="upload-card-actions">
              <button
                type="button"
                className="upload-btn upload-btn--primary"
                onClick={() => roomFileInputRef.current?.click()}
                disabled={isUploadingRooms}
              >
                {isUploadingRooms
                  ? "Processing..."
                  : uploadedSpreadsheets.rooms
                    ? "Re-upload"
                    : "Upload Rooms"}
              </button>
              {rooms.length > 0 && (
                <button
                  type="button"
                  className="upload-btn"
                  onClick={downloadUploadedRooms}
                  title="Download stored classrooms spreadsheet as CSV"
                >
                  {uploadedSpreadsheets.rooms ? "Download Spreadsheet" : "Download Data"}
                </button>
              )}
              <button
                type="button"
                className="upload-btn"
                onClick={downloadRoomTemplate}
                title="Download CSV classroom template"
              >
                Template
              </button>
            </div>

            {uploadedSpreadsheets.rooms && (
              <div className="upload-saved-strip">
                <div className="upload-saved-row">
                  <strong>✓ Uploaded Successfully</strong>
                  <span className="upload-saved-db-pill">{dbSyncLabel}</span>
                </div>
                <small>
                  {uploadedSpreadsheets.rooms.fileName} · Uploaded{" "}
                  {formatUploadTimestamp(uploadedSpreadsheets.rooms.uploadedAt)} · {rooms.length}{" "}
                  rows in database
                </small>
              </div>
            )}

            {renderHistory("rooms")}
            {lastRoomUploadMsg && <div className="upload-success-strip">{lastRoomUploadMsg}</div>}
          </div>
        </details>
      </div>

      {pendingReplacement && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) cancelReplacement();
          }}
        >
          <div
            className="modal-dialog spreadsheet-reupload-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="spreadsheet-reupload-title"
          >
            <div className="modal-header">
              <h3 id="spreadsheet-reupload-title">Confirm spreadsheet reupload</h3>
              <button
                type="button"
                className="close-btn"
                aria-label="Cancel reupload"
                onClick={cancelReplacement}
              >
                ×
              </button>
            </div>
            <div className="modal-body">
              <p>
                Re-uploading <strong>{pendingReplacement.file.name}</strong> will replace the active
                spreadsheet source. Matching records are updated; records omitted from the file are
                retained in the current data.
              </p>
              <p>
                Before applying the upload, the current data will be saved as a permanent history
                version in the database. If that backup cannot be saved, the re-upload will not
                proceed.
              </p>
            </div>
            <div className="modal-footer">
              <button type="button" className="upload-btn" onClick={cancelReplacement}>
                Cancel
              </button>
              <button
                type="button"
                className="upload-btn upload-btn--primary"
                onClick={confirmReplacement}
              >
                Continue reupload
              </button>
            </div>
          </div>
        </div>
      )}
      {pendingRestore && (
        <ActionConfirmModal
          title="Restore spreadsheet version?"
          description={
            <p>
              Restore <strong>{pendingRestore.fileName}</strong> from{" "}
              {formatUploadTimestamp(pendingRestore.uploadedAt)}? This will overwrite the current{" "}
              {pendingRestore.key} data.
            </p>
          }
          confirmationText={pendingRestore.fileName}
          confirmLabel="Restore version"
          onCancel={() => setPendingRestore(null)}
          onConfirm={() => {
            const entry = pendingRestore;
            setPendingRestore(null);
            restoreSpreadsheetVersion(entry);
          }}
        />
      )}
    </section>
  );
}
