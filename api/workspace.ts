import { metric } from "@vercel/functions";
import dns from "node:dns";
import { MongoClient, type Document } from "mongodb";

try {
  dns.setServers(["8.8.8.8", "1.1.1.1"]);
} catch {
  // Ignore if DNS servers cannot be overridden in restricted runtimes
}

const DB_NAME = process.env.MONGODB_DB || "Academic-City-Calender";
const WORKSPACE_SNAPSHOTS = "workspace_snapshots";
const VALID_COLLECTIONS = ["courses", "faculty", "rooms", "events", "settings"] as const;
type WorkspaceCollection = (typeof VALID_COLLECTIONS)[number];
type WorkspaceSnapshot = Document & {
  _id: string;
  revision: number;
  data: unknown;
};
export type WorkspaceRole = "Student" | "Teacher" | "Admin";
export type WorkspaceIdentity = { email: string; role: WorkspaceRole };
type WorkspacePortalRole = Exclude<WorkspaceRole, "Student">;

export class WorkspaceAuthError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "WorkspaceAuthError";
    this.status = status;
  }
}

const globalForMongo = globalThis as unknown as {
  __mongoClientPromise?: Promise<MongoClient>;
};

function getMongoClient(): Promise<MongoClient> | null {
  const uri = process.env.MONGODB_URI;
  if (!uri) return null;
  if (!globalForMongo.__mongoClientPromise) {
    const client = new MongoClient(uri);
    globalForMongo.__mongoClientPromise = client.connect();
  }
  return globalForMongo.__mongoClientPromise;
}

