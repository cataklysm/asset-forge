import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { FileSetBar, FileSetDialogs, useAssetFileSets } from '../../src/renderer/src/components/AssetFileSets';
import { FileBrowser } from '../../src/renderer/src/components/FileBrowser';
import { NO_FILE_FILTERS } from '../../src/renderer/src/list-state';
import { NO_SELECTION } from '../../src/renderer/src/selection';
import { fakeError, installFakeApi } from './fake-api';
import { nextId } from './fixtures';

const assetId = nextId();
const setId = nextId();
const fileId = nextId();
const set = { id: setId, assetId, name: 'Shoot May', fileCount: 3, createdAt: '2026-11-30T14:00:00.000Z' };
function Harness({ ids = [fileId] }: { ids?: string[] }) {
  const sets = useAssetFileSets(assetId, 0, vi.fn());
  return (
    <>
      <FileSetBar sets={sets} onChoose={sets.choose} />
      <button onClick={() => sets.startAdding(ids)}>Group selected file</button>
      <button onClick={() => sets.removeFiles([fileId])}>Remove selected file</button>
      <FileSetDialogs sets={sets} />
    </>
  );
}

it('filters by a named set and adds files without changing another membership', async () => {
  const user = userEvent.setup();
  const api = installFakeApi({ 'fileSets:list': () => [set], 'fileSets:addFiles': () => ({ changed: 1 }) });
  render(<Harness />);
  await screen.findByRole('option', { name: 'Shoot May (3)' });
  await user.selectOptions(screen.getByLabelText('File set'), setId);
  await user.click(screen.getByText('Group selected file'));
  await user.click(screen.getByRole('button', { name: 'Add to set' }));
  await waitFor(() =>
    expect(
      api.calls.some(
        (call) => call.channel === 'fileSets:addFiles' && (call.request as { setId: string }).setId === setId,
      ),
    ).toBe(true),
  );
  expect(api.calls.some((call) => call.channel === 'fileSets:removeFiles')).toBe(false);
});

it('creates a set from selected files and keeps the dialog open when adding fails', async () => {
  const user = userEvent.setup();
  let refuse = true;
  const api = installFakeApi({
    'fileSets:list': () => [],
    'fileSets:create': ({ name }) => ({ ...set, name, fileCount: 0 }),
    'fileSets:addFiles': () => {
      if (refuse) throw fakeError('invalid_operation', 'File no longer available');
      return { changed: 1 };
    },
  });
  render(<Harness />);
  await user.click(screen.getByText('Group selected file'));
  await user.type(screen.getByRole('textbox', { name: 'Set name' }), 'Generation series');
  await user.click(screen.getByRole('button', { name: 'Add to set' }));
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'File no longer available');
  refuse = false;
  await user.click(screen.getByRole('button', { name: 'Add to set' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.calls.filter((call) => call.channel === 'fileSets:create')).toHaveLength(1);
});

it('renames a set and explains that deleting it keeps the files', async () => {
  const user = userEvent.setup();
  const api = installFakeApi({
    'fileSets:list': () => [set],
    'fileSets:rename': ({ name }) => ({ ...set, name }),
    'fileSets:delete': () => ({}),
  });
  render(<Harness />);
  await screen.findByRole('option', { name: 'Shoot May (3)' });
  await user.selectOptions(screen.getByLabelText('File set'), setId);
  await user.click(screen.getByRole('button', { name: 'Set actions' }));
  await user.click(screen.getByRole('menuitem', { name: 'Rename set' }));
  await user.clear(screen.getByRole('textbox', { name: 'Set name' }));
  await user.type(screen.getByRole('textbox', { name: 'Set name' }), 'Shoot June');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(api.calls.some((call) => call.channel === 'fileSets:rename')).toBe(true));
  await user.click(screen.getByRole('button', { name: 'Set actions' }));
  await user.click(screen.getByRole('menuitem', { name: 'Delete set' }));
  expect(
    screen.getByText('Only the grouping is deleted. The files stay in this asset and in their other sets.'),
  ).toBeTruthy();
});

it('includes set membership in list reads and whole-list analysis targets', async () => {
  const user = userEvent.setup();
  const analyse = vi.fn();
  const api = installFakeApi({ 'files:list': () => ({ items: [], total: 0 }) });
  render(
    <FileBrowser
      scope={{ kind: 'asset', assetId }}
      fileSetId={setId}
      filters={NO_FILE_FILTERS}
      onFiltersChange={vi.fn()}
      showRoleFilter
      view="grid"
      onViewChange={vi.fn()}
      selection={NO_SELECTION}
      onSelectionChange={vi.fn()}
      reloadToken={0}
      emptyText="No files"
      onOpen={vi.fn()}
      menuItems={() => []}
      analysis={{ blocked: null, onAnalyseAll: analyse }}
    />,
  );
  await waitFor(() =>
    expect(
      api.calls.some(
        (call) => call.channel === 'files:list' && (call.request as { fileSetId?: string }).fileSetId === setId,
      ),
    ).toBe(true),
  );
  await user.click(screen.getByRole('button', { name: 'Analyse all' }));
  expect(analyse).toHaveBeenCalledWith(expect.objectContaining({ fileSetId: setId }));
});

it('splits a large selection into bounded requests without dropping any file', async () => {
  const user = userEvent.setup();
  const ids = Array.from({ length: 1001 }, () => nextId());
  const api = installFakeApi({
    'fileSets:list': () => [set],
    'fileSets:addFiles': ({ fileIds }) => ({ changed: fileIds.length }),
  });
  render(<Harness ids={ids} />);
  await screen.findByRole('option', { name: 'Shoot May (3)' });
  await user.click(screen.getByText('Group selected file'));
  await user.click(screen.getByRole('button', { name: 'Add to set' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const requests = api.calls
    .filter((call) => call.channel === 'fileSets:addFiles')
    .map((call) => call.request as { fileIds: string[] });
  expect(requests.map((request) => request.fileIds.length)).toEqual([1000, 1]);
  expect(requests.flatMap((request) => request.fileIds)).toEqual(ids);
});
