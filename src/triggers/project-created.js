/**
 * Project created (avi:jira:created:project). Makes the five Test Management
 * work types available in a project created after install. Never throws: a
 * failure is recorded as PENDING and the five-minute job retries it.
 */
import { provisionOneProject } from '../testmgmt/typeProvisioning.js';
import { createJiraAppClient } from '../testmgmt/typeJira.js';
import { readProvisionState, writeProvisionState } from '../testmgmt/typeStore.js';

export function defaultProjectProvisioning(projectId) {
  return provisionOneProject({
    jira: createJiraAppClient(),
    state: { read: readProvisionState, write: (state) => writeProvisionState(state) },
    projectId
  });
}

// Forge passes (event, context). The project comes from the event payload.
export async function run(event, _context, provision = defaultProjectProvisioning) {
  const projectId = event?.project?.id;
  if (!/^\d+$/.test(String(projectId ?? ''))) return { outcome: 'IGNORED' };
  try {
    return await provision(String(projectId));
  } catch (error) {
    console.error('project-created: provisioning failed; the five-minute job will retry', error?.message ?? error);
    return { outcome: 'FAILED' };
  }
}