function normalizeEmail(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

export function resolveWorkspaceRole(
  isAdmin: boolean,
  isTeacher: boolean,
  requestedRole?: WorkspacePortalRole,
): WorkspaceRole {
  if (requestedRole === "Admin") {
    if (!isAdmin) {
      throw new WorkspaceAuthError("This account is not authorized for the Admin portal.", 403);
    }
    return "Admin";
  }
  if (requestedRole === "Teacher") {
    if (!isTeacher) {
      throw new WorkspaceAuthError(
        "Your email must be listed on your lecturer record to use the Lecturer portal.",
        403,
      );
    }
    return "Teacher";
  }
  if (isAdmin) return "Admin";
  return isTeacher ? "Teacher" : "Student";
}

function parseWorkspacePortalRole(value: unknown): WorkspacePortalRole | undefined {
  if (value === undefined) return undefined;
  if (value === "Teacher" || value === "Admin") return value;
  throw new WorkspaceAuthError("Select the Lecturer or Admin portal.", 400);
}

async function getRoleForEmail(
  email: string,
  client: MongoClient,
  requestedRole?: WorkspacePortalRole,
): Promise<WorkspaceRole> {
  const admins = new Set(
    (process.env.ADMIN_EMAILS || "").split(",").map(normalizeEmail).filter(Boolean),
  );
  const isAdmin = admins.has(email);
  if (requestedRole === "Admin" || (!requestedRole && isAdmin)) {
    return resolveWorkspaceRole(isAdmin, false, requestedRole);
  }

  const db = client.db(DB_NAME);
  const snapshot = await db
    .collection<WorkspaceSnapshot>(WORKSPACE_SNAPSHOTS)
    .findOne({ _id: "faculty" });
  const faculty = Array.isArray(snapshot?.data)
    ? snapshot.data
    : await db
        .collection("faculty")
        .find({}, { projection: { email: 1, _id: 0 } })
        .toArray();
  const isTeacher = faculty.some(
    (member) => isRecord(member) && normalizeEmail(member.email) === email,
  );
  return resolveWorkspaceRole(isAdmin, isTeacher, requestedRole);
}

export async function resolveWorkspaceIdentity(
  authorization: string | undefined,
  requestedRoleInput?: unknown,
): Promise<WorkspaceIdentity> {
  const requestedRole = parseWorkspacePortalRole(requestedRoleInput);
  const token = /^Bearer\s+([^\s]+)$/i.exec(authorization || "")?.[1];
  if (!token) {
    throw new WorkspaceAuthError("Sign in with your Academic City Google account.", 401);
  }

  let response: Response;
  try {
    response = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new WorkspaceAuthError("Google sign-in verification is unavailable. Try again.", 503);
  }
  if (!response.ok) {
    throw new WorkspaceAuthError("Google sign-in expired or is invalid. Sign in again.", 401);
  }

  const profile: unknown = await response.json();
  if (
    !isRecord(profile) ||
    profile.email_verified !== true ||
    !normalizeEmail(profile.email).endsWith("@acity.edu.gh")
  ) {
    throw new WorkspaceAuthError("Use a verified @acity.edu.gh Google Workspace account.", 403);
  }

  const email = normalizeEmail(profile.email);
  const clientPromise = getMongoClient();
  if (!clientPromise) {
    throw new WorkspaceAuthError("The workspace database is not configured.", 503);
  }

  const client = await clientPromise;
  return { email, role: await getRoleForEmail(email, client, requestedRole) };
}

export async function resolveWorkspaceRequestIdentity(
  method: string,
  authorization: string | undefined,
  requestedRoleInput?: unknown,
): Promise<WorkspaceIdentity> {
  const requestedRole = parseWorkspacePortalRole(requestedRoleInput);
  if (method === "GET" && !authorization) {
    if (requestedRole) {
      throw new WorkspaceAuthError("Sign in before choosing a staff portal.", 401);
    }
    return { email: "", role: "Student" };
  }
  return resolveWorkspaceIdentity(authorization, requestedRole);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickRecordFields(value: unknown, fields: string[]): unknown {
  if (!isRecord(value)) return value;
  return Object.fromEntries(fields.flatMap((field) => (field in value ? [[field, value[field]]] : [])));
}

function pickRecordArrayFields(value: unknown, fields: string[]): unknown {
  return Array.isArray(value)
    ? value.filter(isRecord).map((record) => pickRecordFields(record, fields))
    : value;
}

export function sanitizePublicStudentWorkspace(data: {
  courses: unknown;
  rooms: unknown;
  events: unknown;
  settings: unknown;
}) {
  const settings = isRecord(data.settings)
    ? pickRecordFields(data.settings, [
        "academicYear",
        "currentSemester",
        "saturdayEnabled",
        "teachingWeeks",
        "semesterStartDate",
        "semesterEndDate",
        "timingTemplate",
        "electiveTracks",
        "trackElectiveCourses",
      ])
    : data.settings;
  if (isRecord(data.settings) && isRecord(settings)) {
    if (isRecord(data.settings.timingTemplate)) {
      settings.timingTemplate = pickRecordFields(data.settings.timingTemplate, [
        "startTime",
        "periodsPerDay",
        "periodDurationMinutes",
        "breakMinutes",
      ]);
    } else {
      delete settings.timingTemplate;
    }
    if (Array.isArray(data.settings.academicProgrammes)) {
      settings.academicProgrammes = pickRecordArrayFields(data.settings.academicProgrammes, [
        "code",
        "catalogueId",
        "name",
        "department",
        "degreeType",
        "levels",
        "durationYears",
        "semestersPerYear",
        "teachingWeeksPerSemester",
      ]);
    }
    if (Array.isArray(data.settings.electiveTracks)) {
      settings.electiveTracks = pickRecordArrayFields(data.settings.electiveTracks, [
        "name",
        "major",
        "semester1",
        "semester2",
      ]);
    }
    if (Array.isArray(data.settings.trackElectiveCourses)) {
      settings.trackElectiveCourses = pickRecordArrayFields(
        data.settings.trackElectiveCourses,
        [
          "code",
          "title",
          "department",
          "academicFaculty",
          "semester",
          "isCore",
          "level",
          "levels",
          "cohort",
          "universal",
          "programmes",
          "credits",
          "lectureHours",
          "labHours",
          "weeklySessionHours",
          "electiveTrack",
          "electiveMajor",
          "electiveSemester",
          "enrollment",
          "faculty",
          "requiresSplit",
          "roomRequirement",
          "groupLecturers",
          "prerequisites",
        ],
      );
    }
  }

  return {
    courses: pickRecordArrayFields(data.courses, [
      "code",
      "title",
      "department",
      "academicFaculty",
      "semester",
      "isCore",
      "level",
      "levels",
      "cohort",
      "universal",
      "programmes",
      "credits",
      "lectureHours",
      "labHours",
      "weeklySessionHours",
      "electiveTrack",
      "electiveMajor",
      "electiveSemester",
      "enrollment",
      "faculty",
      "requiresSplit",
      "roomRequirement",
      "groupLecturers",
      "prerequisites",
    ]),
    rooms: pickRecordArrayFields(data.rooms, [
      "code",
      "building",
      "capacity",
      "type",
      "specialized",
      "specializedFor",
      "assignmentCategory",
      "allowGeneralUse",
      "features",
      "status",
    ]),
    events: pickRecordArrayFields(data.events, [
      "id",
      "code",
      "title",
      "person",
      "room",
      "day",
      "start",
      "span",
      "major",
      "majors",
      "level",
      "levels",
      "semester",
      "group",
      "cohort",
      "enrollment",
      "electiveTracks",
      "isCore",
      "onlineMeeting",
      "type",
    ]),
    settings,
  };
}

function isWorkspaceCollection(value: unknown): value is WorkspaceCollection {
  return typeof value === "string" && VALID_COLLECTIONS.includes(value as WorkspaceCollection);
}

function stripMongoId(value: Record<string, unknown>) {
  const copy = { ...value };
  delete copy._id;
  return copy;
}

function sanitizeUnavailability(
  value: unknown,
): { day: number; slot: number; reason: string }[] | null {
  if (!Array.isArray(value) || value.length > 80) return null;
  const sanitized: { day: number; slot: number; reason: string }[] = [];
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      !Number.isInteger(entry.day) ||
      (entry.day as number) < 0 ||
      (entry.day as number) > 5 ||
      !Number.isInteger(entry.slot) ||
      (entry.slot as number) < 0 ||
      (entry.slot as number) > 31 ||
      typeof entry.reason !== "string" ||
      entry.reason.length > 250
    ) {
      return null;
    }
    sanitized.push({
      day: entry.day as number,
      slot: entry.slot as number,
      reason: entry.reason,
    });
  }
  return sanitized;
}

