import { BackupSettings } from '../components/BackupSettings';
import { Page } from '../components/Page';
import { PromptSettings } from '../components/PromptSettings';
import { ProviderSettings } from '../components/ProviderSettings';
import { SETTINGS_LABEL } from '../labels';
import { useEffect, useState } from 'react';
import { Tabs } from '../components/Tabs';

/** Settings sections keep independent drafts mounted while showing one task at a time. */
type SettingsSection = 'providers' | 'prompts' | 'backup';

/**
 * The settings: the vision providers and the analysis prompts at app level, the latter in every provider state,
 * and the backup of the open workspace.
 *
 * @param props a token that brings the Backup section into view whenever it changes; null leaves it alone
 * @returns the screen
 */
export function SettingsScreen({ focusBackup = null }: { focusBackup?: number | null }) {
  const [section, setSection] = useState<SettingsSection>(focusBackup === null ? 'providers' : 'backup');
  useEffect(() => {
    if (focusBackup !== null) setSection('backup');
  }, [focusBackup]);
  return (
    <Page title={SETTINGS_LABEL} description="Manage AI connections, analysis instructions and workspace backups.">
      <Tabs<SettingsSection>
        label="Settings sections"
        active={section}
        onChange={setSection}
        tabs={[
          { id: 'providers', label: 'Providers' },
          { id: 'prompts', label: 'Analysis prompts' },
          { id: 'backup', label: 'Backup' },
        ]}
      >
        <div className="min-h-0 flex-1 overflow-auto pt-5">
          <div hidden={section !== 'providers'}>
            <ProviderSettings />
          </div>
          <div hidden={section !== 'prompts'}>
            <PromptSettings />
          </div>
          <div hidden={section !== 'backup'}>
            <BackupSettings focusToken={section === 'backup' ? focusBackup : null} />
          </div>
        </div>
      </Tabs>
    </Page>
  );
}
