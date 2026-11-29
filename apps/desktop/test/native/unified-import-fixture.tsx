import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/renderer/src/index.css';
import { AppShell } from '../../src/renderer/src/components/AppShell';
import { AssetScreen } from '../../src/renderer/src/screens/AssetScreen';
import { InboxScreen } from '../../src/renderer/src/screens/InboxScreen';
import { JobsScreen } from '../../src/renderer/src/screens/JobsScreen';
import { NO_FILE_FILTERS, type AssetTab, type InboxListState } from '../../src/renderer/src/list-state';
import { ImportPreferencesProvider } from '../../src/renderer/src/import-preferences';

/** Real components and production preload; the main smoke supplies synthetic IPC responses. */
function Fixture() {
  const [busy, setBusy] = useState(false);
  const [inbox, setInbox] = useState(false);
  const [jobs, setJobs] = useState(false);
  const [tab, setTab] = useState<AssetTab>('files');
  const [state, setState] = useState<InboxListState>({ filters: NO_FILE_FILTERS, scrollOffset: 0 });
  return (
    <ImportPreferencesProvider>
      <AppShell
        workspaceName="Design workspace"
        rootPath="Local test workspace"
        section={jobs ? 'jobs' : inbox ? 'inbox' : 'assets'}
        busy={busy}
        activeJobs={0}
        onNavigate={(section) => {
          setInbox(section === 'inbox');
          setJobs(section === 'jobs');
        }}
        onClose={() => {}}
      >
        {jobs ? (
          <JobsScreen />
        ) : inbox ? (
          <InboxScreen state={state} onStateChange={setState} onBusyChange={setBusy} />
        ) : (
          <AssetScreen
            id="11111111-1111-4111-8111-111111111111"
            tab={tab}
            onTabChange={setTab}
            onBack={() => {}}
            onOpenAsset={() => {}}
            onOpenProject={() => {}}
            onBusyChange={setBusy}
          />
        )}
      </AppShell>
    </ImportPreferencesProvider>
  );
}

createRoot(document.getElementById('root')!).render(<Fixture />);
