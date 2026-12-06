import type { CourseData, FacultyMember, RoomFacility, TimetableEvent } from "../App";
import type { TimingTemplateConfig } from "./timingTemplate";

export type CloudCollection = "courses" | "faculty" | "rooms" | "events" | "settings";
export type AutoSaveStatus = "idle" | "saving" | "saved" | "error";

export interface UploadedSpreadsheetRecord {
  key: "courses" | "lecturers" | "rooms";
  fileName: string;
  uploadedAt: string;
  rowCount: number;
}

export type UploadedSpreadsheetsState = Partial<
  Record<"courses" | "lecturers" | "rooms", UploadedSpreadsheetRecord>
>;

export interface CloudWorkspacePayload {
  configured: boolean;
  database?: string;
  courses?: CourseData[];
  faculty?: FacultyMember[];
  rooms?: RoomFacility[];
  events?: TimetableEvent[];
  settings?: {
    academicYear?: string;
    currentSemester?: "Semester 1" | "Semester 2";
    saturdayEnabled?: boolean;
    teachingWeeks?: number;
    semesterStartDate?: string;
    semesterEndDate?: string;
    uploadedSpreadsheets?: UploadedSpreadsheetsState;
    timingTemplate?: TimingTemplateConfig;
  } | null;
}

export async function fetchWorkspaceFromCloud(): Promise<CloudWorkspacePayload> {
  try {
    const res = await fetch("/api/workspace", { method: "GET" });
    if (!res.ok) return { configured: false };
    return (await res.json()) as CloudWorkspacePayload;
  } catch {
    return { configured: false };
  }
}

const pendingTimers: Partial<Record<CloudCollection, ReturnType<typeof setTimeout>>> = {};
const statusListeners = new Set<(status: AutoSaveStatus) => void>();

export function subscribeAutoSaveStatus(listener: (status: AutoSaveStatus) => void): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

function emitAutoSaveStatus(status: AutoSaveStatus) {
  statusListeners.forEach((fn) => fn(status));
}

export function saveCollectionToCloud(
  collection: CloudCollection,
  data: unknown,
  delayMs = 350,
): void {
  if (pendingTimers[collection]) {
    clearTimeout(pendingTimers[collection]);
  }
  emitAutoSaveStatus("saving");
  pendingTimers[collection] = setTimeout(async () => {
    try {
      const res = await fetch("/api/workspace", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ collection, data }),
      });
      emitAutoSaveStatus(res.ok ? "saved" : "error");
    } catch (err) {
      console.warn(`Cloud sync failed for ${collection}:`, err);
      emitAutoSaveStatus("error");
    }
  }, delayMs);
}
