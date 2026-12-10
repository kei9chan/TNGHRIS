/** Only the canonical internal destination is used; external return URLs are never consumed. */
export const DASHBOARD_PENDING_APPROVALS = '/dashboard?section=pending-approvals';
export const APPROVAL_CENTER = '/approvals';
export const PENDING_APPROVALS_LINK = `${APPROVAL_CENTER}#pending-approvals`;
export const approvalViewKey = (userId: string) => `approval-view-v1:${userId}`;
export function readApprovalView(userId: string) {
  try {
    const value = JSON.parse(sessionStorage.getItem(approvalViewKey(userId)) || 'null');
    return value && Date.now() - value.savedAt < 86400000 ? value : null;
  } catch { return null; }
}
export function decisionSaved(message: string) {
  window.dispatchEvent(new CustomEvent('approval-decision-saved', { detail: { message } }));
}
