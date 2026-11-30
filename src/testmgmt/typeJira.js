import api, { route } from '@forge/api';

/**
 * Jira calls for typeProvisioning.js, all as the app. Provisioning runs with no
 * user present (install trigger, five-minute job), and it needs the
 * manage:jira-configuration scope, which the manifest already grants.
 * A 403 right after install is normal: the trigger reports it and the job retries.
 */

const forge = api?.asApp ? api : api.default;

async function json(response, label) {
  if (!response?.ok) {
    const error = new Error(`${label} failed with HTTP ${response?.status}`);
    error.status = response?.status;
    throw error;
  }
  return response.status === 204 ? null : response.json();
}

const post = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const put = (body) => ({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

export function createJiraAppClient() {
  return {
    async listIssueTypes() {
      return json(await forge.asApp().requestJira(route`/rest/api/3/issuetype`), 'list issue types');
    },
    async createIssueType({ name, description }) {
      return json(await forge.asApp().requestJira(route`/rest/api/3/issuetype`,
        post({ name, description, type: 'standard' })), 'create issue type');
    },
    async getProject(projectId) {
      return json(await forge.asApp().requestJira(route`/rest/api/3/project/${projectId}`), 'read project');
    },
    async listProjects(startAt) {
      return json(await forge.asApp().requestJira(route`/rest/api/3/project/search?startAt=${startAt}&maxResults=50`),
        'list projects');
    },
    async projectIssueTypeScheme(projectId) {
      const data = await json(await forge.asApp().requestJira(
        route`/rest/api/3/issuetypescheme/project?projectId=${projectId}`), 'read project issue type scheme');
      const scheme = data?.values?.[0]?.issueTypeScheme;
      if (!scheme) return null;
      return { id: String(scheme.id), issueTypeIds: (scheme.issueTypeIds ?? []).map(String) };
    },
    async addIssueTypesToScheme(schemeId, issueTypeIds) {
      return json(await forge.asApp().requestJira(route`/rest/api/3/issuetypescheme/${schemeId}/issuetype`,
        put({ issueTypeIds })), 'add issue types to scheme');
    }
  };
}
