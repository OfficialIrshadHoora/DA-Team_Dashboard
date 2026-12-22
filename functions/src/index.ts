import * as crypto from 'node:crypto';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import {
  DocumentReference,
  FieldValue,
  getFirestore,
  Timestamp,
} from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import { onSchedule } from 'firebase-functions/v2/scheduler';

const PROJECT_ID = 'gen-lang-client-0264172943';
const DATABASE_ID = 'ai-studio-hooratechnologie-ae8b4f1b-fbae-4917-a068-b24a3625754e';
const WORKSPACE_ID = 'hoora-tech';

const RETENTION_DAYS = 365;
const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;

const COLLECTION_REQUESTS = 'publicRequests';
const SUBCOLLECTION_COMMENTS = 'comments';
const COLLECTION_IDEMPOTENCY = 'publicRequestIdempotency';
const COLLECTION_RETENTION_LOGS = 'retentionAuditLogs';
const COLLECTION_NOTIFICATIONS = 'notifications';
const COLLECTION_AUDIT_LOGS = 'taskAuditLogs';

function getDb() {
  const app = getApps().length ? getApp() : initializeApp({ projectId: PROJECT_ID });
  return getFirestore(app, DATABASE_ID);
}

async function deleteRefsInBatches(
  db: FirebaseFirestore.Firestore,
  refs: DocumentReference[]
): Promise<number> {
  let deleted = 0;
  for (let i = 0; i < refs.length; i += 400) {
    const chunk = refs.slice(i, i + 400);
    const batch = db.batch();
    for (const ref of chunk) batch.delete(ref);
    await batch.commit();
    deleted += chunk.length;
  }
  return deleted;
}

/**
 * Daily scheduled Cloud Function (runs every 24 hours at 02:30 IST).
 * Automatically removes Public Request Form responses (and linked comments,
 * idempotency markers, notifications, and audit logs) whose original
 * submission timestamp is strictly older than 365 days.
 * Internal tasks, internal task logs, and records within the latest 12 months
 * are never touched.
 */
