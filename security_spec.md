# Hoora Technologies Task Tracker — Firestore Security Specification

## 1. Data Invariants
1. All documents belong to `workspaceId == 'hoora-tech'` and use valid alphanumeric/dash/underscore IDs (`isValidId`).
2. **Single Verified Admin**: Admin privileges belong exclusively to the single verified Admin (`exists(/admins/{uid})`, verified Admin email bootstrap, or existing `/userLinks/{uid}` with `role == 'admin'`). Non-admins cannot create `/admins/{uid}` or assign `'admin'` role to any member, invitation, or user link.
3. **Invitation-Only Onboarding (Zero Self-Signup)**:
   - Uninvited authenticated users cannot self-register, list workspace members, or create `/userLinks/{uid}` or `/members/{memberId}`.
   - Admin issues unique, single-use, time-limited, email-verified invitations in `/invitations/{token}` strictly for roles `['resource', 'manager', 'director']`.
   - Accepting an invitation atomically verifies `request.auth.token.email_verified == true`, exact email match, `status in ['pending', 'sent']`, `expiresAt > request.time`, transitions the invitation to `accepted`, links/activates the pre-created `/members/{memberId}` and `/memberContacts/{memberId}`, and creates `/userLinks/{uid}` with the invitation's fixed role.
4. **Mandatory Admin Approval Workflow (Backend Enforced)**:
   - Only `Admin` can directly assign tasks to operational `Resource` members with an immediate active status (`approved` / `allotted` / `in_progress` / `pending` / `completed`).
   - Operational `Resource` users creating a task for another operational `Resource` MUST submit it with `status == 'pending_approval'`, `approvalStatus == 'pending_approval'`, `assigneeId == ''`, `assigneeName == ''`, `intendedAssigneeId` pointing to a valid operational member, `requestedByUid == request.auth.uid`, and `reviewedByUid == ''` / `reviewedAtMs == 0`.
   - Operational `Resource` users can only create immediately active tasks for **themselves** (`assigneeId == myMemberId()`, `source in ['direct_team', 'self_initiative']`, `approvalStatus == 'not_required'`).
   - Non-admins CANNOT approve, reject, reassign, change `assigneeId`, change `intendedAssigneeId`, change `approvalStatus`, or set `status` to `'approved'`, `'allotted'`, or `'rejected'`.
5. **Manager & Director Roles (Strictly Read-Only Overall View)**:
   - `Manager` (`role == 'manager'`) and `Director` (`role == 'director'`) have workspace-wide read visibility across all tasks, team members, audit logs, incoming requests, performance analytics, and downloadable CSV/Excel/PDF reports.
   - Both `Manager` and `Director` are strictly blocked at the Firestore rules level from creating, updating, approving, rejecting, or deleting tasks, audit logs, incoming requests, notifications, workspace settings, sync logs, invitations, or team members/roles, and are excluded from all operational task assignments and performance reports.
6. **Audit, Notification & Priority Integrity**:
   - `/taskAuditLogs/{logId}` is append-only (`allow update, delete: if false`). Only Admin can log `'approved'`, `'rejected'`, `'reassigned'`, `'member_added'`, `'role_changed'`, or `'member_removed'` actions.
   - Assignment notifications (`task_assigned`, `request_approved`, `request_rejected`, `priority_escalated`, `team_invitation`) can ONLY be created by Admin, guaranteeing intended assignees never receive assignment alerts prior to Admin approval.
   - Task priorities on creation are restricted to `['low', 'medium', 'high']`.
7. All `email` PII resides exclusively in `/memberContacts/{memberId}` (and `/invitations/{token}` readable only by Admin or exact email-matched invitee).
8. `createdAt` and `updatedAt` must equal `request.time`; `createdAt` and `createdByUid` are immutable on update.
9. `/workspaceSettings/{workspaceId}` is readable by Hoora members and writable exclusively by Admin. `/syncLogs/{logId}` records integration sync/retry attempts and cannot be mutated by read-only viewers.

## 2. Security Verification Matrix (All Must Yield PERMISSION_DENIED)
1. Unauthenticated read or write on `/tasks/{id}`.
2. Unverified email (`email_verified == false`) attempting to write `/tasks/{id}` or accept `/invitations/{token}`.
3. Any user attempting to self-assign `role: 'admin'`, create `/admins/{uid}`, or elevate role in `/userLinks/{uid}`.
4. Uninvited user attempting to create `/userLinks/{uid}`, create/claim `/members/{id}`, or list `/members`.
5. Wrong-email user or expired/revoked token attempting to read or accept `/invitations/{token}`.
6. Resource attempting to bypass approval by creating a task for another `assigneeId` with `status: 'approved'` or `status: 'allotted'`.
7. Resource attempting to approve or reject a `pending_approval` task via direct Firestore `updateDoc`.
8. Non-admin attempting to reassign an existing task by mutating `assigneeId` or `approvalStatus`.
9. Resource attempting to edit `tatDeadlineMs` on an Admin-allotted or Admin-approved task.
10. Non-owner attempting to read `/memberContacts/{otherId}` (PII leak).
11. Any client attempting a Shadow Update with an unexpected ghost field (`isVerified: true`).
12. Non-admin attempting to forge `task_assigned` notification or alter/delete `/taskAuditLogs/{id}`.
13. Manager or Director attempting to create, update, approve, reject, or delete any task, invitation, member, or setting.
14. Any user creating a task or incomingRequest with `priority: 'urgent'`.
