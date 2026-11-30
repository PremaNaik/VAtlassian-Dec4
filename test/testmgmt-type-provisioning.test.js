import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTypeProvisioner, provisionOneProject, WORK_TYPES, MAX_ATTEMPTS } from '../src/testmgmt/typeProvisioning.js';
import { run as runProjectCreated } from '../src/triggers/project-created.js';

/** In-memory Jira site: issue types, projects, and issue type schemes. */
function fakeSite({ types = [], projects = [], schemes = {}, failProject = null, forbidden = false } = {}) {
  const site = { types: [...types], projects, schemes, created: [], schemeWrites: [], nextId: 20000, failCreateOnce: false, failProject };
  site.jira = {
    async listIssueTypes() {
      if (forbidden) { const e = new Error('403'); e.status = 403; throw e; }
      return site.types.map(t => ({ ...t }));
    },
    async createIssueType({ name, description }) {
      if (site.failCreateOnce) {
        site.failCreateOnce = false;
        // Simulate a concurrent run creating the same type first.
        site.types.push({ id: String(site.nextId++), name, subtask: false });
        throw new Error('already exists');
      }
      const t = { id: String(site.nextId++), name, subtask: false, description };
      site.types.push(t);
      site.created.push(name);
      return t;
    },
    async getProject(projectId) {
      const found = projects.find(p => String(p.id) === String(projectId));
      if (!found) { const e = new Error('404'); e.status = 404; throw e; }
      return { ...found };
    },
    async listProjects(startAt) {
      const values = projects.slice(startAt, startAt + 50);
      return { values, isLast: startAt + 50 >= projects.length, total: projects.length };
    },
    async projectIssueTypeScheme(projectId) {
      if (site.failProject != null && String(projectId) === String(site.failProject)) { const e = new Error('403'); e.status = 403; throw e; }
      const schemeId = site.schemes[projectId];
      if (!schemeId) return null;
      return { id: schemeId.id, issueTypeIds: [...schemeId.issueTypeIds] };
    },
    async addIssueTypesToScheme(schemeId, issueTypeIds) {
      site.schemeWrites.push({ schemeId, issueTypeIds });
      const scheme = Object.values(site.schemes).find(s => s.id === schemeId);
      scheme.issueTypeIds.push(...issueTypeIds);
    }
  };
  return site;
}

function memoryState(initial = null) {
  let state = initial;
  return {
    get value() { return state; },
    read: async () => (state ? { ...state } : null),
    write: async (next) => { state = { ...next }; }
  };
}

const classic = (id, extra = {}) => ({ id: String(id), key: `P${id}`, style: 'classic', ...extra });
const teamManaged = (id) => ({ id: String(id), key: `T${id}`, style: 'next-gen' });

test('creates all five work types on an empty site and records their ids', async () => {
  const site = fakeSite({ projects: [] });
  const state = memoryState();
  const result = await createTypeProvisioner({ jira: site.jira, state }).run();

  assert.equal(result.outcome, 'COMPLETE');
  assert.deepEqual(site.created, WORK_TYPES.map(wt => wt.name));
  assert.equal(state.value.status, 'COMPLETE');
  assert.deepEqual(Object.keys(state.value.workTypes).sort(), ['execution', 'plan', 'precondition', 'set', 'test']);
});

test('reuses an existing work type of the same name instead of creating a duplicate', async () => {
  const site = fakeSite({ types: [{ id: '10001', name: 'Test', subtask: false }], projects: [] });
  const state = memoryState();
  await createTypeProvisioner({ jira: site.jira, state }).run();

  assert.equal(site.created.includes('Test'), false);
  assert.equal(site.types.filter(t => t.name === 'Test').length, 1);
  assert.equal(state.value.workTypes.test, '10001');
});

test('does not reuse a subtask type with the same name', async () => {
  const site = fakeSite({ types: [{ id: '10002', name: 'Test Plan', subtask: true }], projects: [] });
  const state = memoryState();
  await createTypeProvisioner({ jira: site.jira, state }).run();

  assert.ok(site.created.includes('Test Plan'));
  assert.notEqual(state.value.workTypes.plan, '10002');
});

test('adds the missing types to a classic project scheme and verifies them', async () => {
  const site = fakeSite({ projects: [classic(1)], schemes: { 1: { id: 'S1', issueTypeIds: ['1', '2'] } } });
  const state = memoryState();
  const result = await createTypeProvisioner({ jira: site.jira, state }).run();

  assert.equal(result.outcome, 'COMPLETE');
  assert.equal(site.schemeWrites.length, 1);
  const scheme = site.schemes[1].issueTypeIds;
  for (const id of Object.values(state.value.workTypes)) assert.ok(scheme.includes(id));
  assert.deepEqual(scheme.slice(0, 2), ['1', '2'], 'existing types are kept');
});

test('a second run changes nothing (idempotent)', async () => {
  const site = fakeSite({ projects: [classic(1)], schemes: { 1: { id: 'S1', issueTypeIds: ['1'] } } });
  await createTypeProvisioner({ jira: site.jira, state: memoryState() }).run();
  const writesAfterFirst = site.schemeWrites.length;
  const createdAfterFirst = site.created.length;

  const second = await createTypeProvisioner({ jira: site.jira, state: memoryState() }).run();
  assert.equal(second.outcome, 'COMPLETE');
  assert.equal(site.schemeWrites.length, writesAfterFirst);
  assert.equal(site.created.length, createdAfterFirst);
});

test('a scheme shared by several projects is written once', async () => {
  const shared = { id: 'S1', issueTypeIds: ['1'] };
  const site = fakeSite({ projects: [classic(1), classic(2)], schemes: { 1: shared, 2: shared } });
  await createTypeProvisioner({ jira: site.jira, state: memoryState() }).run();
  assert.equal(site.schemeWrites.length, 1);
});

