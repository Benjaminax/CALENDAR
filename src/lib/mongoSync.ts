import type {
  CourseData,
  ElectiveTrack,
  FacultyMember,
  RoomFacility,
  TimetableEvent,
} from "../App";
import type { AcademicProgrammeRecord } from "./academicProgrammes";
import type { StudentPopulationRecord } from "./academicPopulations";
import type { TimingTemplateConfig } from "./timingTemplate";

export type CloudCollection = "courses" | "faculty" | "rooms" | "events" | "settings";
export type AutoSaveStatus = "idle" | "saving" | "saved" | "error" | "conflict";
type WorkspacePortalRole = "Teacher" | "Admin";

export interface UploadedSpreadsheetRecord {
  key: "courses" | "lecturers" | "rooms";
  fileName: string;
  uploadedAt: string;
  rowCount: number;
}

export interface SpreadsheetHistoryMetadata {
  id: string;
  key: "courses" | "lecturers" | "rooms";
  fileName: string;
  uploadedAt: string;
  rowCount: number;
}

export type SpreadsheetHistoryEntry =
  | (SpreadsheetHistoryMetadata & { key: "courses"; data: CourseData[] })
  | (SpreadsheetHistoryMetadata & { key: "lecturers"; data: FacultyMember[] })
  | (SpreadsheetHistoryMetadata & { key: "rooms"; data: RoomFacility[] });

export type UploadedSpreadsheetsState = Partial<
  Record<"courses" | "lecturers" | "rooms", UploadedSpreadsheetRecord>
>;

export interface CloudWorkspacePayload {
  configured: boolean;
  database?: string;
  spreadsheetHistory?: SpreadsheetHistoryEntry[];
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
    additionalAdminEmails?: string[];
    spreadsheetHistory?: SpreadsheetHistoryEntry[];
    timingTemplate?: TimingTemplateConfig;
    academicProgrammes?: AcademicProgrammeRecord[];
    electiveTracks?: ElectiveTrack[];
    trackElectiveCourses?: CourseData[];
    studentPopulationRecords?: StudentPopulationRecord[];
  } | null;
  revisions?: Partial<Record<CloudCollection, number>>;
}

const CLOUD_COLLECTIONS: CloudCollection[] = ["courses", "faculty", "rooms", "events", "settings"];
const collectionRevisions: Partial<Record<CloudCollection, number>> = {};
const collectionStatuses: Record<CloudCollection, AutoSaveStatus> = {
  courses: "idle",
  faculty: "idle",
  rooms: "idle",
  events: "idle",
  settings: "idle",
};
const requestVersions: Partial<Record<CloudCollection, number>> = {};
const pendingTimers: Partial<Record<CloudCollection, ReturnType<typeof setTimeout>>> = {};
const saveQueues: Partial<Record<CloudCollection, Promise<void>>> = {};
const requestControllers: Partial<Record<CloudCollection, AbortController>> = {};
const statusListeners = new Set<(status: AutoSaveStatus) => void>();
const authExpiredListeners = new Set<() => void>();
let sessionGeneration = 0;