function sanitizeApprovalStatus(value: unknown): string | null {
  const statuses = [
    "Generated",
    "Awaiting lecturer confirmation",
    "Revision requested",
    "Lecturer confirmed",
  ];
  return typeof value === "string" && statuses.includes(value) ? value : null;
}

function sanitizeRevisionRequests(value: unknown): Record<string, unknown>[] | null {
  if (!Array.isArray(value) || value.length > 40) return null;
  const sanitized: Record<string, unknown>[] = [];
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      typeof entry.id !== "string" ||
      typeof entry.reason !== "string" ||
      typeof entry.requestedAt !== "string" ||
      (entry.status !== "Open" && entry.status !== "Resolved")
    ) {
      return null;
    }
    sanitized.push({
      id: entry.id,
      courseCode: typeof entry.courseCode === "string" ? entry.courseCode : undefined,
      eventId: typeof entry.eventId === "string" ? entry.eventId : undefined,
      reason: entry.reason,
      requestedAt: entry.requestedAt,
      status: entry.status,
    });
  }
  return sanitized;
}

function sanitizeApprovalAudit(value: unknown): Record<string, unknown>[] | null {
  if (!Array.isArray(value) || value.length > 80) return null;
  const actions = [
    "generated",
    "changed",
    "confirmed",
    "revision-requested",
    "admin-approved",
    "rejected",
  ];
  const sanitized: Record<string, unknown>[] = [];
  for (const entry of value) {
    if (
      !isRecord(entry) ||
      typeof entry.action !== "string" ||
      !actions.includes(entry.action) ||
      typeof entry.actor !== "string" ||
      typeof entry.at !== "string"
    ) {
      return null;
    }
    sanitized.push({
      action: entry.action,
      actor: entry.actor,
      at: entry.at,
      reason: typeof entry.reason === "string" ? entry.reason : undefined,
      courseCode: typeof entry.courseCode === "string" ? entry.courseCode : undefined,
      eventId: typeof entry.eventId === "string" ? entry.eventId : undefined,
    });
  }
  return sanitized;
}