test('team-managed projects are reported and left alone', async () => {
  const site = fakeSite({ projects: [teamManaged(3)], schemes: {} });
  const state = memoryState();
  const result = await createTypeProvisioner({ jira: site.jira, state }).run();

  assert.equal(result.outcome, 'COMPLETE');
  assert.equal(site.schemeWrites.length, 0);
  assert.equal(state.value.report.counts.TEAM_MANAGED, 1);
});

test('a permission failure on one project keeps the state PENDING and is retried', async () => {
  const site = fakeSite({ projects: [classic(1), classic(2)], failProject: 2,
    schemes: { 1: { id: 'S1', issueTypeIds: [] }, 2: { id: 'S2', issueTypeIds: [] } } });
  const state = memoryState();
  const first = await createTypeProvisioner({ jira: site.jira, state }).run();
  assert.equal(first.outcome, 'RETRY');
  assert.equal(state.value.status, 'PENDING');
  assert.deepEqual(state.value.report.failedProjects, ['2']);

  site.failProject = null;
  const second = await createTypeProvisioner({ jira: site.jira, state }).run();
  assert.equal(second.outcome, 'COMPLETE');
  assert.equal(state.value.status, 'COMPLETE');
});

test('a 403 listing work types stays PENDING and records the error', async () => {
  const site = fakeSite({ forbidden: true, projects: [classic(1)] });
  const state = memoryState();
  const result = await createTypeProvisioner({ jira: site.jira, state }).run();
  assert.equal(result.outcome, 'RETRY');
  assert.equal(state.value.status, 'PENDING');
  assert.match(state.value.lastError, /403/);
});

test('stops at the time budget and resumes from the saved cursor', async () => {
  const projects = Array.from({ length: 5 }, (_, i) => classic(i + 1));
  const schemes = Object.fromEntries(projects.map(p => [p.id, { id: `S${p.id}`, issueTypeIds: [] }]));
  const site = fakeSite({ projects, schemes });
  const state = memoryState();
  let clock = 0;
  const provisioner = createTypeProvisioner({ jira: site.jira, state, now: () => clock, budgetMs: 1, projectsPerRun: 2 });

  const first = await provisioner.run();
  assert.equal(first.outcome, 'PARTIAL');
  assert.equal(state.value.projectCursor, 2);

  clock = 0;
  const provisioner2 = createTypeProvisioner({ jira: site.jira, state, now: () => clock, budgetMs: 1e9, projectsPerRun: 10 });
  const second = await provisioner2.run();
  assert.equal(second.outcome, 'COMPLETE');
  assert.ok(Object.values(schemes).every(s => s.issueTypeIds.length === 5));
});

test('a concurrent create of the same type is picked up instead of failing', async () => {
  const site = fakeSite({ projects: [] });
  site.failCreateOnce = true;
  const state = memoryState();
  const result = await createTypeProvisioner({ jira: site.jira, state }).run();
  assert.equal(result.outcome, 'COMPLETE');
  assert.equal(site.types.filter(t => t.name === WORK_TYPES[0].name).length, 1);
});

test('does nothing once complete, and gives up after the attempt limit', async () => {
  const site = fakeSite({ projects: [] });
  const done = memoryState({ status: 'COMPLETE', attempts: 1, projectCursor: 0 });
  assert.equal((await createTypeProvisioner({ jira: site.jira, state: done }).run()).outcome, 'ALREADY_COMPLETE');
  assert.equal(site.created.length, 0);

  const exhausted = memoryState({ status: 'PENDING', attempts: MAX_ATTEMPTS, projectCursor: 0 });
  assert.equal((await createTypeProvisioner({ jira: site.jira, state: exhausted }).run()).outcome, 'GAVE_UP');
});

test('a project created after install gets the five types in its scheme', async () => {
  const site = fakeSite({ projects: [classic(7)], schemes: { 7: { id: 'S7', issueTypeIds: ['1'] } } });
  const state = memoryState({ status: 'COMPLETE', attempts: 1, projectCursor: 0, workTypes: null, report: {} });
  const result = await provisionOneProject({ jira: site.jira, state, projectId: '7' });
  assert.equal(result.outcome, 'PROVISIONED');
  assert.equal(result.projectOutcome, 'ADDED');
  assert.equal(site.schemes[7].issueTypeIds.length, 6);
  assert.equal(state.value.status, 'COMPLETE', 'a successful project leaves the install state alone');
});

test('a team-managed project created later is left alone', async () => {
  const site = fakeSite({ projects: [teamManaged(8)], schemes: {} });
  const result = await provisionOneProject({ jira: site.jira, state: memoryState(), projectId: '8' });
  assert.equal(result.projectOutcome, 'TEAM_MANAGED');
  assert.equal(site.schemeWrites.length, 0);
});

test('a failed new project is marked PENDING so the five-minute job retries it', async () => {
  const site = fakeSite({ projects: [classic(9)], failProject: 9, schemes: { 9: { id: 'S9', issueTypeIds: [] } } });
  const state = memoryState({ status: 'COMPLETE', attempts: 1, projectCursor: 0, workTypes: null, report: {} });
  const result = await provisionOneProject({ jira: site.jira, state, projectId: '9' });
  assert.equal(result.outcome, 'RETRY');
  assert.equal(state.value.status, 'PENDING');
});

test('a project-created event without a numeric project id is ignored', async () => {
  assert.equal((await runProjectCreated({ eventType: 'avi:jira:created:project', project: {} }, {})).outcome, 'IGNORED');
});
