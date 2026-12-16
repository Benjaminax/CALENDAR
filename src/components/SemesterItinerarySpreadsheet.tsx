import React, { useState, useRef } from "react";
import type { UpcomingEventItem } from "../App";
import { downloadCSV, readSpreadsheetFile } from "../lib/csvSpreadsheetUtils";
import ActionConfirmModal from "./ActionConfirmModal";

interface SemesterItinerarySpreadsheetProps {
  upcomingEvents: UpcomingEventItem[];
  setUpcomingEvents: React.Dispatch<React.SetStateAction<UpcomingEventItem[]>>;
  academicYear: string;
  currentSemester: "Semester 1" | "Semester 2";
  onNotify: (message: string, type: "success" | "error" | "info") => void;
}

const defaultInstitutionalEvents: UpcomingEventItem[] = [
  {
    id: "inst-1",
    name: "Independence Day",
    date: "06 Mar 2026",
    day: "Friday",
    category: "Holiday",
    description: "Statutory Public Holiday. Lectures and academic activities are suspended.",
  },
  {
    id: "inst-2",
    name: "Mid-Semester Examinations",
    date: "16 Mar 2026 - 20 Mar 2026",
    day: "Mon - Fri",
    category: "Exams",
    description: "Continuous assessment period across all academic departments.",
  },
  {
    id: "inst-3",
    name: "Mid-Semester Break",
    date: "23 Mar 2026 - 27 Mar 2026",
    day: "Mon - Fri",
    category: "Milestone",
    description: "Academic recess for faculty and undergraduate students.",
  },
  {
    id: "inst-4",
    name: "Eid al-Fitr",
    date: "31 Mar 2026",
    day: "Tuesday",
    category: "Holiday",
    description: "Statutory Religious Holiday. University offices closed.",
  },
  {
    id: "inst-5",
    name: "Faculty & Student Research Showcase",
    date: "10 Apr 2026",
    day: "Friday",
    category: "Academic",
    description: "Interdisciplinary project exhibitions and technology demonstrations.",
  },
  {
    id: "inst-6",
    name: "Good Friday",
    date: "18 Apr 2026",
    day: "Friday",
    category: "Holiday",
    description: "Statutory Public Holiday.",
  },
  {
    id: "inst-7",
    name: "Easter Monday",
    date: "21 Apr 2026",
    day: "Monday",
    category: "Holiday",
    description: "Statutory Public Holiday.",
  },
  {
    id: "inst-8",
    name: "Workers' Day (May Day)",
    date: "01 May 2026",
    day: "Friday",
    category: "Holiday",
    description: "Statutory Public Holiday.",
  },
  {
    id: "inst-9",
    name: "African Union Day",
    date: "25 May 2026",
    day: "Monday",
    category: "Holiday",
    description: "Statutory Public Holiday.",
  },
  {
    id: "inst-10",
    name: "End-of-Semester Examinations",
    date: "18 May 2026 - 29 May 2026",
    day: "Mon - Fri",
    category: "Exams",
    description: "Main semester examination session across all lecture halls.",
  },
];

