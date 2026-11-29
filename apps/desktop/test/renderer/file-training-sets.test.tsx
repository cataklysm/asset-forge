import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { FileRecord } from '@assetforge/contracts';
import { expect, it, vi } from 'vitest';
import { FileDetailDialog } from '../../src/renderer/src/components/FileDetailDialog';
import { useAddToTrainingSet } from '../../src/renderer/src/use-add-to-training-set';
import { FileTrainingSets } from '../../src/renderer/src/components/FileTrainingSets';
import { fakeError, installFakeApi } from './fake-api';
import { fileRecord, nextId, pageOf } from './fixtures';

it('lists the sets of the file and opens one through the callback', async () => {
  installFakeApi({ 'trainingSets:forFile': () => [{ id: 's1', name: 'Oak set' }] });
  const onOpenSet = vi.fn();
  const user = userEvent.setup();
  render(<FileTrainingSets fileId="f1" onOpenSet={onOpenSet} />);
  expect(await screen.findByRole('heading', { name: 'Training sets' })).toBeTruthy();
  await user.click(screen.getByText('Oak set'));
  expect(onOpenSet).toHaveBeenCalledWith('s1');
});

it('shows plain names without a callback', async () => {
  installFakeApi({ 'trainingSets:forFile': () => [{ id: 's1', name: 'Oak set' }] });
  render(<FileTrainingSets fileId="f1" />);
  expect(await screen.findByText('Oak set')).toBeTruthy();
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Oak set' })).toBeNull();
});

it('renders nothing for a file in no set', async () => {
  const api = installFakeApi({ 'trainingSets:forFile': () => [] });
  const { container } = render(<FileTrainingSets fileId="f1" />);
  await waitFor(() => expect(api.calls.length).toBe(1));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(container.textContent).toBe('');
});

it('renders nothing when the sets cannot be loaded', async () => {
  const api = installFakeApi({
    'trainingSets:forFile': () => {
      throw fakeError('internal_error', 'broken');
    },
  });
  const { container } = render(<FileTrainingSets fileId="f1" />);
  await waitFor(() => expect(api.calls.length).toBe(1));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(container.textContent).toBe('');
});

function DetailHarness({ file }: { file: FileRecord }) {
  const addToSet = useAddToTrainingSet();
  return (
    <div>
      <FileDetailDialog
        file={file}
        asset={null}
        actions={{ cover: null, onAddToTrainingSet: () => addToSet.start([file]) }}
        roleControl={null}
        onFileChange={() => {}}
        onMeasured={() => {}}
        setsToken={addToSet.addedToken}
        list={null}
        onClose={() => {}}
      />
      {addToSet.dialog}
    </div>
  );
}

it('reloads the sets in the details column after the open file was added through the menu', async () => {
  const file = fileRecord();
  let members: { id: string; name: string }[] = [];
  const oak = { id: nextId(), name: 'Oak set', description: '', memberCount: 0, updatedAt: '2026-01-01T10:00:00.000Z' };
  installFakeApi({
    'tags:suggest': () => [],
    'trainingSets:forFile': () => members,
    'trainingSets:list': () => pageOf([oak]),
    'trainingSets:addFiles': ({ fileIds }) => {
      members = [{ id: oak.id, name: oak.name }];
      return { items: fileIds.map((fileId) => ({ fileId, error: null })), added: fileIds.length };
    },
  });
  const user = userEvent.setup();
  render(<DetailHarness file={file} />);
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Training sets' })).toBeNull());
  await user.click(screen.getByRole('button', { name: 'More' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Add to training set' }));
  await user.click(await screen.findByRole('combobox', { name: 'Search training sets' }));
  await user.click(await screen.findByRole('option', { name: 'Oak set' }));
  expect(await screen.findByRole('heading', { name: 'Training sets' })).toBeTruthy();
  expect(screen.getByText('Oak set')).toBeTruthy();
});
