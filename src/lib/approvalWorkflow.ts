import type { FacultyMember } from "../App";

export type ApprovalStatus =
  | "Generated"
  | "Awaiting lecturer confirmation"
  | "Revision requested"
  | "Lecturer confirmed"
  | "Admin approved"
  | "Rejected";

export interface ApprovalAuditEntry {
  action:
    | "generated"
    | "changed"
    | "confirmed"
    | "revision-requested"
    | "admin-approved"
    | "rejected";
  actor: string;
  at: string;
  reason?: string;
  courseCode?: string;
  eventId?: string;
}

export interface RevisionRequest {
  id: string;
  courseCode?: string;
  eventId?: string;
  reason: string;
  requestedAt: string;
  status: "Open" | "Resolved";
}

export function appendApprovalAudit(
  member: FacultyMember,
  entry: ApprovalAuditEntry,
): FacultyMember {
  return {
    ...member,
    approvalAudit: [...(member.approvalAudit ?? []), entry],
  };
}

export function markLecturerConfirmed(
  member: FacultyMember,
  actor: string,
  at: string,
): FacultyMember {
  return appendApprovalAudit(
    {
      ...member,
      confirmed: true,
      confirmedAt: at,
      adminApproved: false,
      adminApprovedAt: null,
      approvalStatus: "Lecturer confirmed",
      revisionRequests: (member.revisionRequests ?? []).map((request) =>
        request.status === "Open" ? { ...request, status: "Resolved" } : request,
      ),
    },
    { action: "confirmed", actor, at },
  );
}

export function requestTimetableRevision(
  member: FacultyMember,
  actor: string,
  reason: string,
  at: string,
  courseCode?: string,
  eventId?: string,
): FacultyMember {
  const revisionRequest: RevisionRequest = {
    id: `${member.id}-${Date.now()}`,
    courseCode,
    eventId,
    reason,
    requestedAt: at,
    status: "Open",
  };
  return appendApprovalAudit(
    {
      ...member,
      confirmed: false,
      confirmedAt: null,
      adminApproved: false,
      adminApprovedAt: null,
      approvalStatus: "Revision requested",
      revisionRequests: [...(member.revisionRequests ?? []), revisionRequest],
    },
    {
      action: "revision-requested",
      actor,
      at,
      reason,
      courseCode,
      eventId,
    },
  );
}

export function approveTimetable(
  member: FacultyMember,
  actor: string,
  at: string,
): FacultyMember {
  return appendApprovalAudit(
    {
      ...member,
      confirmed: true,
      confirmedAt: member.confirmedAt ?? at,
      adminApproved: true,
      adminApprovedAt: at,
      approvalStatus: "Admin approved",
      revisionRequests: (member.revisionRequests ?? []).map((request) =>
        request.status === "Open" ? { ...request, status: "Resolved" } : request,
      ),
    },
    { action: "admin-approved", actor, at },
  );
}

export function invalidateTimetableApproval(
  member: FacultyMember,
  actor: string,
  at: string,
  reason: string,
): FacultyMember {
  if (!member.confirmed && !member.adminApproved) return member;
  return appendApprovalAudit(
    {
      ...member,
      confirmed: false,
      confirmedAt: null,
      adminApproved: false,
      adminApprovedAt: null,
      approvalStatus: "Awaiting lecturer confirmation",
    },
    { action: "changed", actor, at, reason },
  );
}
