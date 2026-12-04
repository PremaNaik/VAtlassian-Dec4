import { useEffect, useState } from 'react';
import { view } from '@forge/bridge';
import { invoke } from '../lib/bridge';
import { Card, EmptyState, Loading, Page } from '../ui/primitives';
import { Notice } from '../ui/feedback';

type Count = { key: string; label: string; configured: boolean; total: number; done: number; open: number; complete: boolean };
type Summary = { error?: string; enabled?: boolean; counts?: Count[] };

/** The Test Management project page: counts of this project's test-management work items. */
export default function TestDashboard() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const ctx = await view.getContext();
        const projectId = (ctx.extension as { project?: { id?: string } }).project?.id ?? '';
        const result = await invoke<Summary>('tmdash:summary', { projectId });
        if (!active) return;
        if (result.error) setError(result.error); else setSummary(result);
      } catch {
        if (active) setError('Test Management could not be loaded. Reload the page.');
      }
    })();
    return () => { active = false; };
  }, []);

  if (error) return <Page title="Test Management"><Notice danger>{error}</Notice></Page>;
  if (!summary) return <Loading />;
  if (!summary.enabled) {
    return <Page title="Test Management"><EmptyState title="Test management is off">A VAtlassian administrator can enable it for this project under Test management.</EmptyState></Page>;
  }
  return (
    <Page title="Test Management" lead="Counts of this project's test work items that you can see.">
      <div className="tm" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
        {(summary.counts ?? []).map(c => (
          <Card key={c.key} title={c.label}>
            <div style={{ fontSize: 28, fontWeight: 600 }}>{c.configured ? `${c.complete ? '' : 'At least '}${c.total}` : '—'}</div>
            <div style={{ fontSize: 12, opacity: 0.8 }}>
              {c.configured ? `${c.open} open · ${c.done} done` : 'Not configured for this project'}
            </div>
          </Card>
        ))}
      </div>
    </Page>
  );
}
