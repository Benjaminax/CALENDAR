import React, { useState, useMemo, useRef } from "react";
import type { RoomFacility, TimetableEvent } from "../App";
import {
  readSpreadsheetFile,
  downloadCSV,
  parseRoomsFromSpreadsheetRows,
} from "../lib/csvSpreadsheetUtils";

interface RoomFacilityManagerProps {
  rooms: RoomFacility[];
  setRooms: React.Dispatch<React.SetStateAction<RoomFacility[]>>;
  events: TimetableEvent[];
  setEvents: React.Dispatch<React.SetStateAction<TimetableEvent[]>>;
  onNotify: (message: string, type: "success" | "error" | "info") => void;
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
}

const ROOM_TYPES: RoomFacility["type"][] = ["Lecture", "Lab", "Auditorium", "Hall"];
const ROOM_STATUSES: RoomFacility["status"][] = ["Available", "In use", "Maintenance"];

export default function RoomFacilityManager({
  rooms,
  setRooms,
  events,
  setEvents,
  onNotify,
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
}: RoomFacilityManagerProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [filterType, setFilterType] = useState<string>("All");
  const [filterStatus, setFilterStatus] = useState<string>("All");
  const [isAddingRoom, setIsAddingRoom] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [editingRoomCode, setEditingRoomCode] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<RoomFacility | null>(null);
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
      const matchesStatus = filterStatus === "All" || r.status === filterStatus;
      return matchesSearch && matchesType && matchesStatus;
    });
  }, [rooms, searchQuery, filterType, filterStatus]);

  const handleImportRooms = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsImporting(true);
    try {
      const rows = await readSpreadsheetFile(file);
      const res = parseRoomsFromSpreadsheetRows(rows, rooms);
      setRooms(res.mergedRooms);
      onNotify(
        `Processed ${file.name}: ${res.addedCount} rooms added, ${res.updatedCount} updated (${res.mergedRooms.length} total).`,
        "success",
      );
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
        [
          "Computer Lab 1",
          "Computing Centre",
          50,
          "Lab",
          "Yes",
          "Computing & Programming",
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
      features: editDraft.features.trim() || "Standard classroom setup",
    };

    setRooms((prev) => prev.map((r) => (r.code === editingRoomCode ? updatedRoom : r)));

    if (newCode !== editingRoomCode) {
      setEvents((prev) =>
        prev.map((ev) => (ev.room === editingRoomCode ? { ...ev, room: newCode } : ev)),
      );
    }

    setEditingRoomCode(null);
    setEditDraft(null);
    onNotify(`Updated "${updatedRoom.code}" (${updatedRoom.capacity} seats).`, "success");
  };

  const handleDeleteRoom = (roomCode: string) => {
    const scheduledCount = events.filter((ev) => ev.room === roomCode).length;
    if (
      scheduledCount > 0 &&
      !window.confirm(
        `"${roomCode}" currently has ${scheduledCount} scheduled session(s). Delete this room anyway?`,
      )
    ) {
      return;
    }
    setRooms((prev) => prev.filter((r) => r.code !== roomCode));
    onNotify(`Deleted room "${roomCode}".`, "info");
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
            {ROOM_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div className="spreadsheet-actions">
          {onUndo && onRedo && (
            <>
              <button
                type="button"
                className="spreadsheet-btn"
                onClick={onUndo}
                disabled={!canUndo}
                title="Undo last room change (Ctrl+Z)"
                style={{ opacity: canUndo ? 1 : 0.45 }}
              >
                ↶ Undo
              </button>
              <button
                type="button"
                className="spreadsheet-btn"
                onClick={onRedo}
                disabled={!canRedo}
                title="Redo last undone room change (Ctrl+Y)"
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
              <label>Specialized Room?</label>
              <select
                value={newRoomDraft.specialized ? "Yes" : "No"}
                onChange={(e) =>
                  setNewRoomDraft((p) => ({
                    ...p,
                    specialized: e.target.value === "Yes",
                  }))
                }
              >
                <option value="No">No (General Purpose)</option>
                <option value="Yes">Yes (Specialized)</option>
              </select>
            </div>
            {newRoomDraft.specialized && (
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
            <div>
              <label>Status</label>
              <select
                value={newRoomDraft.status}
                onChange={(e) =>
                  setNewRoomDraft((p) => ({
                    ...p,
                    status: e.target.value as RoomFacility["status"],
                  }))
                }
              >
                {ROOM_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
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
                      Specialized?
                      <select
                        className="table-cell-input"
                        value={editDraft.specialized ? "Yes" : "No"}
                        onChange={(e) =>
                          setEditDraft({
                            ...editDraft,
                            specialized: e.target.value === "Yes",
                          })
                        }
                      >
                        <option value="No">No</option>
                        <option value="Yes">Yes</option>
                      </select>
                    </label>
                    <label style={{ display: "grid", gap: "3px", fontSize: "11px", fontWeight: 600 }}>
                      Status
                      <select
                        className="table-cell-input"
                        value={editDraft.status}
                        onChange={(e) =>
                          setEditDraft({
                            ...editDraft,
                            status: e.target.value as RoomFacility["status"],
                          })
                        }
                      >
                        {ROOM_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  {editDraft.specialized && (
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
                        room.status === "Maintenance"
                          ? "room-state warning"
                          : room.status === "Available"
                            ? "room-state available"
                            : "room-state"
                      }
                      style={{
                        padding: "2px 8px",
                        borderRadius: "4px",
                        fontSize: "11px",
                        fontWeight: 600,
                        background:
                          room.status === "Available"
                            ? "#e6f4ea"
                            : room.status === "Maintenance"
                              ? "#feefe3"
                              : "#f1f3f4",
                        color:
                          room.status === "Available"
                            ? "#137333"
                            : room.status === "Maintenance"
                              ? "#b06000"
                              : "#333",
                      }}
                    >
                      {room.status}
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
                      <dt>Features</dt>
                      <dd>{room.features}</dd>
                    </div>
                  </dl>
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
    </div>
  );
}
