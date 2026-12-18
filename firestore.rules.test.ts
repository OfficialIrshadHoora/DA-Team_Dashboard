/**
 * Security Rule Verification Matrix for Hoora Technologies Task Tracker
 * Matches the security specification in security_spec.md.
 */
export const SECURITY_RULE_TESTS = [
  { id: 1, name: 'Unauthenticated read/write on /tasks', expected: 'PERMISSION_DENIED' },
  { id: 2, name: 'Unverified email_verified=false write on /tasks or /invitations', expected: 'PERMISSION_DENIED' },
  { id: 3, name: 'Non-admin attempting to create /admins/{uid} or self-assign role: admin', expected: 'PERMISSION_DENIED' },
  { id: 4, name: 'Uninvited user attempting to self-create /userLinks/{uid} or list /members', expected: 'PERMISSION_DENIED' },
  { id: 5, name: 'Wrong-email user or expired/revoked token attempting to accept /invitations/{token}', expected: 'PERMISSION_DENIED' },
  { id: 6, name: 'Resource bypassing approval to assign task directly to another member', expected: 'PERMISSION_DENIED' },
  { id: 7, name: 'Resource directly updating pending_approval task to approved/rejected', expected: 'PERMISSION_DENIED' },
  { id: 8, name: 'Non-admin mutating assigneeId or approvalStatus on existing task', expected: 'PERMISSION_DENIED' },
  { id: 9, name: 'Resource modifying tatDeadlineMs on Admin-allotted or Admin-approved task', expected: 'PERMISSION_DENIED' },
  { id: 10, name: 'Non-owner reading another member PII in /memberContacts', expected: 'PERMISSION_DENIED' },
  { id: 11, name: 'Shadow update injecting ghost field isVerified: true', expected: 'PERMISSION_DENIED' },
  { id: 12, name: 'Non-admin forging task_assigned notification or mutating /taskAuditLogs', expected: 'PERMISSION_DENIED' },
  { id: 13, name: 'Manager or Director attempting to create, update, approve, reject, or delete any task', expected: 'PERMISSION_DENIED' },
  { id: 14, name: 'Manager or Director attempting to modify members, invitations, userLinks, audit logs, or workspaceSettings', expected: 'PERMISSION_DENIED' },
  { id: 15, name: 'Any user creating a task or incomingRequest with priority: urgent', expected: 'PERMISSION_DENIED' },
  { id: 16, name: 'Non-admin attempting to list unclaimed open invitations or self-approve a claimed invitation', expected: 'PERMISSION_DENIED' },
  { id: 17, name: 'Resource attempting to claim an already-assigned task or claim an unassigned task for another member', expected: 'PERMISSION_DENIED' },
];
