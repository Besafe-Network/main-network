import os from 'os';
import { EnforcementJob, Log } from '../shared/models';

export type EnforcementJobType = 'discord-ban' | 'discord-unban' | 'vrchat-ban' | 'vrchat-unban' | 'custom-ban' | 'custom-unban';

export interface EnforcementExecutor {
  (type: EnforcementJobType, payload: any): Promise<void>;
}

const INSTANCE_ID = `${os.hostname()}-${process.pid}`;
const POLL_IDLE_MS = 3000;
const STALE_CLAIM_MS = 5 * 60 * 1000;
const RETRY_BASE_MS = 30 * 1000;

let executor: EnforcementExecutor | null = null;
let running = false;
let draining = false;
let wakeTimer: NodeJS.Timeout | null = null;

export function initEnforcementQueue(exec: EnforcementExecutor) {
  executor = exec;
}

// Enqueue a ban/unban enforcement job. Jobs per target form an ordered command
// stream (FIFO by createdAt), so duplicates are intentionally NOT dropped:
// interleaved ban/unban sequences must replay in order to reach the correct
// final state, and repeat enforcement is idempotent anyway. Falls back to
// direct fire-and-forget execution if the database write fails so enforcement
// is never silently lost.
export async function enqueueEnforcement(type: EnforcementJobType, payload: any, targetId: string): Promise<void> {
  const dedupeKey = `${type}:${targetId}`;
  try {
    await new EnforcementJob({
      type,
      payload,
      dedupeKey,
      runAfter: new Date()
    }).save();
    wakeProcessor();
  } catch (err: any) {
    console.error(`[EnforcementQueue] Failed to enqueue ${dedupeKey}, executing inline:`, err?.message || err);
    if (executor) {
      void Promise.resolve()
        .then(() => executor!(type, payload))
        .catch((e) => console.error(`[EnforcementQueue] Inline fallback failed for ${dedupeKey}:`, e));
    }
  }
}

export function wakeProcessor() {
  if (!running || draining) return;
  if (wakeTimer) {
    clearTimeout(wakeTimer);
    wakeTimer = null;
  }
  void drainQueue();
}

export function startEnforcementProcessor() {
  if (running) return;
  running = true;
  console.log(`[EnforcementQueue] Processor started (${INSTANCE_ID})`);
  void recoverStaleJobs();
  void drainQueue();
}

export function stopEnforcementProcessor() {
  running = false;
  if (wakeTimer) {
    clearTimeout(wakeTimer);
    wakeTimer = null;
  }
}

// Reset jobs whose worker died mid-processing back to pending.
async function recoverStaleJobs() {
  try {
    const staleBefore = new Date(Date.now() - STALE_CLAIM_MS);
    const result = await EnforcementJob.updateMany(
      { status: 'processing', claimedAt: { $lt: staleBefore } },
      { $set: { status: 'pending' }, $unset: { claimedBy: '', claimedAt: '' } }
    );
    if ((result as any)?.modifiedCount > 0) {
      console.warn(`[EnforcementQueue] Recovered ${(result as any).modifiedCount} stale job(s)`);
    }
  } catch (err: any) {
    console.error('[EnforcementQueue] Stale recovery failed:', err?.message || err);
  }
}

async function claimNextJob(): Promise<any | null> {
  try {
    return await EnforcementJob.findOneAndUpdate(
      { status: 'pending', runAfter: { $lte: new Date() } },
      { $set: { status: 'processing', claimedBy: INSTANCE_ID, claimedAt: new Date() } },
      { sort: { createdAt: 1 }, returnDocument: 'after' }
    );
  } catch (err: any) {
    console.error('[EnforcementQueue] Claim failed:', err?.message || err);
    return null;
  }
}

async function drainQueue() {
  if (!running || draining || !executor) return;
  draining = true;
  try {
    for (;;) {
      if (!running) break;
      const job = await claimNextJob();
      if (!job) break;

      try {
        await executor(job.type, job.payload || {});
        await EnforcementJob.updateOne(
          { _id: job._id },
          { $set: { status: 'done', finishedAt: new Date() }, $unset: { claimedBy: '', claimedAt: '' } }
        );
      } catch (err: any) {
        const attempts = (job.attempts || 0) + 1;
        const exhausted = attempts >= (job.maxAttempts || 5);
        const backoffMs = RETRY_BASE_MS * Math.pow(2, attempts - 1);
        await EnforcementJob.updateOne(
          { _id: job._id },
          {
            $set: {
              status: exhausted ? 'failed' : 'pending',
              attempts,
              lastError: String(err?.message || err || 'unknown error').slice(0, 500),
              ...(exhausted ? { finishedAt: new Date() } : { runAfter: new Date(Date.now() + backoffMs) })
            },
            $unset: { claimedBy: '', claimedAt: '' }
          }
        ).catch(() => null);
        console.error(`[EnforcementQueue] Job ${job.dedupeKey} failed (attempt ${attempts}${exhausted ? ', giving up' : ', will retry'}):`, err?.message || err);
        if (exhausted) {
          await new Log({
            action: 'ENFORCEMENT_JOB_FAILED',
            adminId: 'system',
            targetId: job.dedupeKey,
            details: `Enforcement job ${job.type} for ${job.dedupeKey} failed permanently after ${attempts} attempts: ${err?.message || err}`
          }).save().catch(() => null);
        }
      }
    }
  } finally {
    draining = false;
    if (running) {
      wakeTimer = setTimeout(() => {
        wakeTimer = null;
        void recoverStaleJobs().finally(() => drainQueue());
      }, POLL_IDLE_MS);
    }
  }
}
