import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import ActionConfirmModal from "./ActionConfirmModal";
import type { TimetableEvent, TimetableEventsSetter } from "../App";

interface AcademicRolloverModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentSemester: "Semester 1" | "Semester 2";
  setCurrentSemester: React.Dispatch<React.SetStateAction<"Semester 1" | "Semester 2">>;
  academicYear: string;
  setAcademicYear: React.Dispatch<React.SetStateAction<string>>;
  events: TimetableEvent[];
  setEvents: TimetableEventsSetter;
  cohortOneEnabled?: boolean;
  cohortTwoEnabled?: boolean;
  setCohortOneEnabled?: React.Dispatch<React.SetStateAction<boolean>>;
  setCohortTwoEnabled?: React.Dispatch<React.SetStateAction<boolean>>;
  onNotify: (message: string, type: "success" | "error" | "info") => void;
  onOpenAutoScheduler?: () => void;
}

export default function AcademicRolloverModal({
  isOpen,
  onClose,
  currentSemester,
  setCurrentSemester,
  academicYear,
  setAcademicYear,
  events,
  setEvents,
  cohortOneEnabled = true,
  cohortTwoEnabled = true,
  setCohortOneEnabled,
  setCohortTwoEnabled,
  onNotify,
  onOpenAutoScheduler,
}: AcademicRolloverModalProps) {
  const isCohort2SummerPhase =
    currentSemester === "Semester 2" && cohortTwoEnabled && !cohortOneEnabled;

  const getRecommendedRolloverType = (): "semester" | "summer_cohort2" | "year" => {
    if (currentSemester === "Semester 1") return "semester";
    if (cohortTwoEnabled && cohortOneEnabled) return "summer_cohort2";
    return "year";
  };

  const [rolloverType, setRolloverType] = useState<"semester" | "summer_cohort2" | "year">(
    getRecommendedRolloverType,
  );
  const [clearTimetable, setClearTimetable] = useState(true);
  const [confirmStep, setConfirmStep] = useState(false);
  const [typedConfirmationOpen, setTypedConfirmationOpen] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setRolloverType(getRecommendedRolloverType());
      setConfirmStep(false);
      setTypedConfirmationOpen(false);
    }
  }, [isOpen, currentSemester, cohortOneEnabled, cohortTwoEnabled]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const nextSemester: "Semester 1" | "Semester 2" =
    currentSemester === "Semester 1" ? "Semester 2" : "Semester 1";

  // Calculate next academic year
  const getNextYear = (current: string) => {
    const parts = current.split("/");
    if (parts.length === 2) {
      const start = parseInt(parts[0], 10);
      if (!isNaN(start)) {
        const nextStart = start + 1;
        const nextEnd = String((nextStart + 1) % 100).padStart(2, "0");
        return `${nextStart}/${nextEnd}`;
      }
    }
    return "2026/27";
  };

  const nextAcademicYear = getNextYear(academicYear);

  const handleExecuteRollover = () => {
    if (rolloverType === "semester") {
      // If ending Semester 2 while Cohort 2 is active (and not yet in Summer), move into Cohort 2 Summer Sem 2
      if (currentSemester === "Semester 2" && cohortTwoEnabled && cohortOneEnabled) {
        setCurrentSemester("Semester 2");
        setCohortOneEnabled?.(false);
        setCohortTwoEnabled?.(true);

        if (clearTimetable) {
          setEvents((prev) =>
            prev.filter((ev) => ev.semester === 2 && ev.cohort === "Cohort 2 (Jan)"),
          );
        }

        onNotify(
          `Semester 2 concluded for Cohort 1! Transitioned to Cohort 2 Summer (Semester 2 · ${academicYear}). After Cohort 2 completes Summer, end the term to advance to ${nextAcademicYear}.`,
          "success",
        );
      } else if (isCohort2SummerPhase) {
        // Cohort 2 finished Summer Sem 2 -> Advance to New Academic Year Semester 1
        setAcademicYear(nextAcademicYear);
        setCurrentSemester("Semester 1");
        setCohortOneEnabled?.(true);
        setCohortTwoEnabled?.(true);

        if (clearTimetable) {
          setEvents([]);
        }

        onNotify(
          `Cohort 2 Summer Semester 2 concluded! Advanced to New Academic Year ${nextAcademicYear} · Semester 1 (Cohort 1 & Cohort 2 active).`,
          "success",
        );
      } else {
        // Standard Semester 1 -> Semester 2 (or Sem 2 -> New Year when Cohort 2 is inactive)
        if (currentSemester === "Semester 2") {
          setAcademicYear(nextAcademicYear);
          setCurrentSemester("Semester 1");
          setCohortOneEnabled?.(true);
          setCohortTwoEnabled?.(cohortTwoEnabled);
        } else {
          setCurrentSemester("Semester 2");
        }

        if (clearTimetable) {
          setEvents([]);
        }

        onNotify(
          currentSemester === "Semester 2"
            ? `Semester 2 concluded! Advanced to New Academic Year ${nextAcademicYear} · Semester 1.`
            : `Semester 1 concluded! Advanced to Semester 2 (${academicYear}).`,
          "success",
        );
      }
    } else if (rolloverType === "summer_cohort2") {
      // Summer Term: Only Level 100 Cohort 2 (January Intake) remains active on Semester 2
      setCurrentSemester("Semester 2");
      setCohortOneEnabled?.(false);
      setCohortTwoEnabled?.(true);

      if (clearTimetable) {
        setEvents((prev) =>
          prev.filter((ev) => ev.semester === 2 && ev.cohort === "Cohort 2 (Jan)"),
        );
      }

      onNotify(
        `Cohort 2 Summer (Semester 2 · ${academicYear}) activated! Cohort 1 is paused for summer break and only Level 100 Cohort 2 remains active.`,
        "success",
      );
    } else {
      // End Academic Year & Rollover
      setAcademicYear(nextAcademicYear);
      setCurrentSemester("Semester 1");
      setCohortOneEnabled?.(true);
      setCohortTwoEnabled?.(true);

      if (clearTimetable) {
        setEvents([]);
      }

      onNotify(
        `Academic Year Rollover executed! New Year: ${nextAcademicYear} · Semester 1. Undergraduate (L100 -> L200 -> L300 -> L400 -> Graduated) and Masters (L500 -> L600 -> Graduated) cohorts advanced.`,
        "success",
      );
    }

    onClose();

    // Optionally prompt to auto schedule the new term
    if (onOpenAutoScheduler) {
      setTimeout(() => {
        onOpenAutoScheduler();
      }, 500);
    }
  };

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal-sheet"
        onClick={(e) => e.stopPropagation()}
        style={{ maxWidth: "680px" }}
      >
        <div className="modal-header">
          <div>
            <h3>Academic Calendar Progression & Rollover</h3>
            <span style={{ fontSize: "12px", color: "#666" }}>
              Current Term: {currentSemester} &bull; Academic Year {academicYear}
            </span>
          </div>
          <button type="button" className="modal-close" onClick={onClose}>
            &times;
          </button>
        </div>

        <div className="modal-body" style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
          {/* Option Selector */}
          <div className="rollover-type-selector">
            <button
              type="button"
              className={`rollover-tab-btn ${rolloverType === "semester" ? "is-active" : ""}`}
              onClick={() => {
                setRolloverType("semester");
                setConfirmStep(false);
              }}
            >
              <strong>End Semester &bull; Advance Term</strong>
              <span>
                {currentSemester === "Semester 1"
                  ? `Move Semester 1 → Semester 2 (${academicYear})`
                  : isCohort2SummerPhase
                    ? `Finish Cohort 2 Summer → ${nextAcademicYear} Sem 1`
                    : cohortTwoEnabled
                      ? `End Sem 2 → Cohort 2 Summer Sem 2`
                      : `End Sem 2 → ${nextAcademicYear} Sem 1`}
              </span>
            </button>

            <button
              type="button"
              className={`rollover-tab-btn ${rolloverType === "summer_cohort2" ? "is-active" : ""}`}
              onClick={() => {
                setRolloverType("summer_cohort2");
                setConfirmStep(false);
              }}
            >
              <strong>Cohort 2 Summer &bull; Sem 2</strong>
              <span>Pause Cohort 1; move Cohort 2 to Summer Sem 2</span>
            </button>

            <button
              type="button"
              className={`rollover-tab-btn ${rolloverType === "year" ? "is-active" : ""}`}
              onClick={() => {
                setRolloverType("year");
                setConfirmStep(false);
              }}
            >
              <strong>End Academic Year &bull; Rollover Cohorts</strong>
              <span>
                Promote {academicYear} &rarr; {nextAcademicYear}
              </span>
            </button>
          </div>

          {/* Details & Cohort Impact */}
          {rolloverType === "semester" ? (
            <div className="rollover-impact-card">
              <h4>Semester Progression Impact:</h4>
              <ul className="progression-list">
                <li>
                  <strong>Term Transition:</strong> Closes {currentSemester} and initiates{" "}
                  <strong>{nextSemester}</strong> ({academicYear}).
                </li>
                <li>
                  <strong>Cohort 1 (September Intake):</strong>{" "}
                  {currentSemester === "Semester 1"
                    ? "Advances from Semester 1 into Semester 2."
                    : "Completes Level 100 Semester 2 and pauses for summer break."}
                </li>
                <li>
                  <strong>Cohort 2 (January Intake):</strong>{" "}
                  {currentSemester === "Semester 1"
                    ? "Arrives in January for their Semester 1 alongside Cohort 1's Semester 2."
                    : isCohort2SummerPhase
                      ? "Completes Summer Semester 2 and merges with Cohort 1 into Level 200."
                      : "Advances from their Semester 1 into Summer Semester 2."}
                </li>
                <li>
                  <strong>Portal Displays:</strong> All undergraduate and Masters timetables,
                  upcoming events, and exam schedules switch automatically to {nextSemester}.
                </li>
              </ul>
            </div>
          ) : rolloverType === "summer_cohort2" ? (
            <div className="rollover-impact-card">
              <h4>Summer Term Rollover (Cohort 2 Only):</h4>
              <ul className="progression-list">
                <li>
                  <strong>Cohort 2 (January Intake):</strong> Kept <strong>ACTIVE</strong> as the
                  sole cohort in session during the Summer catch-up term.
                </li>
                <li>
                  <strong>Cohort 1 (September Intake) &amp; Upper Levels:</strong> Paused for
                  summer break (Cohort 1 is automatically hidden from the Level 100 picker).
                </li>
                <li>
                  <strong>Next Step:</strong> Schedule Level 100 Cohort 2 summer courses; once
                  Summer concludes, run <strong>End Academic Year</strong> to merge Cohort 1 &amp;
                  Cohort 2 into Level 200.
                </li>
              </ul>
            </div>
          ) : (
            <div className="rollover-impact-card">
              <h4>Academic Year Cohort Progression (Annual Rollover):</h4>
              <ul className="progression-list">
                <li>
                  <strong>Level 100 (Cohort 1 &amp; Cohort 2):</strong> Both cohorts merge into a
                  single unified <strong>Level 200</strong> class.
                </li>
                <li>
                  <strong>Level 200:</strong> Promoted to <strong>Level 300</strong> with elective
                  track selections enabled.
                </li>
                <li>
                  <strong>Level 300:</strong> Promoted to <strong>Level 400</strong> (Final Year
                  capstone &amp; advanced electives).
                </li>
                <li>
                  <strong>Level 400:</strong> Successfully graduated and archived into the alumni
                  register.
                </li>
                <li>
                  <strong>Masters Year 1 (Level 500 &rarr; Level 600):</strong> Advances to{" "}
                  <strong>Level 600</strong> (Graduate Qualifying Seminar, Electives, and MSc Thesis).
                </li>
                <li>
                  <strong>Masters Year 2 (Level 600):</strong> Completes Thesis Phase II and
                  graduates (2-year, 4-semester postgraduate cycle).
                </li>
                <li>
                  <strong>New Admissions:</strong> Fresh intake opens for incoming Level 100 Cohort
                  1 (Sept) and Cohort 2 (Jan).
                </li>
                <li>
                  <strong>Term Reset:</strong> Resets calendar to{" "}
                  <strong>Semester 1 · {nextAcademicYear}</strong>.
                </li>
              </ul>
            </div>
          )}

          {/* Timetable Cleanup Option */}
          <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={clearTimetable}
              onChange={(e) => setClearTimetable(e.target.checked)}
            />
            Clear current semester timetable so you can auto-generate the new term schedule
          </label>
        </div>

        <div className="modal-footer" style={{ justifyContent: "space-between" }}>
          <button type="button" className="spreadsheet-btn" onClick={onClose}>
            Cancel
          </button>

          {!confirmStep ? (
            <button
              type="button"
              className="spreadsheet-btn spreadsheet-btn--primary"
              onClick={() => setConfirmStep(true)}
            >
              Review &amp; Proceed to{" "}
              {rolloverType === "semester"
                ? `End ${currentSemester}`
                : rolloverType === "summer_cohort2"
                  ? "Cohort 2 Summer Term"
                  : `Roll Over to ${nextAcademicYear}`}
            </button>
          ) : (
            <button
              type="button"
              className="spreadsheet-btn spreadsheet-btn--danger"
              onClick={() => setTypedConfirmationOpen(true)}
            >
              Confirm &amp; Execute{" "}
              {rolloverType === "semester"
                ? `End of ${currentSemester}`
                : rolloverType === "summer_cohort2"
                  ? "Cohort 2 Summer Term"
                  : `Rollover to ${nextAcademicYear}`}
            </button>
          )}
        </div>
      </div>
      {typedConfirmationOpen && (
        <ActionConfirmModal
          title="Confirm academic rollover"
          description={
            <p>
              This will update the active academic term
              {clearTimetable
                ? " and remove current timetable sessions in the rollover scope"
                : ""}
              . Verify the progression details before continuing.
            </p>
          }
          confirmationText={rolloverType === "year" ? "ROLLOVER" : "END SEMESTER"}
          confirmLabel="Execute rollover"
          onCancel={() => setTypedConfirmationOpen(false)}
          onConfirm={() => {
            setTypedConfirmationOpen(false);
            handleExecuteRollover();
          }}
        />
      )}
    </div>,
    document.body,
  );
}