export function subscribeAutoSaveStatus(listener: (status: AutoSaveStatus) => void): () => void {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

export function subscribeAuthExpired(listener: () => void): () => void {
  authExpiredListeners.add(listener);
  return () => authExpiredListeners.delete(listener);
}

function notifyAuthExpired() {
  authExpiredListeners.forEach((listener) => listener());
}

export function clearCloudSyncSession() {
  sessionGeneration += 1;
  for (const collection of CLOUD_COLLECTIONS) {
    if (pendingTimers[collection]) clearTimeout(pendingTimers[collection]);
    requestControllers[collection]?.abort();
    delete pendingTimers[collection];
    delete requestControllers[collection];
    delete collectionRevisions[collection];
    delete saveQueues[collection];
    requestVersions[collection] = (requestVersions[collection] ?? 0) + 1;
    setCollectionStatus(collection, "idle");
  }
}

function emitAutoSaveStatus() {
  const statuses = Object.values(collectionStatuses);
  const status: AutoSaveStatus = statuses.includes("saving")
    ? "saving"
    : statuses.includes("conflict")
      ? "conflict"
      : statuses.includes("error")
        ? "error"
        : statuses.includes("saved")
          ? "saved"
          : "idle";
  statusListeners.forEach((listener) => listener(status));
}

function setCollectionStatus(collection: CloudCollection, status: AutoSaveStatus) {
  collectionStatuses[collection] = status;
  emitAutoSaveStatus();
}

export async function fetchWorkspaceFromCloud(
  accessToken: string | null,
  signal?: AbortSignal,
  portalRole?: WorkspacePortalRole,
): Promise<CloudWorkspacePayload> {
  const headers: HeadersInit = accessToken
    ? {
        Authorization: `Bearer ${accessToken}`,
        ...(portalRole ? { "X-Workspace-Role": portalRole } : {}),
      }
    : {};
  const workspaceRequest = fetch("/api/workspace", {
    method: "GET",
    headers,
    cache: "no-store",
    signal,
  });
  const historyRequest =
    accessToken && portalRole === "Admin"
      ? fetch("/api/spreadsheet-history", {
          method: "GET",
          headers,
          cache: "no-store",
          signal,
        })
      : null;
  const [response, historyResponse] = await Promise.all([workspaceRequest, historyRequest]);
  if (response.status === 401 && accessToken) notifyAuthExpired();
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: unknown };
    throw new Error(
      typeof payload.error === "string"
        ? payload.error
        : `Workspace request failed with status ${response.status}.`,
    );
  }

  const payload = (await response.json()) as CloudWorkspacePayload;
  if (historyResponse) {
    if (historyResponse.status === 401) notifyAuthExpired();
    if (!historyResponse.ok) {
      const historyError = (await historyResponse.json().catch(() => ({}))) as { error?: unknown };
      throw new Error(
        typeof historyError.error === "string"
          ? historyError.error
          : `Spreadsheet history request failed with status ${historyResponse.status}.`,
      );
    }
    const historyPayload = (await historyResponse.json()) as {
      entries?: SpreadsheetHistoryEntry[];
    };
    payload.spreadsheetHistory = historyPayload.entries ?? [];
  }
  if (!payload.configured) {
    throw new Error("The workspace database is not configured.");
  }
  for (const collection of CLOUD_COLLECTIONS) {
    const revision = payload.revisions?.[collection];
    collectionRevisions[collection] =
      typeof revision === "number" && Number.isSafeInteger(revision) && revision >= 0
        ? revision
        : 0;
  }
  return payload;
}

export async function appendSpreadsheetHistoryToCloud(
  accessToken: string,
  entry: SpreadsheetHistoryEntry,
): Promise<void> {
  const response = await fetch("/api/spreadsheet-history", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${accessToken}`,
      "X-Workspace-Role": "Admin",
    },
    body: JSON.stringify({ entry }),
    cache: "no-store",
  });
  if (response.status === 401) notifyAuthExpired();
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: unknown };
    throw new Error(
      typeof payload.error === "string"
        ? payload.error
        : `Could not preserve spreadsheet history (status ${response.status}).`,
    );
  }
}

export function saveCollectionToCloud(
  accessToken: string,
  collection: CloudCollection,
  data: unknown,
  portalRole: WorkspacePortalRole,
  delayMs = 350,
): void {
  if (!accessToken) return;
  if (pendingTimers[collection]) {
    clearTimeout(pendingTimers[collection]);
  }
  const generation = sessionGeneration;
  const requestVersion = (requestVersions[collection] ?? 0) + 1;
  requestVersions[collection] = requestVersion;
  setCollectionStatus(collection, "saving");

  pendingTimers[collection] = setTimeout(() => {
    delete pendingTimers[collection];
    const previousSave = saveQueues[collection] ?? Promise.resolve();
    const queuedSave = previousSave
      .catch(() => undefined)
      .then(async () => {
        if (generation !== sessionGeneration) return;
        try {
          const controller = new AbortController();
          requestControllers[collection] = controller;
          const response = await fetch("/api/workspace", {
            method: "PUT",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${accessToken}`,
              "X-Workspace-Role": portalRole,
            },
            body: JSON.stringify({
              collection,
              data,
              revision: collectionRevisions[collection] ?? 0,
            }),
            signal: controller.signal,
          });
          if (response.status === 401) notifyAuthExpired();
          const payload = (await response.json().catch(() => ({}))) as {
            revision?: unknown;
            conflict?: unknown;
            error?: unknown;
          };

          if (response.status === 409 || payload.conflict === true) {
            throw Object.assign(new Error("Workspace data changed elsewhere."), {
              conflict: true,
            });
          }
          if (!response.ok || typeof payload.revision !== "number") {
            throw new Error(
              typeof payload.error === "string"
                ? payload.error
                : `Workspace save failed with status ${response.status}.`,
            );
          }

          collectionRevisions[collection] = payload.revision;
          if (requestVersions[collection] === requestVersion) {
            setCollectionStatus(collection, "saved");
          }
        } catch (error) {
          if (generation === sessionGeneration) {
            console.warn(`Cloud sync failed for ${collection}:`, error);
          }
          if (requestVersions[collection] === requestVersion) {
            setCollectionStatus(
              collection,
              typeof error === "object" &&
                error !== null &&
                "conflict" in error &&
                error.conflict === true
                ? "conflict"
                : "error",
            );
          }
        } finally {
          delete requestControllers[collection];
        }
      });
    saveQueues[collection] = queuedSave;
  }, delayMs);
}
