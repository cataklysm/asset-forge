import { createRoot } from 'react-dom/client';
import '../../src/renderer/src/index.css';
import { AppShell } from '../../src/renderer/src/components/AppShell';
import { DuplicatesScreen } from '../../src/renderer/src/screens/DuplicatesScreen';

/** Actual application components, with synthetic IPC data supplied by the native smoke. */
function Fixture() {
  return (
    <AppShell
      workspaceName="asset-forge"
      rootPath="Local design library"
      section="duplicates"
      busy={false}
      activeJobs={0}
      onNavigate={() => {}}
      onClose={() => {}}
    >
      <DuplicatesScreen onOpenAsset={() => {}} />
    </AppShell>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
