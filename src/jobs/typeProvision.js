/**
 * Five-minute retry of the install-time work type provisioning. Does nothing
 * once the state is COMPLETE. Runs after migrate, so the state table exists.
 */
import { defaultProvisioner } from '../triggers/app-installed.js';

// The runner passes a deadline options object, which is not used here.
export async function run(_options = {}, provisioner = defaultProvisioner()) {
  try {
    const result = await provisioner.run();
    return { ok: result.outcome !== 'FAILED', ...result };
  } catch (error) {
    console.error('typeProvision: provisioning failed', error?.message ?? error);
    return { ok: false, error: error?.message ?? String(error) };
  }
}
