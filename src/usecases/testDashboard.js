/**
 * The Test Management sidebar dashboard: how many tests, plans, sets,
 * preconditions and executions this project holds, as the viewer can see
 * them. Reads only; it changes nothing.
 */
import * as store from '../testmgmt/store.js';
import * as jira from '../testmgmt/jira.js';
import { actorFrom } from './access.js';
import { tmRespond } from '../testmgmt/messages.js';

export const DASHBOARD_TYPES = [
  { key: 'TEST', label: 'Tests', field: 'testTypeId' },
  { key: 'PLAN', label: 'Test Plans', field: 'planTypeId' },
  { key: 'SET', label: 'Test Sets', field: 'setTypeId' },
  { key: 'PRECONDITION', label: 'Preconditions', field: 'preconditionTypeId' },
  { key: 'EXECUTION', label: 'Test Executions', field: 'executionTypeId' }
];

export function createTestDashboard(deps) {
  async function summary({ payload = {}, context } = {}) {
    return tmRespond(async () => {
      actorFrom(context);
      const projectId = String(payload.projectId ?? '');
      if (!/^\d+$/.test(projectId)) return { error: 'Open Test Management from a Jira project.', reason: 'NOT_FOUND' };
      const project = await deps.readProject(projectId);
      if (!project?.enabled) return { enabled: false, projectId };
      const counts = [];
      for (const type of DASHBOARD_TYPES) {
        const typeId = project[type.field];
        if (!typeId) {
          counts.push({ key: type.key, label: type.label, configured: false, total: 0, done: 0, open: 0, complete: true });
          continue;
        }
        counts.push({ key: type.key, label: type.label, configured: true, ...(await deps.issueStatusesOfType(projectId, typeId)) });
      }
      return { enabled: true, projectId, counts };
    });
  }
  return { summary };
}

const dashboard = createTestDashboard({
  readProject: store.readProject,
  issueStatusesOfType: jira.issueStatusesOfType
});

export const testDashboardSummary = (req) => dashboard.summary(req);
