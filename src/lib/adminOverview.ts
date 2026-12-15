export interface AdminReviewFacultyItem {
  name: string;
  confirmed: boolean;
  adminApproved?: boolean;
  approvalStatus?: string;
}

function getReviewPriority(member: AdminReviewFacultyItem): number {
  if (member.confirmed && !member.adminApproved) return 0;
  if (member.approvalStatus === "Revision requested") return 1;
  if (!member.confirmed && !member.adminApproved) return 2;
  return 3;
}

/**
 * Sorts lecturers so actionable admin reviews (confirmed awaiting approval, then
 * revision requests, then pending teacher confirmation, then approved) appear first.
 */
export function sortFacultyForAdminReview<T extends AdminReviewFacultyItem>(faculty: T[]): T[] {
  return [...faculty].sort((a, b) => {
    const priorityDiff = getReviewPriority(a) - getReviewPriority(b);
    if (priorityDiff !== 0) return priorityDiff;
    return a.name.localeCompare(b.name);
  });
}
