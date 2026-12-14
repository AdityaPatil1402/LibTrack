import { query } from '../db/pool.js';

/**
 * Appends one row to the immutable audit log. Pass `runner` (a transaction client's query) to make the
 * entry part of the same transaction as the change it records, so the two succeed or fail together.
 */
export function recordAudit({ category, action, actorUserId = null, targetType = null, targetId = null, details = null, ip = null }, runner = query) {
  return runner(
    `INSERT INTO audit_logs (category, action, actor_user_id, target_type, target_id, details, ip_address)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)`,
    [category, action, actorUserId, targetType, targetId == null ? null : String(targetId), details ? JSON.stringify(details) : null, ip || null]
  );
}

/** For security events written on a request path that must not fail because logging failed (for example a login). */
export async function recordAuditSafe(entry) {
  try {
    await recordAudit(entry);
  } catch (err) {
    console.error('Audit log write failed:', err.message);
  }
}
