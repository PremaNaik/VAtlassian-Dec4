/**
 * Install-time provisioning of the five Test Management work types.
 *
 * Runs from the app's install trigger and retried by the five-minute job until
 * it verifies. For each work type it reuses an existing non-subtask type of
 * the same name, otherwise creates it. Then, for every company-managed (classic)
 * project, it adds any missing types to the project's issue type scheme and
 * reads the scheme back to confirm. Team-managed projects keep their own types
 * and are reported, not changed.
 *
 * Nothing is removed or replaced. Existing schemes keep their types. A scheme
 * shared by several projects gets the types once, and every project that uses
 * it then offers them.
 *
 * Jira is injected (typeJira.js in production), so the tests drive the same
 * code against an in-memory site.
 */

export const WORK_TYPES = [
  { role: 'test', name: 'Test', description: 'VAtlassian test case: objective, preconditions and steps, versioned and signed.' },
  { role: 'precondition', name: 'Precondition', description: 'VAtlassian precondition: a reusable condition linked to tests.' },
  { role: 'set', name: 'Test Set', description: 'VAtlassian test set: a signed group of tests.' },
  { role: 'plan', name: 'Test Plan', description: 'VAtlassian test plan: the signed scope of tests for a campaign.' },
  { role: 'execution', name: 'Test Execution', description: 'VAtlassian test execution: runs of tests with results and sign-off.' }
];

export const MAX_ATTEMPTS = 288; // one day of five-minute runs
const PROJECTS_PER_RUN = 25;
const lc = (value) => String(value ?? '').trim().toLowerCase();

async function ensureWorkTypes(jira) {
  const found = {};
  for (const wt of WORK_TYPES) {
    const existing = (await jira.listIssueTypes()).find(t => lc(t.name) === lc(wt.name) && !t.subtask);
    if (existing) { found[wt.role] = { id: String(existing.id), created: false }; continue; }
    try {
      const created = await jira.createIssueType({ name: wt.name, description: wt.description });
      found[wt.role] = { id: String(created.id), created: true };
    } catch (error) {
      // Another run may have created it between our list and our create.
      const again = (await jira.listIssueTypes()).find(t => lc(t.name) === lc(wt.name) && !t.subtask);
      if (!again) throw error;
      found[wt.role] = { id: String(again.id), created: false };
    }
  }
  return found;
}

async function provisionProject(jira, project, typeIds) {
  if (project.style === 'next-gen') return 'TEAM_MANAGED';
  const scheme = await jira.projectIssueTypeScheme(project.id);
  if (!scheme) return 'NO_SCHEME';
  const missing = typeIds.filter(id => !scheme.issueTypeIds.includes(id));
  if (missing.length === 0) return 'ALREADY';
  await jira.addIssueTypesToScheme(scheme.id, missing);
  const after = await jira.projectIssueTypeScheme(project.id);
  return typeIds.every(id => after?.issueTypeIds.includes(id)) ? 'ADDED' : 'UNVERIFIED';
}

/**
 * One provisioning run. Resumes from the stored project cursor and stops when
 * the time budget is spent, so a large site never blows the function limit.
 */
/**
 * One project, for a project created after install (triggers/project-created.js).
 * A failure marks the state PENDING so the five-minute job retries it; the
 * retry is a full pass, which is idempotent.
 */
export async function provisionOneProject({ jira, state, projectId, now = Date.now }) {
  const prior = (await state.read()) ?? { status: 'PENDING', attempts: 0, projectCursor: 0, workTypes: null, report: {} };
  const typeMap = await ensureWorkTypes(jira);
  const typeIds = WORK_TYPES.map(wt => typeMap[wt.role].id);
  const project = await jira.getProject(projectId);
  let outcome;
  let lastError = null;
  try {
    outcome = await provisionProject(jira, { id: String(projectId), style: project?.style }, typeIds);
  } catch (error) {
    outcome = 'ERROR';
    lastError = error?.message ?? String(error);
  }
  const ok = outcome === 'ADDED' || outcome === 'ALREADY' || outcome === 'TEAM_MANAGED';
  const counts = { [outcome]: 1 };
  const report = { ...(prior.report ?? {}), lastProjectId: String(projectId), lastOutcome: outcome, lastRunAt: now() };
  if (!ok) {
    await state.write({ ...prior, status: 'PENDING', workTypes: Object.fromEntries(WORK_TYPES.map(wt => [wt.role, typeMap[wt.role].id])), report, lastError: lastError ?? outcome });
  }
  return { outcome: ok ? 'PROVISIONED' : 'RETRY', projectOutcome: outcome, counts };
}

export function createTypeProvisioner({ jira, state, now = Date.now, budgetMs = 40000, projectsPerRun = PROJECTS_PER_RUN }) {
  async function run() {
    const started = now();
    const prior = (await state.read()) ?? { status: 'PENDING', attempts: 0, projectCursor: 0, workTypes: null, report: {} };
    if (prior.status === 'COMPLETE') return { outcome: 'ALREADY_COMPLETE' };
    if (prior.attempts >= MAX_ATTEMPTS) return { outcome: 'GAVE_UP' };

    const attempts = prior.attempts + 1;
    let typeMap;
    try {
      typeMap = await ensureWorkTypes(jira);
    } catch (error) {
      await state.write({ ...prior, status: 'PENDING', attempts, lastError: error?.message ?? String(error) });
      return { outcome: 'RETRY', reason: 'WORK_TYPES' };
    }
    const typeIds = WORK_TYPES.map(wt => typeMap[wt.role].id);
    const workTypes = Object.fromEntries(WORK_TYPES.map(wt => [wt.role, typeMap[wt.role].id]));

    const counts = { ADDED: 0, ALREADY: 0, TEAM_MANAGED: 0, NO_SCHEME: 0, UNVERIFIED: 0, ERROR: 0 };
    const failedProjects = [];
    let cursor = prior.projectCursor ?? 0;
    let finished = false;
    let lastError = null;

    try {
      let processed = 0;
      while (processed < projectsPerRun && now() - started < budgetMs) {
        const page = await jira.listProjects(cursor);
        const projects = page.values ?? [];
        if (projects.length === 0) { finished = true; break; }
        let stopped = false;
        for (const project of projects) {
          if (processed >= projectsPerRun || now() - started >= budgetMs) { stopped = true; break; }
          processed += 1;
          let outcome;
          try {
            outcome = await provisionProject(jira, project, typeIds);
          } catch (error) {
            outcome = 'ERROR';
            lastError = error?.message ?? String(error);
          }
          counts[outcome] += 1;
          if (outcome === 'ERROR' || outcome === 'UNVERIFIED' || outcome === 'NO_SCHEME') {
            if (failedProjects.length < 50) failedProjects.push(String(project.id));
          }
          cursor += 1;
        }
        if (stopped) break;
        if (page.isLast) { finished = true; break; }
      }
    } catch (error) {
      lastError = error?.message ?? String(error);
    }

    const report = { counts, failedProjects, lastRunAt: now() };
    if (!finished) {
      await state.write({ status: 'PENDING', attempts, workTypes, projectCursor: cursor, report, lastError });
      return { outcome: 'PARTIAL', cursor, counts };
    }
    // A full pass is done. Failures or an unverified project mean another pass,
    // starting again from the first project (every step is idempotent).
    const ok = failedProjects.length === 0 && !lastError;
    await state.write({ status: ok ? 'COMPLETE' : 'PENDING', attempts, workTypes, projectCursor: 0, report, lastError });
    return { outcome: ok ? 'COMPLETE' : 'RETRY', counts, workTypes };
  }
  return { run };
}