export function redactFacultyForRole(faculty: unknown, identity: WorkspaceIdentity): unknown {
  if (identity.role === "Admin" || !Array.isArray(faculty)) return faculty;
  return faculty.map((member) => {
    if (!isRecord(member)) return member;
    return normalizeEmail(member.email) === identity.email ? member : { ...member, email: "" };
  });
}

export function mergeTeacherUnavailability(
  currentFaculty: unknown[],
  submittedFaculty: Record<string, unknown>[],
  email: string,
): { data: unknown[] } | { error: { status: number; message: string } } {
  const savedMatches = currentFaculty.filter(
    (member) => isRecord(member) && normalizeEmail(member.email) === email,
  );
  const submittedMatches = submittedFaculty.filter(
    (member) => normalizeEmail(member.email) === email,
  );
  if (savedMatches.length !== 1 || submittedMatches.length !== 1) {
    return { error: { status: 403, message: "No unique faculty record matches your account." } };
  }

  const unavailability = sanitizeUnavailability(submittedMatches[0].unavailability);
  const savedMember = savedMatches[0];
  const savedApprovalStatus =
    typeof savedMember.approvalStatus === "string"
      ? savedMember.approvalStatus
      : savedMember.adminApproved === true
        ? "Admin approved"
        : savedMember.confirmed === true
          ? "Lecturer confirmed"
          : "Awaiting lecturer confirmation";
  const approvalStatus =
    submittedMatches[0].approvalStatus === undefined
      ? savedApprovalStatus
      : sanitizeApprovalStatus(submittedMatches[0].approvalStatus);
  const revisionRequests =
    submittedMatches[0].revisionRequests === undefined
      ? []
      : sanitizeRevisionRequests(submittedMatches[0].revisionRequests);
  const existingApprovalAudit = sanitizeApprovalAudit(savedMember.approvalAudit) ?? [];
  const submittedRevisionRequests =
    revisionRequests && revisionRequests.length > 0 ? revisionRequests : [];
  const previousRevisionIds = new Set(
    Array.isArray(savedMember.revisionRequests)
      ? savedMember.revisionRequests
          .filter(isRecord)
          .map((request) => request.id)
          .filter((id): id is string => typeof id === "string")
      : [],
  );
  const newRevisionRequest = submittedRevisionRequests.find(
    (request) => !previousRevisionIds.has(String(request.id)),
  );
  const confirmed =
    submittedMatches[0].confirmed === undefined
      ? savedMember.confirmed === true
      : submittedMatches[0].confirmed;
  const confirmedAt =
    submittedMatches[0].confirmedAt === undefined
      ? savedMember.confirmedAt ?? null
      : submittedMatches[0].confirmedAt;
  const approvalAudit = [...existingApprovalAudit];
  if (approvalStatus === "Lecturer confirmed" && savedMember.confirmed !== true) {
    approvalAudit.push({
      action: "confirmed",
      actor: email,
      at: typeof confirmedAt === "string" ? confirmedAt : new Date().toISOString(),
    });
  }
  if (approvalStatus === "Revision requested" && newRevisionRequest) {
    approvalAudit.push({
      action: "revision-requested",
      actor: email,
      at: String(newRevisionRequest.requestedAt),
      reason: String(newRevisionRequest.reason),
      courseCode:
        typeof newRevisionRequest.courseCode === "string"
          ? newRevisionRequest.courseCode
          : undefined,
      eventId:
        typeof newRevisionRequest.eventId === "string" ? newRevisionRequest.eventId : undefined,
    });
  }
  if (
    !unavailability ||
    !approvalStatus ||
    !revisionRequests ||
    typeof confirmed !== "boolean" ||
    (confirmedAt !== null && typeof confirmedAt !== "string")
  ) {
    return { error: { status: 400, message: "Invalid lecturer timetable update." } };
  }

  return {
    data: currentFaculty.map((member) => {
      if (!isRecord(member)) return member;
      const saved = stripMongoId(member);
      return normalizeEmail(member.email) === email
        ? {
            ...saved,
            unavailability,
            confirmed,
            confirmedAt,
            approvalStatus,
            revisionRequests,
            approvalAudit,
          }
        : saved;
    }),
  };
}

