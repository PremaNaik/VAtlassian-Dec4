/**
 * Install-time provisioning state (src/testmgmt/typeProvisioning.js).
 *
 * One row: a VAtlassian install belongs to one Jira site. The provisioning
 * job records where it is (status, attempts, the five work type ids, the
 * project cursor) so a retry resumes instead of starting from nothing.
 */
export const TYPE_PROVISIONING_MIGRATIONS = [
  { id: 'v186_tm_provision_state', sql: `CREATE TABLE IF NOT EXISTS tm_provision_state (
    id TINYINT NOT NULL PRIMARY KEY,
    status VARCHAR(16) NOT NULL,
    attempts INT NOT NULL DEFAULT 0,
    work_types TEXT NULL,
    project_cursor INT NOT NULL DEFAULT 0,
    report TEXT NULL,
    last_error VARCHAR(255) NULL,
    updated_at BIGINT NOT NULL
  )` }
];
