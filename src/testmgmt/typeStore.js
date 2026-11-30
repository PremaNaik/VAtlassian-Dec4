import { executeQuery } from '../lib/db.js';

/**
 * Reads and writes the single tm_provision_state row. A read that fails
 * returns null (the table may not exist yet: migrations run from the
 * five-minute trigger), so the provisioner can still create the work types
 * and let a later run record the progress. A write that fails throws.
 */

const json = (value, fallback) => { try { return value == null ? fallback : JSON.parse(value); } catch { return fallback; } };

export async function readProvisionState() {
  const result = await executeQuery('SELECT * FROM tm_provision_state WHERE id = 1', []);
  if (!result.result) return null;
  const row = (result.data ?? [])[0];
  if (!row) return null;
  return {
    status: row.status, attempts: Number(row.attempts), workTypes: json(row.work_types, null),
    projectCursor: Number(row.project_cursor), report: json(row.report, {}), lastError: row.last_error ?? null
  };
}

export async function writeProvisionState(state, now = Date.now()) {
  const values = [state.status, state.attempts, JSON.stringify(state.workTypes ?? null), state.projectCursor,
    JSON.stringify(state.report ?? {}), state.lastError ? String(state.lastError).slice(0, 250) : null, now];
  const result = await executeQuery(`INSERT INTO tm_provision_state (id, status, attempts, work_types, project_cursor, report, last_error, updated_at)
    VALUES (1, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE status = VALUES(status), attempts = VALUES(attempts), work_types = VALUES(work_types),
      project_cursor = VALUES(project_cursor), report = VALUES(report), last_error = VALUES(last_error), updated_at = VALUES(updated_at)`, values);
  if (!result.result) throw new Error('tm_provision_state write failed');
}