export default function SemesterItinerarySpreadsheet({
  upcomingEvents,
  setUpcomingEvents,
  academicYear,
  currentSemester,
  onNotify,
}: SemesterItinerarySpreadsheetProps) {
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("All");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingDeleteEvent, setPendingDeleteEvent] = useState<UpcomingEventItem | null>(null);
  const [isAddingEvent, setIsAddingEvent] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [newEventDraft, setNewEventDraft] = useState<Partial<UpcomingEventItem>>({
    name: "",
    category: "Academic",
    date: "",
    day: "Monday",
    description: "",
  });

  // Filtered events
  const filteredEvents = upcomingEvents.filter((ev) => {
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      ev.name.toLowerCase().includes(q) ||
      ev.date.toLowerCase().includes(q) ||
      (ev.description && ev.description.toLowerCase().includes(q));

    const matchesCategory =
      categoryFilter === "All" || ev.category === categoryFilter;

    return matchesSearch && matchesCategory;
  });

  // Handle cell edit
  const handleCellChange = (
    id: string,
    field: keyof UpcomingEventItem,
    value: string,
  ) => {
    setUpcomingEvents((prev) =>
      prev.map((item) => (item.id === id ? { ...item, [field]: value } : item)),
    );
  };

  // Delete event
  const handleDeleteEvent = (id: string, name: string) => {
    setUpcomingEvents((prev) => prev.filter((item) => item.id !== id));
    onNotify(`Event "${name}" removed from semester itinerary.`, "info");
  };

  const requestDeleteEvent = (item: UpcomingEventItem) => setPendingDeleteEvent(item);

  // Save new event
  const handleSaveNewEvent = () => {
    if (!newEventDraft.name?.trim() || !newEventDraft.date?.trim()) {
      onNotify("Event Name and Date are required.", "error");
      return;
    }

    const newEvent: UpcomingEventItem = {
      id: `evt-${Date.now()}`,
      name: newEventDraft.name.trim(),
      category: (newEventDraft.category as UpcomingEventItem["category"]) || "Academic",
      date: newEventDraft.date.trim(),
      day: newEventDraft.day?.trim() || "Day",
      description: newEventDraft.description?.trim() || "",
    };

    setUpcomingEvents((prev) => [...prev, newEvent]);
    setIsAddingEvent(false);
    setNewEventDraft({
      name: "",
      category: "Academic",
      date: "",
      day: "Monday",
      description: "",
    });
    onNotify(`Event "${newEvent.name}" added to semester itinerary.`, "success");
  };

  // Pre-fill statutory holidays & university milestones
  const handlePreFillHolidays = () => {
    setUpcomingEvents((prev) => {
      const existingNames = new Set(prev.map((e) => e.name.toLowerCase()));
      const toAdd = defaultInstitutionalEvents.filter(
        (e) => !existingNames.has(e.name.toLowerCase()),
      );
      if (toAdd.length === 0) {
        onNotify("All standard statutory events and milestones are already present.", "info");
        return prev;
      }
      onNotify(`Added ${toAdd.length} statutory holidays & milestones to itinerary.`, "success");
      return [...prev, ...toAdd];
    });
  };

  // Template download
  const handleDownloadTemplate = () => {
    downloadCSV(
      "semester_itinerary_template.csv",
      ["Event Name", "Category", "Date / Date Range", "Day of Week", "Description / Notes"],
      [
        ["Independence Day", "Holiday", "06 Mar 2026", "Friday", "Statutory Public Holiday"],
        ["Mid-Semester Examinations", "Exams", "16 Mar 2026 - 20 Mar 2026", "Mon - Fri", "Assessment week"],
        ["Mid-Semester Break", "Milestone", "23 Mar 2026 - 27 Mar 2026", "Mon - Fri", "Recess"],
        ["Good Friday", "Holiday", "18 Apr 2026", "Friday", "Statutory Public Holiday"],
      ],
    );
  };

  // Export CSV
  const handleExportCSV = () => {
    downloadCSV(
      `semester_itinerary_${currentSemester.replace(/\s+/g, "_")}_${academicYear.replace(/\//g, "-")}.csv`,
      ["Event Name", "Category", "Date / Date Range", "Day of Week", "Description / Notes"],
      upcomingEvents.map((ev) => [
        ev.name,
        ev.category,
        ev.date,
        ev.day,
        ev.description || "",
      ]),
    );
  };

  // Upload Spreadsheet
  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setIsImporting(true);
    try {
      const rows = await readSpreadsheetFile(file);

      if (rows.length < 2) {
        throw new Error("Spreadsheet must contain a header row and data rows.");
      }

      const headers = rows[0].map((h) => h.toLowerCase().trim());
      const nameIdx = headers.findIndex((h) => h.includes("name") || h.includes("title") || h.includes("event"));
      const catIdx = headers.findIndex((h) => h.includes("category") || h.includes("type"));
      const dateIdx = headers.findIndex((h) => h.includes("date"));
      const dayIdx = headers.findIndex((h) => h.includes("day"));
      const descIdx = headers.findIndex((h) => h.includes("desc") || h.includes("note"));

      if (nameIdx === -1 || dateIdx === -1) {
        throw new Error('Spreadsheet must include "Event Name" and "Date" columns.');
      }

      const newEvents: UpcomingEventItem[] = [];
      for (let i = 1; i < rows.length; i++) {
        const row = rows[i];
        const name = row[nameIdx]?.trim();
        const date = row[dateIdx]?.trim();
        if (!name || !date) continue;

        let category: UpcomingEventItem["category"] = "Academic";
        if (catIdx !== -1 && row[catIdx]) {
          const rawCat = row[catIdx].toLowerCase();
          if (rawCat.includes("holiday")) category = "Holiday";
          else if (rawCat.includes("exam")) category = "Exams";
          else if (rawCat.includes("break") || rawCat.includes("milestone")) category = "Milestone";
          else if (rawCat.includes("career")) category = "Career";
        }

        const day = dayIdx !== -1 && row[dayIdx] ? row[dayIdx] : "Schedule";
        const description = descIdx !== -1 && row[descIdx] ? row[descIdx] : "";

        newEvents.push({
          id: `evt-import-${Date.now()}-${i}`,
          name,
          category,
          date,
          day,
          description,
        });
      }

      if (newEvents.length === 0) {
        throw new Error("No valid event rows were found in the file.");
      }

      setUpcomingEvents((prev) => [...prev, ...newEvents]);
      onNotify(`Successfully imported ${newEvents.length} events into semester itinerary.`, "success");
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      onNotify(`Itinerary import error: ${msg}`, "error");
    } finally {
      setIsImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  return (
    <div className="semester-itinerary-spreadsheet">
      {/* Header and Toolbar */}
      <div className="course-spreadsheet-toolbar">
        <div className="toolbar-left">
          <div className="spreadsheet-search-wrap">
            <input
              type="search"
              placeholder="Filter events, breaks, holidays..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="spreadsheet-search-input"
            />
          </div>

          <div className="spreadsheet-level-filter">
            <span className="filter-label">Category:</span>
            {["All", "Holiday", "Exams", "Milestone", "Academic"].map((cat) => (
              <button
                key={cat}
                type="button"
                className={`level-pill-btn ${categoryFilter === cat ? "is-active" : ""}`}
                onClick={() => setCategoryFilter(cat)}
              >
                {cat === "All" ? "All Categories" : cat}
              </button>
            ))}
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
            onClick={handlePreFillHolidays}
            title="Pre-fill statutory holidays & university milestones"
          >
            Pre-Fill Statutory Holidays
          </button>

          <button
            type="button"
            className="spreadsheet-btn"
            onClick={handleDownloadTemplate}
            title="Download CSV spreadsheet template"
          >
            Download Template
          </button>

          <button
            type="button"
            className="spreadsheet-btn"
            onClick={() => fileInputRef.current?.click()}
            disabled={isImporting}
            title="Upload CSV or Excel itinerary spreadsheet"
          >
            {isImporting ? "Importing..." : "Upload Spreadsheet"}
          </button>

          <button
            type="button"
            className="spreadsheet-btn"
            onClick={handleExportCSV}
            title="Export itinerary to CSV"
          >
            Export CSV
          </button>

          <button
            type="button"
            className="spreadsheet-btn spreadsheet-btn--primary"
            onClick={() => setIsAddingEvent((prev) => !prev)}
          >
            {isAddingEvent ? "Close Form" : "+ Add Event"}
          </button>
        </div>
      </div>

      {/* Quick Add Event Form */}
      {isAddingEvent && (
        <div className="spreadsheet-quick-add-card">
          <div className="quick-add-title">Add Academic Event / Holiday Row</div>
          <div className="quick-add-grid" style={{ gridTemplateColumns: "1.5fr 1fr 1fr 1fr 2fr auto" }}>
            <div>
              <label>Event / Milestone Name *</label>
              <input
                type="text"
                placeholder="e.g. Mid-Semester Break"
                value={newEventDraft.name || ""}
                onChange={(e) => setNewEventDraft((p) => ({ ...p, name: e.target.value }))}
                maxLength={90}
              />
            </div>
            <div>
              <label>Category</label>
              <select
                value={newEventDraft.category || "Academic"}
                onChange={(e) =>
                  setNewEventDraft((p) => ({
                    ...p,
                    category: e.target.value as UpcomingEventItem["category"],
                  }))
                }
              >
                <option value="Holiday">Statutory Holiday</option>
                <option value="Exams">Examinations</option>
                <option value="Milestone">Break / Recess</option>
                <option value="Academic">Academic Deadline</option>
                <option value="Career">Career & Fair</option>
              </select>
            </div>
            <div>
              <label>Date or Date Range *</label>
              <input
                type="text"
                placeholder="e.g. 16 Mar 2026 - 20 Mar 2026"
                value={newEventDraft.date || ""}
                onChange={(e) => setNewEventDraft((p) => ({ ...p, date: e.target.value }))}
              />
            </div>
            <div>
              <label>Day / Days</label>
              <input
                type="text"
                placeholder="e.g. Mon - Fri or Friday"
                value={newEventDraft.day || ""}
                onChange={(e) => setNewEventDraft((p) => ({ ...p, day: e.target.value }))}
              />
            </div>
            <div>
              <label>Notes / Description</label>
              <input
                type="text"
                placeholder="e.g. University lectures suspended"
                value={newEventDraft.description || ""}
                onChange={(e) => setNewEventDraft((p) => ({ ...p, description: e.target.value }))}
              />
            </div>
            <div style={{ display: "flex", alignItems: "flex-end", gap: "8px" }}>
              <button
                type="button"
                className="spreadsheet-btn spreadsheet-btn--primary"
                onClick={handleSaveNewEvent}
              >
                Save Event
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Spreadsheet Table */}
      <div className="spreadsheet-table-container">
        <table className="spreadsheet-grid-table">
          <thead>
            <tr>
              <th style={{ minWidth: "220px" }}>Event / Holiday Name</th>
              <th style={{ width: "140px" }}>Category</th>
              <th style={{ width: "190px" }}>Date / Date Range</th>
              <th style={{ width: "110px" }}>Day</th>
              <th style={{ minWidth: "240px" }}>Description / Academic Impact</th>
              <th style={{ width: "80px", textAlign: "center" }}>Remove</th>
            </tr>
          </thead>
          <tbody>
            {filteredEvents.length > 0 ? (
              filteredEvents.map((item) => {
                const isEditing = editingId === item.id;
                return (
                  <tr key={item.id} className={isEditing ? "row-is-editing" : ""}>
                    {/* Event Name */}
                    <td className="cell-name">
                      {isEditing ? (
                        <input
                          type="text"
                          value={item.name}
                          onChange={(e) => handleCellChange(item.id, "name", e.target.value)}
                          className="table-cell-input"
                        />
                      ) : (
                        <span
                          className="editable-cell-span"
                          onClick={() => setEditingId(item.id)}
                          title="Click to edit event name"
                        >
                          <strong>{item.name}</strong>
                        </span>
                      )}
                    </td>

                    {/* Category */}
                    <td className="cell-dept">
                      {isEditing ? (
                        <select
                          value={item.category}
                          onChange={(e) =>
                            handleCellChange(item.id, "category", e.target.value)
                          }
                          className="table-cell-select"
                        >
                          <option value="Holiday">Statutory Holiday</option>
                          <option value="Exams">Examinations</option>
                          <option value="Milestone">Break / Recess</option>
                          <option value="Academic">Academic Deadline</option>
                          <option value="Career">Career & Fair</option>
                        </select>
                      ) : (
                        <span
                          className={`itinerary-category-badge cat-${item.category.toLowerCase()}`}
                          onClick={() => setEditingId(item.id)}
                        >
                          {item.category === "Holiday"
                            ? "Public Holiday"
                            : item.category === "Milestone"
                              ? "Academic Break"
                              : item.category}
                        </span>
                      )}
                    </td>

                    {/* Date */}
                    <td className="cell-date">
                      {isEditing ? (
                        <input
                          type="text"
                          value={item.date}
                          onChange={(e) => handleCellChange(item.id, "date", e.target.value)}
                          className="table-cell-input"
                        />
                      ) : (
                        <span onClick={() => setEditingId(item.id)} className="editable-cell-span">
                          {item.date}
                        </span>
                      )}
                    </td>

                    {/* Day */}
                    <td className="cell-day">
                      {isEditing ? (
                        <input
                          type="text"
                          value={item.day}
                          onChange={(e) => handleCellChange(item.id, "day", e.target.value)}
                          className="table-cell-input"
                        />
                      ) : (
                        <span onClick={() => setEditingId(item.id)}>{item.day}</span>
                      )}
                    </td>

                    {/* Description */}
                    <td className="cell-desc">
                      {isEditing ? (
                        <input
                          type="text"
                          value={item.description || ""}
                          onChange={(e) =>
                            handleCellChange(item.id, "description", e.target.value)
                          }
                          className="table-cell-input"
                        />
                      ) : (
                        <span
                          onClick={() => setEditingId(item.id)}
                          className="editable-cell-span text-muted"
                        >
                          {item.description || "—"}
                        </span>
                      )}
                    </td>

                    {/* Remove */}
                    <td className="cell-actions" style={{ textAlign: "center" }}>
                      <button
                        type="button"
                        className="spreadsheet-delete-btn"
                        onClick={() => requestDeleteEvent(item)}
                        title={`Remove event ${item.name}`}
                        aria-label={`Remove event ${item.name}`}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={6} className="empty-spreadsheet-msg">
                  No events found in semester itinerary. You can pre-fill statutory holidays or
                  upload a spreadsheet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="spreadsheet-footer-bar">
        <span>
          Showing <strong>{filteredEvents.length}</strong> of{" "}
          <strong>{upcomingEvents.length}</strong> itinerary entries for {currentSemester} ·{" "}
          {academicYear}.
        </span>
        <span style={{ color: "#666", fontSize: "11.5px" }}>
          All entries immediately reflect in student and lecturer portals under Upcoming Events.
        </span>
      </div>
      {pendingDeleteEvent && (
        <ActionConfirmModal
          title="Remove itinerary event?"
          description={
            <p>
              Remove <strong>{pendingDeleteEvent.name}</strong> from this semester's itinerary?
              This also removes it from student and lecturer portals.
            </p>
          }
          confirmationText={pendingDeleteEvent.name}
          confirmLabel="Remove event"
          onCancel={() => setPendingDeleteEvent(null)}
          onConfirm={() => {
            const event = pendingDeleteEvent;
            setPendingDeleteEvent(null);
            handleDeleteEvent(event.id, event.name);
          }}
        />
      )}
    </div>
  );
}