export async function handleAuthRequest(
  method: string,
  authorization?: string,
  requestedRole?: unknown,
): Promise<{ status: number; payload: Record<string, unknown> }> {
  if (method !== "POST") {
    return { status: 405, payload: { error: "Method not allowed." } };
  }
  try {
    const identity = await resolveWorkspaceIdentity(authorization, requestedRole);
    return { status: 200, payload: { email: identity.email, role: identity.role } };
  } catch (error) {
    if (error instanceof WorkspaceAuthError) {
      return { status: error.status, payload: { error: error.message } };
    }
    throw error;
  }
}

export async function handleWorkspaceRequest(
  method: string,
  body?: unknown,
  authorization?: string,
  requestedRole?: unknown,
): Promise<{ status: number; payload: Record<string, unknown> }> {
  if (method !== "GET" && method !== "PUT" && method !== "POST") {
    return { status: 405, payload: { error: "Method not allowed." } };
  }

  let identity: WorkspaceIdentity;
  try {
    identity = await resolveWorkspaceRequestIdentity(method, authorization, requestedRole);
  } catch (error) {
    if (error instanceof WorkspaceAuthError) {
      return { status: error.status, payload: { error: error.message } };
    }
    throw error;
  }

  const clientPromise = getMongoClient();
  if (!clientPromise) {
    return { status: 503, payload: { error: "The workspace database is not configured." } };
  }
  const client = await clientPromise;
  const db = client.db(DB_NAME);

  if (method === "GET") {
    const [snapshots, legacyCollections] = await Promise.all([
      db
        .collection<WorkspaceSnapshot>(WORKSPACE_SNAPSHOTS)
        .find({ _id: { $in: [...VALID_COLLECTIONS] } })
        .toArray(),
      Promise.all(
        VALID_COLLECTIONS.map((name) =>
          db
            .collection(name)
            .find({}, { projection: { _id: 0 } })
            .toArray(),
        ),
      ),
    ]);

    const snapshotByName = new Map(snapshots.map((snapshot) => [String(snapshot._id), snapshot]));
    const legacyByName = new Map(
      VALID_COLLECTIONS.map((name, index) => [name, legacyCollections[index]]),
    );
    const getData = (name: WorkspaceCollection) =>
      snapshotByName.get(name)?.data ??
      (name === "settings"
        ? (legacyByName.get(name)?.[0] ?? null)
        : (legacyByName.get(name) ?? []));
    const getRevision = (name: WorkspaceCollection) => {
      const revision = snapshotByName.get(name)?.revision;
      return typeof revision === "number" && Number.isSafeInteger(revision) ? revision : 0;
    };

    const data = {
      courses: getData("courses"),
      faculty: getData("faculty"),
      rooms: getData("rooms"),
      events: getData("events"),
      settings: getData("settings"),
    };
    const workspaceData =
      method === "GET" && identity.role === "Student"
        ? sanitizePublicStudentWorkspace(data)
        : { ...data, faculty: redactFacultyForRole(data.faculty, identity) };

    return {
      status: 200,
      payload: {
        configured: true,
        ...workspaceData,
        revisions: Object.fromEntries(VALID_COLLECTIONS.map((name) => [name, getRevision(name)])),
      },
    };
  }

  if (method === "PUT" || method === "POST") {
    if (!isRecord(body) || !isWorkspaceCollection(body.collection)) {
      return { status: 400, payload: { error: "Invalid workspace collection." } };
    }

    const collection = body.collection;
    if (identity.role !== "Admin" && !(identity.role === "Teacher" && collection === "faculty")) {
      return { status: 403, payload: { error: "Your account cannot edit this workspace data." } };
    }
    const expectedRevision = body.revision;
    if (
      typeof expectedRevision !== "number" ||
      !Number.isSafeInteger(expectedRevision) ||
      expectedRevision < 0 ||
      expectedRevision >= Number.MAX_SAFE_INTEGER
    ) {
      return { status: 400, payload: { error: "A valid workspace revision is required." } };
    }

    let data: unknown;
    if (collection === "settings") {
      if (!isRecord(body.data)) {
        return { status: 400, payload: { error: "Settings must be an object." } };
      }
      data = stripMongoId(body.data);
    } else {
      if (!Array.isArray(body.data) || !body.data.every(isRecord)) {
        return {
          status: 400,
          payload: { error: "Workspace collections must be arrays of records." },
        };
      }
      data = body.data.map(stripMongoId);
    }

    const snapshots = db.collection<WorkspaceSnapshot>(WORKSPACE_SNAPSHOTS);
    if (identity.role === "Teacher") {
      const currentSnapshot = await snapshots.findOne({ _id: "faculty" });
      const currentFaculty = Array.isArray(currentSnapshot?.data)
        ? currentSnapshot.data
        : await db
            .collection("faculty")
            .find({}, { projection: { _id: 0 } })
            .toArray();
      const mergeResult = mergeTeacherUnavailability(
        currentFaculty,
        data as Record<string, unknown>[],
        identity.email,
      );
      if ("error" in mergeResult) {
        return { status: mergeResult.error.status, payload: { error: mergeResult.error.message } };
      }
      data = mergeResult.data;
    }

    const nextRevision = expectedRevision + 1;
    const result = await snapshots.updateOne(
      { _id: collection, revision: expectedRevision },
      { $set: { data }, $inc: { revision: 1 } },
    );

    if (result.matchedCount === 0) {
      if (expectedRevision !== 0) {
        return {
          status: 409,
          payload: {
            error: "Workspace data changed elsewhere. Reload before saving.",
            conflict: true,
          },
        };
      }

      try {
        await snapshots.insertOne({ _id: collection, revision: nextRevision, data });
      } catch (error) {
        if (isRecord(error) && error.code === 11000) {
          return {
            status: 409,
            payload: {
              error: "Workspace data changed elsewhere. Reload before saving.",
              conflict: true,
            },
          };
        }
        throw error;
      }
    }

    return {
      status: 200,
      payload: { ok: true, collection, revision: nextRevision },
    };
  }

  return { status: 405, payload: { error: "Method not allowed." } };
}

export default async function handler(req: any, res: any) {
  const startedAt = performance.now();
  let outcome = "error";
  const access =
    (req.method || "GET") === "GET" && !req.headers?.authorization
      ? "public_student"
      : "authenticated";
  try {
    const result = await handleWorkspaceRequest(
      req.method || "GET",
      req.body,
      req.headers?.authorization,
      req.headers?.["x-workspace-role"],
    );
    outcome = result.status < 400 ? "success" : "error";
    res.setHeader("Cache-Control", "no-store");
    res.status(result.status).json(result.payload);
  } catch (err) {
    console.error("MongoDB workspace API error:", err);
    res.setHeader("Cache-Control", "no-store");
    res.status(500).json({
      configured: true,
      error: "Workspace database operation failed.",
    });
  } finally {
    metric("workspace.requests", 1, { outcome, access });
    metric("workspace.request_duration_ms", performance.now() - startedAt, { outcome, access });
  }
}
