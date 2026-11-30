import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { FileBrowserToolbar, type FileBrowserToolbarProps } from '../../src/renderer/src/components/FileBrowserToolbar';
import { NO_FILE_FILTERS } from '../../src/renderer/src/list-state';
import { OpenSettingsProvider } from '../../src/renderer/src/components/AnalysisDialogs';

function toolbar(patch: Partial<FileBrowserToolbarProps> = {}) {
  const onFilter = vi.fn();
  const onAnalyseAll = vi.fn();
  render(
    <FileBrowserToolbar
      total={12}
      busy={false}
      filters={NO_FILE_FILTERS}
      showRoleFilter
      view="grid"
      canClear={false}
      onClear={vi.fn()}
      onFilter={onFilter}
      onSwitchView={vi.fn()}
      onSelectAll={vi.fn()}
      analysis={{
        proposals: false,
        onToggleProposals: vi.fn(),
        caption: '',
        onCaption: vi.fn(),
        blocked: null,
        onAnalyseAll,
        onCaptionAll: vi.fn(),
      }}
      {...patch}
    />,
  );
  return { onFilter, onAnalyseAll };
}

it('keeps advanced filters out of the initial file view and opens them on request', async () => {
  const user = userEvent.setup();
  const { onFilter } = toolbar();
  expect(screen.queryByRole('combobox', { name: 'Role' })).toBeNull();
  const button = screen.getByRole('button', { name: 'Filters' });
  expect(button.getAttribute('aria-expanded')).toBe('false');
  await user.click(button);
  await user.selectOptions(screen.getByRole('combobox', { name: 'Role' }), 'reference');
  expect(onFilter).toHaveBeenCalledWith({ role: 'reference' });
  expect(screen.getByText('Caption status')).toBeTruthy();
});

it('shows active filters immediately so hidden criteria cannot silently narrow the list', () => {
  toolbar({ filters: { ...NO_FILE_FILTERS, role: 'reference' }, canClear: true });
  expect(screen.getByRole('combobox', { name: 'Role' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Clear filters' })).toBeTruthy();
});

it('hides whole-list processing actions while files are selected', () => {
  toolbar({ selectedCount: 6 });
  expect(screen.queryByRole('button', { name: 'Analyse all' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Caption all' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Select all' })).toBeTruthy();
});

it('provides a visible next step when analysis has no provider', async () => {
  const onOpenSettings = vi.fn();
  render(
    <OpenSettingsProvider onOpenSettings={onOpenSettings}>
      <FileBrowserToolbar
        total={0}
        busy={false}
        filters={NO_FILE_FILTERS}
        showRoleFilter={false}
        view="grid"
        canClear={false}
        onClear={vi.fn()}
        onFilter={vi.fn()}
        onSwitchView={vi.fn()}
        analysis={{
          proposals: false,
          onToggleProposals: vi.fn(),
          caption: '',
          onCaption: vi.fn(),
          blocked: 'No provider is configured',
          onAnalyseAll: vi.fn(),
        }}
      />
    </OpenSettingsProvider>,
  );
  expect(screen.getByText(/Set up an analysis provider/)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Set up analysis' }));
  expect(onOpenSettings).toHaveBeenCalledOnce();
});
