/**
 * Install trigger (avi:forge:installed:app). Creates the five Test Management
 * work types and adds them to the company-managed projects. Never throws: a
 * failure is recorded and the five-minute job retries it (jobs/typeProvision.js).
 */
import { createTypeProvisioner } from '../testmgmt/typeProvisioning.js';
import { createJiraAppClient } from '../testmgmt/typeJira.js';
import { readProvisionState, writeProvisionState } from '../testmgmt/typeStore.js';

export function defaultProvisioner() {
  return createTypeProvisioner({
    jira: createJiraAppClient(),
    state: { read: readProvisionState, write: (state) => writeProvisionState(state) }
  });
}

// Forge passes (event, context); neither is a provisioner, so the default is used.
export async function run(_event, _context, provisioner = defaultProvisioner()) {
  try {
    return await provisioner.run();
  } catch (error) {
    console.error('app-installed: work type provisioning failed; the five-minute job will retry', error?.message ?? error);
    return { outcome: 'FAILED' };
  }
}
