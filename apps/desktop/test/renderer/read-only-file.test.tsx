import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { FileDetailDialog } from '../../src/renderer/src/components/FileDetailDialog';
import { fileMenuItems, showsCaptionProposal, showsProposal } from '../../src/renderer/src/file-actions';
import { isReadOnlyFile } from '../../src/renderer/src/read-only-file';
import { installFakeApi } from './fake-api';
import { fileRecord } from './fixtures';

const ASSET_TRASHED = () => fileRecord({ assetTrashed: true, hasProposal: true, hasCaptionProposal: true, tags: [] });
const BOTH = () => ({ ...ASSET_TRASHED(), deletedAt: '2026-11-20T10:00:00.000Z', assetId: null });

/** Every host action filled in, so only the read-only rule can hide an entry. */
function fullActions() {
  return {
    cover: { isEffective: false, isChosen: false },
    onDetails: vi.fn(),
    onSetCover: vi.fn(),
    onDetach: vi.fn(),
    onAnalyse: vi.fn(),
    onReviewTags: vi.fn(),
    onImageToPrompt: vi.fn(),
    onCaption: vi.fn(),
    onDelete: vi.fn(),
    onRestore: vi.fn(),
    onPurge: vi.fn(),
  };
}

it('isReadOnlyFile is true for a file in the trash, a file of a trashed asset and both', () => {
  expect(isReadOnlyFile(fileRecord())).toBe(false);
  expect(isReadOnlyFile(ASSET_TRASHED())).toBe(true);
  expect(isReadOnlyFile(BOTH())).toBe(true);
});

it('a file of a trashed asset offers only Details in its menu', () => {
  const labels = fileMenuItems(ASSET_TRASHED(), fullActions()).map((item) => item.label);
  expect(labels).toEqual(['Details']);
});

it('a file that is in the trash and of a trashed asset keeps the file trash menu', () => {
  const labels = fileMenuItems(BOTH(), fullActions()).map((item) => item.label);
  expect(labels).toEqual(['Details', 'Restore', 'Delete permanently']);
});

it('the proposal markers are not shown for either kind of read-only file', () => {
  expect(showsProposal(ASSET_TRASHED())).toBe(false);
  expect(showsCaptionProposal(ASSET_TRASHED())).toBe(false);
  expect(showsProposal(BOTH())).toBe(false);
  expect(showsCaptionProposal(BOTH())).toBe(false);
  expect(showsProposal({ ...ASSET_TRASHED(), assetTrashed: false })).toBe(true);
});

/** The dialog with every action wired. */
function renderDialog(file: ReturnType<typeof ASSET_TRASHED>, actions = fullActions()) {
  render(
    <FileDetailDialog
      file={file}
      asset={null}
      actions={actions}
      roleControl={<select aria-label="Role" />}
      onFileChange={() => {}}
      onMeasured={() => {}}
      list={null}
      onClose={() => {}}
    />,
  );
  return actions;
}

it('the detail dialog of a file of a trashed asset has no editing control and ignores Delete', async () => {
  installFakeApi({ 'tags:suggest': () => [], 'captions:get': () => ({ caption: null, proposal: null }) });
  const file = { ...ASSET_TRASHED(), tags: [{ name: 'oak', displayName: 'oak', origin: 'manual' as const }] };
  const actions = renderDialog(file);
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).queryByRole('combobox', { name: 'Role' })).toBeNull();
  // The caption is shown, but cannot be edited.
  for (const box of within(dialog).queryAllByRole('textbox')) expect((box as HTMLTextAreaElement).readOnly).toBe(true);
  expect(within(dialog).queryByRole('button', { name: /Generate|Analyse|Save|Review/ })).toBeNull();
  await userEvent.setup().click(within(dialog).getByRole('button', { name: /More/ }));
  expect(screen.queryByRole('menuitem', { name: /Delete|Restore|Analyse|Open externally/ })).toBeNull();
  await userEvent.keyboard('{Escape}{Delete}');
  expect(actions.onDelete).not.toHaveBeenCalled();
  expect(actions.onPurge).not.toHaveBeenCalled();
});

it('the same dialog for an editable file does react to the Delete key', async () => {
  installFakeApi({ 'tags:suggest': () => [], 'captions:get': () => ({ caption: null, proposal: null }) });
  const actions = renderDialog(fileRecord());
  await screen.findByRole('dialog');
  await userEvent.keyboard('{Delete}');
  expect(actions.onDelete).toHaveBeenCalled();
});
