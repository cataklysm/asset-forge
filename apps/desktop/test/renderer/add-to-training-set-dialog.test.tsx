import type { TrainingSetSummary } from '@assetforge/contracts';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { AddToTrainingSetDialog } from '../../src/renderer/src/components/AddToTrainingSetDialog';
import { fakeError, installFakeApi } from './fake-api';
import { nextId, pageOf } from './fixtures';

function summary(name: string): TrainingSetSummary {
  return { id: nextId(), name, description: '', memberCount: 0, updatedAt: '2026-01-01T10:00:00.000Z' };
}

const added = (fileIds: readonly string[]) => ({
  items: fileIds.map((fileId) => ({ fileId, error: null })),
  added: fileIds.length,
});

it('picks an existing set, adds the files, reports the answer and closes', async () => {
  const oak = summary('Oak set');
  const api = installFakeApi({
    'trainingSets:list': () => pageOf([oak]),
    'trainingSets:addFiles': ({ fileIds }) => added(fileIds),
  });
  const onClose = vi.fn();
  const onAdded = vi.fn();
  const user = userEvent.setup();
  render(<AddToTrainingSetDialog fileIds={['f1', 'f2']} onClose={onClose} onAdded={onAdded} />);
  expect(screen.getByRole('dialog', { name: 'Add 2 files to a training set' })).toBeTruthy();
  await user.click(screen.getByRole('combobox', { name: 'Search training sets' }));
  await user.click(await screen.findByRole('option', { name: 'Oak set' }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(api.calls.find((c) => c.channel === 'trainingSets:addFiles')?.request).toEqual({
    setId: oak.id,
    fileIds: ['f1', 'f2'],
  });
  expect(onAdded).toHaveBeenCalledWith(added(['f1', 'f2']));
});

it('creates a set from the typed name and adds the files to it', async () => {
  const api = installFakeApi({
    'trainingSets:list': () => pageOf([]),
    'trainingSets:create': ({ name }) => ({
      ...summary(name),
      id: 'new-set',
      withoutCaption: 0,
      unavailable: 0,
      createdAt: '2026-01-01T10:00:00.000Z',
    }),
    'trainingSets:addFiles': ({ fileIds }) => added(fileIds),
  });
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(<AddToTrainingSetDialog fileIds={['f1']} onClose={onClose} />);
  const newButton = screen.getByRole('button', { name: 'New training set' });
  expect((newButton as HTMLButtonElement).disabled).toBe(true);
  await user.type(screen.getByRole('textbox', { name: 'Name of the new training set' }), '  Fresh set ');
  await user.click(newButton);
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(api.calls.find((c) => c.channel === 'trainingSets:create')?.request).toEqual({
    name: 'Fresh set',
    description: '',
  });
  expect(api.calls.find((c) => c.channel === 'trainingSets:addFiles')?.request).toEqual({
    setId: 'new-set',
    fileIds: ['f1'],
  });
});

it('stays open and names the refused files when some are refused', async () => {
  const oak = summary('Oak set');
  installFakeApi({
    'trainingSets:list': () => pageOf([oak]),
    'trainingSets:addFiles': () => ({
      items: [
        { fileId: 'f1', error: null },
        { fileId: 'f2', error: { code: 'invalid_operation', message: 'The file is in the trash' } },
      ],
      added: 1,
    }),
  });
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(<AddToTrainingSetDialog fileIds={['f1', 'f2']} nameOf={(id) => `name-${id}`} onClose={onClose} />);
  await user.click(screen.getByRole('combobox', { name: 'Search training sets' }));
  await user.click(await screen.findByRole('option', { name: 'Oak set' }));
  expect(await screen.findByText('1 added, 1 failed')).toBeTruthy();
  expect(screen.getByText(/name-f2/)).toBeTruthy();
  expect(onClose).not.toHaveBeenCalled();
});

it('shows a thrown refusal as an alert and stays open', async () => {
  const oak = summary('Oak set');
  installFakeApi({
    'trainingSets:list': () => pageOf([oak]),
    'trainingSets:addFiles': () => {
      throw fakeError('invalid_operation', 'This training set cannot take more files');
    },
  });
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(<AddToTrainingSetDialog fileIds={['f1']} onClose={onClose} />);
  await user.click(screen.getByRole('combobox', { name: 'Search training sets' }));
  await user.click(await screen.findByRole('option', { name: 'Oak set' }));
  expect((await screen.findByRole('alert')).textContent).toContain('This training set cannot take more files');
  expect(onClose).not.toHaveBeenCalled();
});

it('Cancel closes without a request', async () => {
  const api = installFakeApi({ 'trainingSets:list': () => pageOf([]) });
  const onClose = vi.fn();
  const user = userEvent.setup();
  render(<AddToTrainingSetDialog fileIds={['f1']} onClose={onClose} />);
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(onClose).toHaveBeenCalled();
  expect(api.calls.some((c) => c.channel === 'trainingSets:addFiles')).toBe(false);
});
