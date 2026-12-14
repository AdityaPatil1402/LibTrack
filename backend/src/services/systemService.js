import { query, withTransaction } from '../db/pool.js';
import { HttpError } from '../utils/httpError.js';
import { escapeLike, pageInfo } from '../utils/paging.js';
import { recordAudit } from './auditService.js';
import { resetInactivityCache } from './sessionService.js';

/**
 * The ONLY settings an administrator can change, each with a defined purpose and safe range.
 * Everything else in system_config is read-only here (for example the timezone, which every calendar rule depends on).
 */
export const EDITABLE_SETTINGS = [
  { key: 'max_active_issues', label: 'Borrowing limit', unit: 'books', min: 1, max: 20, decimals: false,
    purpose: 'Most books one student can have on loan at once. Applies to new issue requests.' },
  { key: 'loan_period_days', label: 'Loan period', unit: 'days', min: 1, max: 60, decimals: false,
    purpose: 'Calendar days from issue to the due date. Applies to books issued after the change.' },
  { key: 'renewal_period_days', label: 'Renewal period', unit: 'days', min: 1, max: 60, decimals: false,
    purpose: 'Calendar days added to the existing due date on renewal. Applies to renewals after the change.' },
  { key: 'fine_per_day_inr', label: 'Fine per overdue day', unit: '₹ / day', min: 0, max: 100, decimals: true,
    purpose: 'Rate for loans that close (return or lost) after the change. Fines already finalised never change.' },
  { key: 'session_inactivity_minutes', label: 'Inactivity timeout', unit: 'minutes', min: 5, max: 120, decimals: false,
    purpose: 'Minutes without activity before a signed-in user is signed out.' },
];
const READ_ONLY_KEYS = ['library_timezone', 'max_renewals_per_issue'];

export async function getSettings() {
  const { rows } = await query(`SELECT key, value, updated_at FROM system_config`);
  const byKey = new Map(rows.map((r) => [r.key, r]));
  return {
    editable: EDITABLE_SETTINGS.map((s) => ({ ...s, value: byKey.get(s.key)?.value ?? null, updatedAt: byKey.get(s.key)?.updated_at ?? null })),
    readOnly: READ_ONLY_KEYS.map((key) => ({ key, value: byKey.get(key)?.value ?? null })),
  };
}

export async function updateSettings(changes, reason, actor, ip) {
  const defs = new Map(EDITABLE_SETTINGS.map((s) => [s.key, s]));
  const fieldErrors = {};
  for (const [key, value] of Object.entries(changes)) {
    const def = defs.get(key);
    if (!def) { fieldErrors[key] = 'This setting cannot be changed here.'; continue; }
    if (typeof value !== 'number' || !Number.isFinite(value) || (!def.decimals && !Number.isInteger(value)) || value < def.min || value > def.max) {
      fieldErrors[key] = `Enter ${def.decimals ? 'a number' : 'a whole number'} from ${def.min} to ${def.max}.`;
    }
  }
  if (Object.keys(fieldErrors).length) throw new HttpError(400, 'Some settings are not valid.', { code: 'VALIDATION', fieldErrors });
  if (Object.keys(changes).length === 0) throw new HttpError(400, 'No settings were changed.', { code: 'VALIDATION' });

  const changed = await withTransaction(async (client) => {
    const done = [];
    for (const [key, value] of Object.entries(changes)) {
      const { rows } = await client.query('SELECT value FROM system_config WHERE key = $1 FOR UPDATE', [key]);
      if (rows[0] && Number(rows[0].value) === value) continue;
      await client.query(
        `INSERT INTO system_config (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [key, JSON.stringify(value)]);
      await recordAudit({ category: 'SYSTEM', action: 'SETTING_CHANGED', actorUserId: actor.id, targetType: 'SETTING', targetId: key,
        details: { from: rows[0]?.value ?? null, to: value, reason }, ip }, (t, p) => client.query(t, p));
      done.push(key);
    }
    return done;
  });
  resetInactivityCache();
  return { changed };
}

export async function listAuditLogs({ category, action, q, page, pageSize }) {
  const params = [];
  const where = [];
  if (category) { params.push(category); where.push(`l.category = $${params.length}`); }
  if (action) { params.push(action); where.push(`l.action = $${params.length}`); }
  if (q) {
    params.push(`%${escapeLike(q)}%`);
    const n = params.length;
    where.push(`(actor.full_name ILIKE $${n} OR actor.username ILIKE $${n} OR l.action ILIKE $${n} OR l.details::text ILIKE $${n})`);
  }
  const base = `FROM audit_logs l LEFT JOIN users actor ON actor.id = l.actor_user_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''}`;
  const { rows: count } = await query(`SELECT count(*)::int AS n ${base}`, params);
  params.push(pageSize, (page - 1) * pageSize);
  const { rows } = await query(
    `SELECT l.id, l.occurred_at, l.category, l.action, l.target_type, l.target_id, l.details, host(l.ip_address) AS ip,
            actor.full_name AS actor_name, actor.username AS actor_username
       ${base} ORDER BY l.occurred_at DESC, l.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`, params);
  return {
    entries: rows.map((r) => ({ id: r.id, occurredAt: r.occurred_at, category: r.category, action: r.action, targetType: r.target_type,
      targetId: r.target_id, details: r.details, ip: r.ip, actorName: r.actor_name, actorUsername: r.actor_username })),
    ...pageInfo(count[0].n, page, pageSize),
  };
}
