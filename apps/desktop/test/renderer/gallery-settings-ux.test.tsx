import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { AssetToolbar } from '../../src/renderer/src/components/AssetToolbar';
import { ProviderSettings } from '../../src/renderer/src/components/ProviderSettings';
import { SettingsScreen } from '../../src/renderer/src/screens/SettingsScreen';
import { ProviderSettingsProvider } from '../../src/renderer/src/provider-context';
import { AnalysisPromptsProvider } from '../../src/renderer/src/analysis-prompts-context';
import { NO_FILTERS } from '../../src/renderer/src/list-state';
import { fakeProviders, installFakeApi, providerView } from './fake-api';

function gallery(patch: Partial<Parameters<typeof AssetToolbar>[0]> = {}) {
  installFakeApi({ 'projects:list': () => ({ items: [], total: 0 }), 'tags:suggest': () => [] });
  const onFilterChange = vi.fn();
  const onSelectAll = vi.fn();
  render(
    <AssetToolbar
      filters={NO_FILTERS}
      onFilterChange={onFilterChange}
      types={[]}
      analysisBlocked={null}
      onAnalyseAll={vi.fn()}
      onCaptionAll={vi.fn()}
      view="grid"
      onSwitchView={vi.fn()}
      total={12}
      busy={false}
      errors={[]}
      started={null}
      onDismissStarted={vi.fn()}
      onSelectAll={onSelectAll}
      {...patch}
    />,
  );
  return { onFilterChange, onSelectAll };
}

it('starts the gallery with browsing controls and puts secondary filters behind a disclosure', async () => {
  const user = userEvent.setup();
  const { onSelectAll } = gallery();
  expect(screen.queryByRole('combobox', { name: 'Status' })).toBeNull();
  expect(screen.getByRole('combobox', { name: 'File type' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Select all' }));
  expect(onSelectAll).toHaveBeenCalledOnce();
  await user.click(screen.getByRole('button', { name: 'Filters' }));
  expect(screen.getByRole('combobox', { name: 'Status' })).toBeTruthy();
});

it('makes the gallery file mode explicit and returns to assets without dropping other filters', async () => {
  const { onFilterChange } = gallery({
    filters: { ...NO_FILTERS, fileKind: 'image', status: 'in_review' },
    fileView: { proposals: false, caption: '', onToggleProposals: vi.fn(), onCaption: vi.fn() },
  });
  expect(screen.getByText('Browsing image files')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Back to assets' }));
  expect(onFilterChange).toHaveBeenCalledWith({ fileKind: '', proposals: false, caption: '' });
});

function settings(focusBackup: number | null = null) {
  const fake = fakeProviders({ providers: [providerView({ name: 'Studio provider' })] });
  const api = installFakeApi(fake.handlers);
  const tree = (focus: number | null) => (
    <ProviderSettingsProvider>
      <AnalysisPromptsProvider>
        <SettingsScreen focusBackup={focus} />
      </AnalysisPromptsProvider>
    </ProviderSettingsProvider>
  );
  return { ...render(tree(focusBackup)), tree, api };
}

it('separates settings sections and keeps provider drafts while switching sections', async () => {
  const user = userEvent.setup();
  settings();
  await screen.findByDisplayValue('Studio provider');
  expect(screen.queryByRole('heading', { name: 'Analysis prompts' })).toBeNull();
  await user.type(screen.getByRole('textbox', { name: 'Name' }), ' draft');
  await user.click(screen.getByRole('tab', { name: 'Analysis prompts' }));
  expect(await screen.findByRole('heading', { name: 'Analysis prompts' })).toBeTruthy();
  const promptText = screen.getByRole('textbox', { name: 'Text' });
  await user.type(promptText, ' Keep this draft.');
  const keptText = (promptText as HTMLTextAreaElement).value;
  await user.click(screen.getByRole('tab', { name: 'Providers' }));
  expect(screen.getByDisplayValue('Studio provider draft')).toBeTruthy();
  await user.click(screen.getByRole('tab', { name: 'Analysis prompts' }));
  expect((screen.getByRole('textbox', { name: 'Text' }) as HTMLTextAreaElement).value).toBe(keptText);
});

it('opens backup directly from an external focus request, including a later request', async () => {
  const user = userEvent.setup();
  const mounted = settings(1);
  expect(screen.getByRole('tab', { name: 'Backup' }).getAttribute('aria-selected')).toBe('true');
  await user.click(screen.getByRole('tab', { name: 'Providers' }));
  mounted.rerender(mounted.tree(2));
  await waitFor(() => expect(screen.getByRole('tab', { name: 'Backup' }).getAttribute('aria-selected')).toBe('true'));
});

it('keeps advanced provider options collapsed and checks the saved connection explicitly', async () => {
  const user = userEvent.setup();
  const provider = providerView();
  const fake = fakeProviders({ providers: [provider] });
  const api = installFakeApi(fake.handlers);
  render(
    <ProviderSettingsProvider>
      <ProviderSettings />
    </ProviderSettingsProvider>,
  );
  await screen.findByDisplayValue(provider.baseUrl);
  const summary = screen.getByText('Advanced options', { selector: 'summary' });
  expect(summary.closest('details')!.open).toBe(false);
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Check connection' }) as HTMLButtonElement).disabled).toBe(false),
  );
  await user.click(screen.getByRole('button', { name: 'Check connection' }));
  await waitFor(() =>
    expect(
      api.calls.some(
        (call) => call.channel === 'providers:listModels' && (call.request as { refresh?: boolean }).refresh === true,
      ),
    ).toBe(true),
  );
  await user.click(summary);
  expect(within(summary.closest('details')!).getByLabelText('Timeout (s)')).toBeTruthy();
  await user.type(screen.getByRole('textbox', { name: 'Base URL' }), '/new');
  expect((screen.getByRole('button', { name: 'Check connection' }) as HTMLButtonElement).disabled).toBe(true);
});
