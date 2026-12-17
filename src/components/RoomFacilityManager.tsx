import React, { useState, useMemo, useRef, useEffect } from "react";
import { createPortal } from "react-dom";
import type { CourseData, RoomFacility, TimetableEvent, TimetableEventsSetter } from "../App";
import {
  readSpreadsheetFile,
  downloadCSV,
  parseRoomsFromSpreadsheetRows,
} from "../lib/csvSpreadsheetUtils";
import {
  getLiveRoomStatuses,
  isRoomOpenForStudentLeisure,
  isScheduleEventInProgress,
  reassignEventsFromUnavailableRooms,
} from "../lib/roomAvailability";
import { getActiveTimingGrid } from "../lib/timingTemplate";
import ActionConfirmModal from "./ActionConfirmModal";

interface RoomFacilityManagerProps {
  rooms: RoomFacility[];
  setRooms: React.Dispatch<React.SetStateAction<RoomFacility[]>>;
  courses: CourseData[];
  events: TimetableEvent[];
  setEvents: TimetableEventsSetter;
  currentSemester?: "Semester 1" | "Semester 2";
  onNotify: (message: string, type: "success" | "error" | "info") => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
}

const ROOM_TYPES: RoomFacility["type"][] = ["Lecture", "Lab", "Auditorium", "Hall"];
const ROOM_STATUSES: RoomFacility["status"][] = ["Available", "In use", "Maintenance"];
const LIVE_ROOM_STATUSES = ["Available", "In session", "Under maintenance"];
const DAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function RoomFacilityManager({
  rooms,
  setRooms,
  courses,
  events,
  setEvents,
  currentSemester = "Semester 1",
  onNotify,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
}: RoomFacilityManagerProps) {
  const [nowTick, setNowTick] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNowTick(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);

  const activeSemesterNum: 1 | 2 = currentSemester === "Semester 2" ? 2 : 1;
  const timingGrid = getActiveTimingGrid();
  const roomStatuses = useMemo(
    () => getLiveRoomStatuses(rooms, events, activeSemesterNum, nowTick, timingGrid),
    [rooms, events, activeSemesterNum, nowTick, timingGrid],
  );

  const formatEventRange = (ev: TimetableEvent) => {
    const startArr = timingGrid.startTimes[ev.start];
    const endIdx = Math.min(timingGrid.endTimes.length - 1, ev.start + (ev.span || 1) - 1);
    const endArr = timingGrid.endTimes[endIdx];
    if (!startArr || !endArr) return "";
    const p2 = (n: number) => String(n).padStart(2, "0");
    return `${p2(startArr[0])}:${p2(startArr[1])}–${p2(endArr[0])}:${p2(endArr[1])}`;
  };

  const getEventMajorsLabel = (ev: TimetableEvent) => {
    const list = ev.majors && ev.majors.length > 0 ? ev.majors : [ev.major];
    return list.join(", ");
  };
  const [searchQuery, setSearchQuery] = useState("");
  const [filterType, setFilterType] = useState<string>("All");
  const [filterStatus, setFilterStatus] = useState<string>("All");
  const [isAddingRoom, setIsAddingRoom] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [pendingImport, setPendingImport] = useState<{
    fileName: string;
    rows: string[][];
    result: ReturnType<typeof parseRoomsFromSpreadsheetRows>;
  } | null>(null);
  const [editingRoomCode, setEditingRoomCode] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<RoomFacility | null>(null);
  const [pendingRoomDelete, setPendingRoomDelete] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [newRoomDraft, setNewRoomDraft] = useState<RoomFacility>({
    code: "",
    building: "Lecture Block",
    capacity: 45,
    type: "Lecture",
    specialized: false,
    specializedFor: "",
    features: "Projector, Whiteboard",
    status: "Available",
  });

  const filteredRooms = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rooms.filter((r) => {
      const matchesSearch =
        !q ||
        r.code.toLowerCase().includes(q) ||
        r.building.toLowerCase().includes(q) ||
        r.features.toLowerCase().includes(q) ||
        (r.specializedFor || "").toLowerCase().includes(q);
      const matchesType = filterType === "All" || r.type === filterType;
      const matchesStatus = filterStatus === "All" || roomStatuses.get(r.code) === filterStatus;
      return matchesSearch && matchesType && matchesStatus;
    });
  }, [rooms, roomStatuses, searchQuery, filterType, filterStatus]);

  const handleImportRooms = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsImporting(true);
    try {
      const rows = await readSpreadsheetFile(file);
      const res = parseRoomsFromSpreadsheetRows(rows, rooms);
      setPendingImport({ fileName: file.name, rows, result: res });
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to parse classroom spreadsheet.",
        "error",
      );
    } finally {
      setIsImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const confirmPendingImport = () => {
    if (!pendingImport) return;
    const res = pendingImport.result;
    const maintenanceRoomCodes = new Set(
      res.mergedRooms.filter((room) => room.status === "Maintenance").map((room) => room.code),
    );
    const reassignment = reassignEventsFromUnavailableRooms(
      events,
      res.mergedRooms,
      maintenanceRoomCodes,
      courses,
    );
    if (reassignment.movedCount + reassignment.unassignedCount > 0) {
      const eventsUpdated = setEvents(reassignment.events);
      if (!eventsUpdated) {
        onNotify("Could not reassign timetable sessions from maintenance rooms.", "error");
        return;
      }
    }
    setRooms(res.mergedRooms);
    const assignmentNotice =
      reassignment.movedCount + reassignment.unassignedCount > 0
        ? ` Moved ${reassignment.movedCount} class(es) to available classrooms; ${
            reassignment.unassignedCount > 0
              ? `${reassignment.unassignedCount} still need a room (${reassignment.unassignedEventCodes.join(", ")}).`
              : "all affected classes now have a room."
          }`
        : "";
    onNotify(
      `Processed ${pendingImport.fileName}: ${res.addedCount} rooms added, ${res.updatedCount} updated (${res.mergedRooms.length} total).${assignmentNotice}`,
      reassignment.unassignedCount > 0 ? "info" : "success",
    );
    setPendingImport(null);
  };

  const handleExportRoomsCSV = () => {
    downloadCSV(
      "classrooms_and_labs.csv",
      [
        "Room Name",
        "Building",
        "Size (Capacity)",
        "Type",
        "Specialized",
        "Specialized For",
        "Assignment Category",
        "Allows General-Purpose Use",
        "Student Leisure Access",
        "Features",
        "Status",
      ],
      rooms.map((r) => [
        r.code,
        r.building,
        r.capacity,
        r.type,
        r.specialized || r.type === "Lab" ? "Yes" : "No",
        r.specializedFor || "",
        r.assignmentCategory ??
          (r.specialized || r.type === "Lab" ? "Specialized" : "General-purpose"),
        r.allowGeneralUse ? "Yes" : "No",
        isRoomOpenForStudentLeisure(r) ? "Open" : "Restricted",
        r.features,
        r.status,
      ]),
    );
  };

  const handleDownloadRoomTemplate = () => {
    downloadCSV(
      "classrooms_template.csv",
      [
        "Room Name",
        "Building",
        "Size (Capacity)",
        "Type",
        "Specialized",
        "Specialized For",
        "Assignment Category",
        "Allows General-Purpose Use",
        "Student Leisure Access",
        "Features",
        "Status",
      ],
      [
        [
          "L1",
          "Lecture Block",
          45,
          "Lecture",
          "No",
          "",
          "General-purpose",
          "No",
          "Open",
          "Projector, Whiteboard",
          "Available",
        ],
        [
          "Robotics Lab",
          "Engineering Block",
          50,
          "Lab",
          "Yes",
          "Robotics & Embedded Systems",
          "Specialized",
          "No",
          "Restricted",
          "Workbenches, 3D printers, Oscilloscopes",
          "Available",
        ],
        [
          "Computer Lab 1",
          "Computing Centre",
          50,
          "Lab",
          "Yes",
          "Computing & Programming",
          "Specialized",
          "Yes",
          "Open",
          "50 workstations, Dual 4K Projectors",
          "Available",
        ],
      ],
    );
  };

  const handleAddRoom = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedCode = newRoomDraft.code.trim();
    if (!trimmedCode) {
      onNotify("Please enter a classroom name or code.", "error");
      return;
    }
    if (rooms.some((r) => r.code.toLowerCase() === trimmedCode.toLowerCase())) {
      onNotify(`A room named "${trimmedCode}" already exists.`, "error");
      return;
    }
    const created: RoomFacility = {
      ...newRoomDraft,
      code: trimmedCode,
      building: newRoomDraft.building.trim() || "Main Campus",
      capacity: Math.max(1, Number(newRoomDraft.capacity) || 30),
      specialized: Boolean(newRoomDraft.specialized || newRoomDraft.specializedFor?.trim()),
      specializedFor: newRoomDraft.specialized ? newRoomDraft.specializedFor?.trim() || "" : "",
      assignmentCategory:
        newRoomDraft.assignmentCategory ??
        (newRoomDraft.specialized ? "Specialized" : "General-purpose"),
      allowGeneralUse:
        newRoomDraft.assignmentCategory === "Specialized"
          ? Boolean(newRoomDraft.allowGeneralUse)
          : false,
      features: newRoomDraft.features.trim() || "Standard classroom setup",
    };
    setRooms((prev) => [created, ...prev]);
    setIsAddingRoom(false);
    setNewRoomDraft({
      code: "",
      building: "Lecture Block",
      capacity: 45,
      type: "Lecture",
      specialized: false,
      specializedFor: "",
      assignmentCategory: "General-purpose",
      allowGeneralUse: false,
      features: "Projector, Whiteboard",
      status: "Available",
    });
    onNotify(`Added room "${created.code}" (${created.capacity} seats).`, "success");
  };

  const handleStartEdit = (room: RoomFacility) => {
    setEditingRoomCode(room.code);
    setEditDraft({
      ...room,
      specialized: room.specialized ?? (room.type === "Lab" || Boolean(room.specializedFor)),
      specializedFor: room.specializedFor || "",
      assignmentCategory:
        room.assignmentCategory ??
        (room.specialized || room.type === "Lab" ? "Specialized" : "General-purpose"),
      allowGeneralUse: room.allowGeneralUse ?? false,
    });
  };

  const handleSaveEdit = () => {
    if (!editDraft || !editingRoomCode) return;
    const newCode = editDraft.code.trim();
    if (!newCode) {
      onNotify("Room name/code cannot be empty.", "error");
      return;
    }
    const duplicate = rooms.some(
      (r) => r.code !== editingRoomCode && r.code.toLowerCase() === newCode.toLowerCase(),
    );
    if (duplicate) {
      onNotify(`Another room named "${newCode}" already exists.`, "error");
      return;
    }

    const updatedRoom: RoomFacility = {
      ...editDraft,
      code: newCode,
      building: editDraft.building.trim() || "Main Campus",
      capacity: Math.max(1, Number(editDraft.capacity) || 1),
      specialized: Boolean(editDraft.specialized || editDraft.specializedFor?.trim()),
      specializedFor: editDraft.specialized ? editDraft.specializedFor?.trim() || "" : "",
      assignmentCategory:
        editDraft.assignmentCategory ??
        (editDraft.specialized ? "Specialized" : "General-purpose"),
      allowGeneralUse:
        editDraft.assignmentCategory === "Specialized"
          ? Boolean(editDraft.allowGeneralUse)
          : false,
      features: editDraft.features.trim() || "Standard classroom setup",
    };

    const nextRooms = rooms.map((room) =>
      room.code === editingRoomCode ? updatedRoom : room,
    );
    const renamedEvents =
      newCode === editingRoomCode
        ? events
        : events.map((event) =>
            event.room === editingRoomCode ? { ...event, room: newCode } : event,
          );
    const reassignment =
      updatedRoom.status === "Maintenance"
        ? reassignEventsFromUnavailableRooms(renamedEvents, nextRooms, new Set([newCode]), courses)
        : {
            events: renamedEvents,
            movedCount: 0,
            unassignedCount: 0,
            unassignedEventCodes: [],
          };
    const assignmentsToReassign = renamedEvents.filter(
      (event) => !event.onlineMeeting && event.room === newCode,
    ).length;
    const needsEventUpdate = newCode !== editingRoomCode || assignmentsToReassign > 0;
    if (needsEventUpdate) {
      const eventsUpdated = setEvents(reassignment.events);
      if (!eventsUpdated) {
        onNotify("Could not update the timetable room assignments. The room was not changed.", "error");
        return;
      }
    }

    setRooms(nextRooms);
    setEditingRoomCode(null);
    setEditDraft(null);
    const assignmentNotice =
      updatedRoom.status === "Maintenance" && assignmentsToReassign > 0
        ? ` Moved ${reassignment.movedCount} class(es) to available classrooms; ${
            reassignment.unassignedCount > 0
              ? `${reassignment.unassignedCount} still need a room (${reassignment.unassignedEventCodes.join(", ")}).`
              : "all affected classes now have a room."
          }`
        : "";
    onNotify(
      `Updated "${updatedRoom.code}" (${updatedRoom.capacity} seats).${assignmentNotice}`,
      reassignment.unassignedCount > 0 ? "info" : "success",
    );
  };

  const handleDeleteRoom = (roomCode: string) => {
    setPendingRoomDelete(roomCode);
  };

  const confirmDeleteRoom = (roomCode: string) => {
    const scheduledCount = events.filter(
      (event) => !event.onlineMeeting && event.room === roomCode,
    ).length;

    if (scheduledCount > 0) {
      const remainingRooms = rooms.filter((room) => room.code !== roomCode);
      const reassignment = reassignEventsFromUnavailableRooms(
        events,
        remainingRooms,
        new Set([roomCode]),
        courses,
      );
      if (!setEvents(reassignment.events)) {
        onNotify("Could not reassign timetable sessions. The room was not deleted.", "error");
        return;
      }
      const unassignedNotice =
        reassignment.unassignedCount > 0
          ? ` ${reassignment.unassignedCount} class(es) still need a room: ${reassignment.unassignedEventCodes.join(", ")}.`
          : "";
      onNotify(
        `Deleted "${roomCode}". Moved ${reassignment.movedCount} class(es) to available classrooms.${unassignedNotice}`,
        reassignment.unassignedCount > 0 ? "info" : "success",
      );
    } else {
      onNotify(`Deleted room "${roomCode}".`, "info");
    }

    setRooms((prev) => prev.filter((r) => r.code !== roomCode));
  };

  return (
    <div style={{ marginTop: "24px" }}>
      {/* Toolbar */}
      <div className="spreadsheet-toolbar">
        <div className="spreadsheet-filters">
          <input
            type="text"
            placeholder="Search room, building, specialization..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="spreadsheet-search"
          />
          <select
            value={filterType}
            onChange={(e) => setFilterType(e.target.value)}
            className="spreadsheet-filter-select"
            aria-label="Filter by room type"
          >
            <option value="All">All Types</option>
            {ROOM_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="spreadsheet-filter-select"
            aria-label="Filter by room status"
          >
            <option value="All">All Statuses</option>
            {LIVE_ROOM_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="spreadsheet-actions">
          <input
            type="file"
            ref={fileInputRef}
            style={{ display: "none" }}
            accept=".csv, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel"
            onChange={handleImportRooms}
          />
          <button
            type="button"
            className="spreadsheet-btn"
            onClick={() => fileInputRef.current?.click()}
            disabled={isImporting}
            title="Import classrooms & specialized labs from Excel or CSV"
          >
            {isImporting ? "Importing..." : "Import Spreadsheet"}
          </button>
          <button
            type="button"
            className="spreadsheet-btn"
            onClick={handleDownloadRoomTemplate}
            title="Download classroom template CSV"
          >
            Template
          </button>
          <button
            type="button"
            className="spreadsheet-btn"
            onClick={handleExportRoomsCSV}
            title="Export current classrooms (including UI edits) to CSV"
          >
            Export CSV
          </button>
          <button
            type="button"
            className="spreadsheet-btn spreadsheet-btn--primary"
            onClick={() => setIsAddingRoom((prev) => !prev)}
          >
            {isAddingRoom ? "Close Room Form" : "+ Add Classroom"}
          </button>
        </div>
      </div>
      <p className="auto-gen-room-capacity-note">
        Live status is calculated from the timetable using Ghana time; it does not represent
        sensor-confirmed physical occupancy.
      </p>

      {/* Inline Add Room Form */}
      {isAddingRoom && (
        <form className="spreadsheet-quick-add-card" onSubmit={handleAddRoom} style={{ marginBottom: "18px" }}>
          <div className="quick-add-title">Create New Classroom / Specialized Lab</div>
          <div className="quick-add-grid">
            <div>
              <label>Room Name / Code *</label>
              <input
                type="text"
                placeholder="e.g. L14 or Robotics Lab 2"
                value={newRoomDraft.code}
                onChange={(e) => setNewRoomDraft((p) => ({ ...p, code: e.target.value }))}
                required
              />
            </div>
            <div>
              <label>Building</label>
              <input
                type="text"
                placeholder="e.g. Lecture Block"
                value={newRoomDraft.building}
                onChange={(e) => setNewRoomDraft((p) => ({ ...p, building: e.target.value }))}
              />
            </div>
            <div>
              <label>Size (Capacity) *</label>
              <input
                type="number"
                min={1}
                max={1000}
                value={newRoomDraft.capacity}
                onChange={(e) =>
                  setNewRoomDraft((p) => ({ ...p, capacity: Number(e.target.value) }))
                }
                required
              />
            </div>
            <div>
              <label>Room Type</label>
              <select
                value={newRoomDraft.type}
                onChange={(e) => {
                  const nextType = e.target.value as RoomFacility["type"];
                  setNewRoomDraft((p) => ({
                    ...p,
                    type: nextType,
                    specialized: nextType === "Lab" ? true : p.specialized,
                    assignmentCategory:
                      nextType === "Lab" ? "Specialized" : p.assignmentCategory,
                  }));
                }}
              >
                {ROOM_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label>Assignment Category</label>
              <select
                value={newRoomDraft.assignmentCategory ?? "General-purpose"}
                onChange={(e) =>
                  setNewRoomDraft((p) => ({
                    ...p,
                    assignmentCategory: e.target
                      .value as RoomFacility["assignmentCategory"],
                    specialized: e.target.value === "Specialized",
                    allowGeneralUse:
                      e.target.value === "Specialized" ? p.allowGeneralUse : false,
                  }))
                }
              >
                <option value="General-purpose">General-purpose classroom</option>
                <option value="Specialized">Specialized classroom</option>
              </select>
            </div>
            {newRoomDraft.assignmentCategory === "Specialized" && (
              <div>
                <label>Specialized For (Purpose)</label>
                <input
                  type="text"
                  placeholder="e.g. Robotics, Biomedical, Computing"
                  value={newRoomDraft.specializedFor || ""}
                  onChange={(e) =>
                    setNewRoomDraft((p) => ({ ...p, specializedFor: e.target.value }))
                  }
                />
              </div>
            )}
            {newRoomDraft.assignmentCategory === "Specialized" && (
              <div>
                <label>Allow General Academic Use?</label>
                <select
                  value={newRoomDraft.allowGeneralUse ? "Yes" : "No"}
                  onChange={(e) =>
                    setNewRoomDraft((p) => ({
                      ...p,
                      allowGeneralUse: e.target.value === "Yes",
                    }))
                  }
                >
                  <option value="No">No</option>
                  <option value="Yes">Yes</option>
                </select>
              </div>
            )}
            <div>
              <label>Student Leisure Access</label>
              <select
                value={isRoomOpenForStudentLeisure(newRoomDraft) ? "Open" : "Restricted"}
                onChange={(e) =>
                  setNewRoomDraft((p) => ({
                    ...p,
                    studentLeisureAccess: e.target.value as RoomFacility["studentLeisureAccess"],
                  }))
                }
              >
                <option value="Open">Open to students</option>
                <option value="Restricted">Restricted — no leisure or independent study</option>
              </select>
            </div>
            <div>
              <label>Room Condition</label>
              <select
                value={newRoomDraft.status === "Maintenance" ? "Maintenance" : "Operational"}
                onChange={(e) =>
                  setNewRoomDraft((p) => ({
                    ...p,
                    status: e.target.value === "Maintenance" ? "Maintenance" : "Available",
                  }))
                }
              >
                <option value="Operational">Operational</option>
                <option value="Maintenance">Maintenance</option>
              </select>
            </div>
            <div>
              <label>Features &amp; Equipment</label>
              <input
                type="text"
                placeholder="e.g. Projector, AC, Whiteboard"
                value={newRoomDraft.features}
                onChange={(e) => setNewRoomDraft((p) => ({ ...p, features: e.target.value }))}
              />
            </div>
          </div>
          <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end", marginTop: "12px" }}>
            <button
              type="button"
              className="spreadsheet-btn"
              onClick={() => setIsAddingRoom(false)}
            >
              Cancel
            </button>
            <button type="submit" className="spreadsheet-btn spreadsheet-btn--primary">
              Save Classroom
            </button>
          </div>
        </form>
      )}

      {/* Room Grid with Inline Edit & Delete */}
      <div className="room-grid">
        {filteredRooms.map((room) => {
          const isEditing = editingRoomCode === room.code && editDraft;
          const isSpecialized = room.specialized ?? (room.type === "Lab" || Boolean(room.specializedFor));
          const roomEvents = events
            .filter(
              (ev) =>
                !ev.onlineMeeting &&
                ev.room === room.code &&
                ev.semester === activeSemesterNum,
            )
            .sort((a, b) => a.day - b.day || a.start - b.start);

          const liveEvent = roomEvents.find((event) =>
            isScheduleEventInProgress(event, nowTick, timingGrid),
          );
          const roomStatus = isEditing
            ? isEditing.status === "Maintenance"
              ? "Under maintenance"
              : liveEvent
                ? "In session"
                : "Available"
            : roomStatuses.get(room.code) ?? "Available";
          return (
            <article key={room.code}>
              {isEditing ? (
                <div style={{ display: "grid", gap: "10px" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <strong style={{ fontSize: "12px", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                      Edit Room
                    </strong>
                    <div style={{ display: "flex", gap: "6px" }}>
                      <button
                        type="button"
                        className="spreadsheet-btn"
                        style={{ padding: "3px 8px", fontSize: "11px" }}
                        onClick={() => {
                          setEditingRoomCode(null);
                          setEditDraft(null);
                        }}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="spreadsheet-btn spreadsheet-btn--primary"
                        style={{ padding: "3px 10px", fontSize: "11px" }}
                        onClick={handleSaveEdit}
                      >
                        Save
                      </button>
                    </div>
                  </div>
                  <label style={{ display: "grid", gap: "3px", fontSize: "11px", fontWeight: 600 }}>
                    Room Name / Code
                    <input
                      type="text"
                      className="table-cell-input"
                      value={editDraft.code}
                      onChange={(e) => setEditDraft({ ...editDraft, code: e.target.value })}
                    />
                  </label>
                  <label style={{ display: "grid", gap: "3px", fontSize: "11px", fontWeight: 600 }}>
                    Building
                    <input
                      type="text"
                      className="table-cell-input"
                      value={editDraft.building}
                      onChange={(e) => setEditDraft({ ...editDraft, building: e.target.value })}
                    />
                  </label>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                    <label style={{ display: "grid", gap: "3px", fontSize: "11px", fontWeight: 600 }}>
                      Size (Seats)
                      <input
                        type="number"
                        min={1}
                        className="table-cell-input"
                        value={editDraft.capacity}
                        onChange={(e) =>
                          setEditDraft({ ...editDraft, capacity: Number(e.target.value) })
                        }
                      />
                    </label>
                    <label style={{ display: "grid", gap: "3px", fontSize: "11px", fontWeight: 600 }}>
                      Type
                      <select
                        className="table-cell-input"
                        value={editDraft.type}
                        onChange={(e) =>
                          setEditDraft({
                            ...editDraft,
                            type: e.target.value as RoomFacility["type"],
                          })
                        }
                      >
                        {ROOM_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                    <label style={{ display: "grid", gap: "3px", fontSize: "11px", fontWeight: 600 }}>
                      Assignment Category
                      <select
                        className="table-cell-input"
                        value={editDraft.assignmentCategory ?? "General-purpose"}
                        onChange={(e) =>
                          setEditDraft({
                            ...editDraft,
                            assignmentCategory: e.target
                              .value as RoomFacility["assignmentCategory"],
                            specialized: e.target.value === "Specialized",
                            allowGeneralUse:
                              e.target.value === "Specialized"
                                ? editDraft.allowGeneralUse
                                : false,
                          })
                        }
                      >
                        <option value="General-purpose">General-purpose</option>
                        <option value="Specialized">Specialized</option>
                      </select>
                    </label>
                    <label style={{ display: "grid", gap: "3px", fontSize: "11px", fontWeight: 600 }}>
                      Room Condition
                      <select
                        className="table-cell-input"
                        value={editDraft.status === "Maintenance" ? "Maintenance" : "Operational"}
                        onChange={(e) =>
                          setEditDraft({
                            ...editDraft,
                            status: e.target.value === "Maintenance" ? "Maintenance" : "Available",
                          })
                        }
                      >
                        <option value="Operational">Operational</option>
                        <option value="Maintenance">Maintenance</option>
                      </select>
                    </label>
                  </div>
                  <label style={{ display: "grid", gap: "3px", fontSize: "11px", fontWeight: 600 }}>
                    Live Status
                    <output
                      className="table-cell-input"
                      style={{ display: "block", cursor: "default" }}
                    >
                      {roomStatus}
                    </output>
                  </label>
                  <label style={{ display: "grid", gap: "3px", fontSize: "11px", fontWeight: 600 }}>
                    Student Leisure Access
                    <select
                      className="table-cell-input"
                      value={isRoomOpenForStudentLeisure(editDraft) ? "Open" : "Restricted"}
                      onChange={(e) =>
                        setEditDraft({
                          ...editDraft,
                          studentLeisureAccess:
                            e.target.value as RoomFacility["studentLeisureAccess"],
                        })
                      }
                    >
                      <option value="Open">Open to students</option>
                      <option value="Restricted">Restricted</option>
                    </select>
                  </label>
                  {editDraft.assignmentCategory === "Specialized" && (
                    <label style={{ display: "grid", gap: "3px", fontSize: "11px", fontWeight: 600 }}>
                      Specialized For
                      <input
                        type="text"
                        className="table-cell-input"
                        placeholder="e.g. Robotics, Computing"
                        value={editDraft.specializedFor || ""}
                        onChange={(e) =>
                          setEditDraft({ ...editDraft, specializedFor: e.target.value })
                        }
                      />
                    </label>
                  )}
                  {editDraft.assignmentCategory === "Specialized" && (
                    <label style={{ display: "grid", gap: "3px", fontSize: "11px", fontWeight: 600 }}>
                      Allow General Academic Use
                      <select
                        className="table-cell-input"
                        value={editDraft.allowGeneralUse ? "Yes" : "No"}
                        onChange={(e) =>
                          setEditDraft({
                            ...editDraft,
                            allowGeneralUse: e.target.value === "Yes",
                          })
                        }
                      >
                        <option value="No">No</option>
                        <option value="Yes">Yes</option>
                      </select>
                    </label>
                  )}
                  <label style={{ display: "grid", gap: "3px", fontSize: "11px", fontWeight: 600 }}>
                    Features
                    <input
                      type="text"
                      className="table-cell-input"
                      value={editDraft.features}
                      onChange={(e) => setEditDraft({ ...editDraft, features: e.target.value })}
                    />
                  </label>
                </div>
              ) : (
                <>
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "6px",
                    }}
                  >
                    <span style={{ fontSize: "12px", fontWeight: 700, color: "#666" }}>
                      {room.type}
                      {isSpecialized && (
                        <span
                          style={{
                            marginLeft: "6px",
                            padding: "1px 6px",
                            borderRadius: "4px",
                            background: "#111",
                            color: "#fff",
                            fontSize: "10px",
                            fontWeight: 600,
                          }}
                        >
                          Specialized
                        </span>
                      )}
                    </span>
                    <span
                      className={
                        roomStatus === "Under maintenance"
                          ? "room-state warning"
                          : roomStatus === "Available"
                            ? "room-state available"
                            : "room-state"
                      }
                      style={{
                        padding: "2px 8px",
                        borderRadius: "4px",
                        fontSize: "11px",
                        fontWeight: 600,
                        background:
                          roomStatus === "Available"
                            ? "#e6f4ea"
                            : roomStatus === "Under maintenance"
                              ? "#feefe3"
                              : "#f1f3f4",
                        color:
                          roomStatus === "Available"
                            ? "#137333"
                            : roomStatus === "Under maintenance"
                              ? "#b06000"
                              : "#333",
                      }}
                    >
                      {roomStatus}
                    </span>
                  </div>
                  <h3>{room.code}</h3>
                  <p>{room.building}</p>
                  <dl>
                    <div>
                      <dt>Size</dt>
                      <dd>{room.capacity} seats</dd>
                    </div>
                    {isSpecialized && (
                      <div>
                        <dt>Specialized For</dt>
                        <dd>{room.specializedFor || `${room.type} sessions`}</dd>
                      </div>
                    )}
                    <div>
                      <dt>Assignment Category</dt>
                      <dd>
                        {room.assignmentCategory ??
                          (isSpecialized ? "Specialized" : "General-purpose")}
                      </dd>
                    </div>
                    {room.assignmentCategory === "Specialized" && (
                      <div>
                        <dt>General Academic Use</dt>
                        <dd>{room.allowGeneralUse ? "Enabled" : "Disabled"}</dd>
                      </div>
                    )}
                    <div>
                      <dt>Student Leisure Access</dt>
                      <dd>
                        {isRoomOpenForStudentLeisure(room) ? "Open to students" : "Restricted"}
                      </dd>
                    </div>
                    <div>
                      <dt>Features</dt>
                      <dd>{room.features}</dd>
                    </div>
                  </dl>

                  {liveEvent ? (
                    <div
                      style={{
                        marginTop: "10px",
                        padding: "8px 10px",
                        borderRadius: "8px",
                        background: "#f0fdf4",
                        border: "1px solid #bbf7d0",
                        fontSize: "11.5px",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          marginBottom: "2px",
                        }}
                      >
                        <strong style={{ color: "#166534", fontSize: "10.5px" }}>
                          IN USE NOW · {formatEventRange(liveEvent)}
                        </strong>
                        <span
                          style={{
                            fontSize: "10px",
                            fontWeight: 700,
                            padding: "1px 6px",
                            borderRadius: "999px",
                            background: "#166534",
                            color: "#fff",
                          }}
                        >
                          Level {liveEvent.level}
                        </span>
                      </div>
                      <div style={{ fontWeight: 600, color: "#111" }}>
                        {liveEvent.code} — {liveEvent.title}
                      </div>
                      <div style={{ color: "#4b5563", fontSize: "11px" }}>
                        {getEventMajorsLabel(liveEvent)}
                        {liveEvent.cohort && liveEvent.cohort !== "Both"
                          ? ` · ${liveEvent.cohort}`
                          : ""}
                        {liveEvent.person ? ` · ${liveEvent.person}` : ""}
                      </div>
                    </div>
                  ) : roomEvents.length > 0 ? (
                    <div
                      style={{
                        marginTop: "10px",
                        padding: "8px 10px",
                        borderRadius: "8px",
                        background: "#f8fafc",
                        border: "1px solid #e2e8f0",
                        fontSize: "11px",
                        display: "grid",
                        gap: "4px",
                      }}
                    >
                      <strong style={{ fontSize: "10.5px", color: "#475569" }}>
                        Scheduled in {currentSemester} ({roomEvents.length})
                      </strong>
                      {roomEvents.slice(0, 3).map((ev) => (
                        <div
                          key={ev.id}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            gap: "6px",
                            color: "#1e293b",
                          }}
                        >
                          <span style={{ fontWeight: 600 }}>
                            {ev.code} · L
                            {(ev.levels?.length ? ev.levels : [ev.level]).join(", ")} (
                            {getEventMajorsLabel(ev)})
                          </span>
                          <span style={{ color: "#64748b", whiteSpace: "nowrap" }}>
                            {DAY_SHORT[ev.day] || ""} {formatEventRange(ev)}
                          </span>
                        </div>
                      ))}
                      {roomEvents.length > 3 && (
                        <span style={{ color: "#64748b", fontSize: "10.5px" }}>
                          +{roomEvents.length - 3} more session(s)
                        </span>
                      )}
                    </div>
                  ) : (
                    <div
                      style={{
                        marginTop: "10px",
                        fontSize: "11px",
                        color: "#94a3b8",
                      }}
                    >
                      No classes scheduled in {currentSemester}.
                    </div>
                  )}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "flex-end",
                      gap: "6px",
                      marginTop: "12px",
                      paddingTop: "10px",
                      borderTop: "1px solid #f0f0f0",
                    }}
                  >
                    <button
                      type="button"
                      className="spreadsheet-btn"
                      style={{ padding: "4px 10px", fontSize: "11.5px" }}
                      onClick={() => handleStartEdit(room)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="spreadsheet-btn spreadsheet-btn--danger"
                      style={{ padding: "4px 10px", fontSize: "11.5px" }}
                      onClick={() => handleDeleteRoom(room.code)}
                    >
                      Delete
                    </button>
                  </div>
                </>
              )}
            </article>
          );
        })}
      </div>

      {filteredRooms.length === 0 && (
        <div style={{ textAlign: "center", padding: "32px", color: "var(--muted)" }}>
          No classrooms match your filter. Click <strong>+ Add Classroom</strong> or{" "}
          <strong>Import Spreadsheet</strong> to add rooms.
        </div>
      )}
      {pendingImport &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Classroom import preview"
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
              <h3 style={{ marginTop: 0 }}>Preview classroom import</h3>
              <p style={{ color: "#475569", fontSize: "13px" }}>
                {pendingImport.fileName}: {pendingImport.result.addedCount} new classrooms and{" "}
                {pendingImport.result.updatedCount} updates. Existing records are updated only after
                confirmation.
              </p>
              <div style={{ overflowX: "auto", border: "1px solid #e2e8f0", borderRadius: "8px" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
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
      {pendingRoomDelete && (
        <ActionConfirmModal
          title="Delete classroom?"
          description={
            <p>
              {events.filter((event) => !event.onlineMeeting && event.room === pendingRoomDelete)
                .length > 0
                ? `"${pendingRoomDelete}" has ${events.filter((event) => !event.onlineMeeting && event.room === pendingRoomDelete).length} scheduled class(es). They will be moved to a free suitable classroom where possible; unmatched classes will be left without a room.`
                : `This permanently deletes classroom "${pendingRoomDelete}" from the room list.`}
            </p>
          }
          confirmationText={pendingRoomDelete}
          confirmLabel="Delete classroom"
          onCancel={() => setPendingRoomDelete(null)}
          onConfirm={() => {
            const roomCode = pendingRoomDelete;
            setPendingRoomDelete(null);
            confirmDeleteRoom(roomCode);
          }}
        />
      )}
    </div>
  );
}
