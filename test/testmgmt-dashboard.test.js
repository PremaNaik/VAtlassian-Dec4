import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestDashboard, DASHBOARD_TYPES } from '../src/usecases/testDashboard.js';

const context = { accountId: 'viewer-1' };
const enabledProject = {
  enabled: true, projectId: '100', testTypeId: '1', executionTypeId: '2', planTypeId: '3', setTypeId: '4', preconditionTypeId: '5'
};

function dashboardWith({ project = enabledProject, counts = {} } = {}) {
  const calls = [];
  const deps = {
    readProject: async () => project,
    issueStatusesOfType: async (projectId, typeId) => {
      calls.push([projectId, typeId]);
      return counts[typeId] ?? { total: 0, done: 0, open: 0, complete: true };
    }
  };
  return { dashboard: createTestDashboard(deps), calls };
}

test('dashboard lists one count per test-management type, in order', async () => {
  const { dashboard } = dashboardWith({ counts: { 1: { total: 7, done: 3, open: 4, complete: true } } });
  const result = await dashboard.summary({ payload: { projectId: '100' }, context });
  assert.equal(result.enabled, true);
  assert.deepEqual(result.counts.map(c => c.key), DASHBOARD_TYPES.map(t => t.key));
  const tests = result.counts.find(c => c.key === 'TEST');
  assert.deepEqual({ total: tests.total, done: tests.done, open: tests.open, complete: tests.complete }, { total: 7, done: 3, open: 4, complete: true });
});

test('a project with test management off shows nothing and reads no counts', async () => {
  const { dashboard, calls } = dashboardWith({ project: { enabled: false } });
  const result = await dashboard.summary({ payload: { projectId: '100' }, context });
  assert.deepEqual(result, { enabled: false, projectId: '100' });
  assert.equal(calls.length, 0);
});

test('an unconfigured type reports zero without a Jira search', async () => {
  const { dashboard, calls } = dashboardWith({ project: { ...enabledProject, setTypeId: null } });
  const result = await dashboard.summary({ payload: { projectId: '100' }, context });
  const sets = result.counts.find(c => c.key === 'SET');
  assert.equal(sets.configured, false);
  assert.equal(sets.total, 0);
  assert.equal(calls.some(([, typeId]) => typeId === null), false);
});

test('a capped count is passed through as incomplete', async () => {
  const { dashboard } = dashboardWith({ counts: { 2: { total: 500, done: 120, open: 380, complete: false } } });
  const result = await dashboard.summary({ payload: { projectId: '100' }, context });
  const executions = result.counts.find(c => c.key === 'EXECUTION');
  assert.equal(executions.complete, false);
  assert.equal(executions.total, 500);
});

test('a missing project id is refused before any read', async () => {
  const { dashboard, calls } = dashboardWith();
  const result = await dashboard.summary({ payload: { projectId: 'abc' }, context });
  assert.ok(result.error);
  assert.equal(calls.length, 0);
});

test('a request without an identity is refused', async () => {
  const { dashboard } = dashboardWith();
  const result = await dashboard.summary({ payload: { projectId: '100' }, context: {} });
  assert.ok(result.error);
});
