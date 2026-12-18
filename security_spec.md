# Hoora Technologies Task Tracker — Firestore Security Specification

## 1. Data Invariants
1. All documents belong to `workspaceId == 'hoora-tech'` and use valid alphanumeric/dash/underscore IDs (`isValidId`).
2. **Single Super Admin & Multi-Admin Governance**:
   - There is strictly **1 Super Admin** profile (`mem_irshad`), internally authorized for both `irshad.hoora@gmail.com` and `md.irshad@hoora.me` (kept hidden from all user-facing UI), which cannot be duplicated, demoted, or removed.
   - Workspace Admin privileges belong to the Super Admin (`exists(/admins/{uid})` or bootstrap allowlist) and verified team Admins (`/userLinks/{uid}` with `role == 'admin'`).
   - Only existing Admins can invite new Admins or Resources, toggle team member access between `admin` and `resource`, or remove non-Super-Admin team members.
   - Non-admins cannot create `/admins/{uid}`, self-assign `'admin'`, invite/remove team members, or alter roles.
3. **Invitation-Only Onboarding (Zero Self-Signup)**:
   - Uninvited authenticated users cannot self-register, list workspace members, or create `/userLinks/{uid}` or `/members/{memberId}`.
   - Admins issue unique, single-use, time-limited invitations in `/invitations/{token}` strictly for roles `['admin', 'resource']`:
     - **Email-locked invite**: When an email is provided, accepting atomically verifies `request.auth.token.email_verified == true`, exact email match, `status in ['pending', 'sent']`, `expiresAt > request.time`, transitions to `accepted`, activates `/members/{memberId}` and `/memberContacts/{memberId}`, and creates `/userLinks/{uid}`.
     - **Open approval link (`email == ''`)**: When email is omitted, a verified user holding the secret token may atomically claim it once (`status: 'claimed'`, recording `acceptedByUid == request.auth.uid` and `email == request.auth.token.email.lower()`), without gaining workspace access. Only an `Admin` can approve a `claimed` invitation (`status: 'accepted'`), activate `/members/{memberId}`, store `/memberContacts/{memberId}`, and create `/userLinks/{uid}`.
4. **Mandatory Admin Approval Workflow (Backend Enforced)**:
   - Only `Admin` can directly assign tasks to operational team members (`memberId != 'mem_irshad'`) with an immediate active status (`approved` / `allotted` / `in_progress` / `pending` / `completed`).
   - Non-Admin `Resource` users creating a task for another operational team member MUST submit it with `status == 'pending_approval'`, `approvalStatus == 'pending_approval'`, `assigneeId == ''`, `assigneeName == ''`, `intendedAssigneeId` pointing to a valid operational member, `requestedByUid == request.auth.uid`, and `reviewedByUid == ''` / `reviewedAtMs == 0`.
   - Non-Admin `Resource` users can only create immediately active tasks for **themselves** (`assigneeId == myMemberId()`, `source in ['direct_team', 'self_initiative']`, `approvalStatus == 'not_required'`).
   - Non-admins CANNOT approve, reject, reassign, change `assigneeId` on already-assigned tasks, change `intendedAssigneeId`, change `approvalStatus`, or set `status` to `'approved'`, `'allotted'`, or `'rejected'`.
   - **Unassigned Incoming Requests & Atomic Self-Assignment**: Admin-ingested incoming requests (from Microsoft Forms or Hoora Launchpad) may enter `/tasks` with `status == 'pending'`, `assigneeId == ''`, `assigneeName == ''`, and `approvalStatus == 'not_required'`. Any operational member may atomically claim an unassigned `pending` request strictly for themselves (`existing().assigneeId == '' && incoming().assigneeId == myMemberId()`), preventing concurrent double-claims.
5. **Admin-Only Activity History, Incoming Requests & Integration Sync Logs**:
   - `/taskAuditLogs/{logId}`: Only `Admin` can read (`get`, `list`) or delete (for history clear / workspace reset). Updates are disallowed (`allow update: if false`). Authenticated operational members may append valid task event logs (`created_direct`, `submitted_for_approval`, `status_changed`, `task_completed`, `deadline_changed`, `cancelled`, or self-claim `reassigned` where `intendedAssigneeId == myMemberId()`) on creation.
   - `/incomingRequests/{requestId}` and `/syncLogs/{logId}`: Strictly restricted to `Admin` for all reads and writes (`get`, `list`, `create`, `update`, `delete`).
6. **Notification & Priority Integrity**:
   - Assignment notifications (`task_assigned`, `request_approved`, `request_rejected`, `priority_escalated`, `team_invitation`) can ONLY be created by `Admin`, guaranteeing intended assignees never receive assignment alerts prior to Admin approval.
   - Task priorities on creation are restricted to `['low', 'medium', 'high']`.
7. All `email` PII resides exclusively in `/memberContacts/{memberId}` (and `/invitations/{token}` readable only by Admin or exact email-matched invitee).
8. `createdAt` and `updatedAt` must equal `request.time`; `createdAt` and `createdByUid` are immutable on update.
9. `/workspaceSettings/{workspaceId}` is readable by Hoora members and writable exclusively by `Admin`.

## 2. Security Verification Matrix (All Must Yield PERMISSION_DENIED)
1. Unauthenticated read or write on `/tasks/{id}`.
2. Unverified email (`email_verified == false`) attempting to write `/tasks/{id}` or accept `/invitations/{token}`.
3. Any non-Admin attempting to self-assign `role: 'admin'`, create `/admins/{uid}`, or elevate role in `/userLinks/{uid}`.
4. Uninvited user attempting to create `/userLinks/{uid}`, create/claim `/members/{id}`, or list `/members`.
5. Wrong-email user or expired/revoked token attempting to read or accept `/invitations/{token}`.
6. Non-Admin attempting to add, modify, or remove any `/members/{id}` or `/invitations/{token}`.
7. Resource attempting to bypass approval by creating a task for another `assigneeId` with `status: 'approved'` or `status: 'allotted'`.
8. Resource attempting to approve or reject a `pending_approval` task via direct Firestore `updateDoc`.
9. Non-admin attempting to reassign an already-assigned task or self-assign a task to another team member.
10. Resource attempting to edit `tatDeadlineMs` on an Admin-allotted or Admin-approved task.
11. Non-Admin attempting to read/list `/taskAuditLogs`, `/incomingRequests`, or `/syncLogs`.
12. Non-Admin attempting to delete `/taskAuditLogs/{id}` or read `/memberContacts/{otherId}` (PII leak).
13. Any client attempting a Shadow Update with an unexpected ghost field (`isVerified: true`).
14. Any user creating a task or incomingRequest with `priority: 'urgent'`.
15. Two team members attempting concurrent self-assignment on an already-claimed task (`existing().assigneeId != ''`).