export const cleanupExpiredPublicRequests = onSchedule(
  {
    schedule: '30 2 * * *',
    timeZone: 'Asia/Kolkata',
    region: 'asia-northeast1',
    retryCount: 3,
    memory: '256MiB',
    timeoutSeconds: 300,
  },
  async () => {
    const startedAtMs = Date.now();
    const cutoffMs = startedAtMs - RETENTION_MS;
    const runId = `ret_${startedAtMs}_${crypto.randomBytes(3).toString('hex')}`;
    const db = getDb();

    let deletedRequests = 0;
    let deletedComments = 0;
    let deletedIdempotencyKeys = 0;
    let deletedNotifications = 0;
    let deletedAuditLogs = 0;
    let deletedRetentionLogs = 0;

    try {
      while (true) {
        const expiredSnap = await db
          .collection(COLLECTION_REQUESTS)
          .where('workspaceId', '==', WORKSPACE_ID)
          .where('submittedAtMs', '<', cutoffMs)
          .orderBy('submittedAtMs', 'asc')
          .limit(50)
          .get();

        if (expiredSnap.empty) break;

        const refsToDelete: DocumentReference[] = [];
        let foundEligible = 0;

        for (const reqDoc of expiredSnap.docs) {
          const data = reqDoc.data() || {};
          const subMs = typeof data.submittedAtMs === 'number' ? data.submittedAtMs : NaN;
          const subTsMs =
            data.submittedAt instanceof Timestamp ? data.submittedAt.toMillis() : subMs;

          // Hard guard: delete ONLY records with a valid original submission timestamp strictly older than 365 days.
          if (!Number.isFinite(subMs) || subMs >= cutoffMs || subTsMs >= cutoffMs) {
            continue;
          }
          foundEligible += 1;
          const reqId = String(data.requestId || reqDoc.id);

          const commentsSnap = await reqDoc.ref.collection(SUBCOLLECTION_COMMENTS).get();
          if (!commentsSnap.empty) {
            deletedComments += await deleteRefsInBatches(
              db,
              commentsSnap.docs.map((d) => d.ref)
            );
          }

          const idemSnap = await db
            .collection(COLLECTION_IDEMPOTENCY)
            .where('requestId', '==', reqId)
            .get();
          if (!idemSnap.empty) {
            deletedIdempotencyKeys += await deleteRefsInBatches(
              db,
              idemSnap.docs.map((d) => d.ref)
            );
          }

          const notifSnap = await db
            .collection(COLLECTION_NOTIFICATIONS)
            .where('workspaceId', '==', WORKSPACE_ID)
            .where('taskId', '==', reqId)
            .get();
          if (!notifSnap.empty) {
            deletedNotifications += await deleteRefsInBatches(
              db,
              notifSnap.docs.map((d) => d.ref)
            );
          }

          const auditSnap = await db
            .collection(COLLECTION_AUDIT_LOGS)
            .where('workspaceId', '==', WORKSPACE_ID)
            .where('taskId', '==', reqId)
            .get();
          if (!auditSnap.empty) {
            deletedAuditLogs += await deleteRefsInBatches(
              db,
              auditSnap.docs.map((d) => d.ref)
            );
          }

          refsToDelete.push(reqDoc.ref);
        }

        if (refsToDelete.length > 0) {
          deletedRequests += await deleteRefsInBatches(db, refsToDelete);
        }
        if (foundEligible === 0 || expiredSnap.size < 50) break;
      }

      const staleIdemSnap = await db
        .collection(COLLECTION_IDEMPOTENCY)
        .where('workspaceId', '==', WORKSPACE_ID)
        .where('submittedAtMs', '<', cutoffMs)
        .limit(200)
        .get();
      if (!staleIdemSnap.empty) {
        deletedIdempotencyKeys += await deleteRefsInBatches(
          db,
          staleIdemSnap.docs.map((d) => d.ref)
        );
      }

      const staleLogsSnap = await db
        .collection(COLLECTION_RETENTION_LOGS)
        .where('workspaceId', '==', WORKSPACE_ID)
        .where('runAtMs', '<', cutoffMs)
        .limit(200)
        .get();
      if (!staleLogsSnap.empty) {
        deletedRetentionLogs += await deleteRefsInBatches(
          db,
          staleLogsSnap.docs.map((d) => d.ref)
        );
      }

      const summary = {
        workspaceId: WORKSPACE_ID,
        runId,
        runAtMs: startedAtMs,
        triggeredBy: 'cloud_function_schedule',
        retentionDays: RETENTION_DAYS,
        cutoffMs,
        deletedRequests,
        deletedComments,
        deletedIdempotencyKeys,
        deletedNotifications,
        deletedAuditLogs,
        deletedRetentionLogs,
        status: 'completed',
        durationMs: Date.now() - startedAtMs,
        runAt: FieldValue.serverTimestamp(),
        retentionDeleteAt: Timestamp.fromMillis(startedAtMs + RETENTION_MS),
      };

      await db.collection(COLLECTION_RETENTION_LOGS).doc(runId).set(summary);
      logger.info('Completed 12-month retention cleanup', summary);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Retention cleanup failed.';
      logger.error('12-month retention cleanup failed', { errorMessage, runId });
      await db.collection(COLLECTION_RETENTION_LOGS).doc(runId).set({
        workspaceId: WORKSPACE_ID,
        runId,
        runAtMs: startedAtMs,
        triggeredBy: 'cloud_function_schedule',
        retentionDays: RETENTION_DAYS,
        cutoffMs,
        deletedRequests,
        deletedComments,
        deletedIdempotencyKeys,
        deletedNotifications,
        deletedAuditLogs,
        deletedRetentionLogs,
        status: 'failed',
        durationMs: Date.now() - startedAtMs,
        errorMessage,
        runAt: FieldValue.serverTimestamp(),
        retentionDeleteAt: Timestamp.fromMillis(startedAtMs + RETENTION_MS),
      });
      throw err;
    }
  }
);
