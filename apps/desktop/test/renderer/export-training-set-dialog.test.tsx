import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { ExportTrainingSetDialog } from '../../src/renderer/src/components/ExportTrainingSetDialog';
import { fakeError, installFakeApi, type FakeHandlers } from './fake-api';

const PREVIEW = { exportable: 5, withoutCaption: 2, unavailable: 1, bytes: 5000, withoutCaptionBytes: 2000 };

function install(handlers: FakeHandlers = {}) {
  return installFakeApi({
    'trainingSets:previewExport': () => PREVIEW,
    'dialog:pickExportDirectory': () => 'D:/out',
    'trainingSets:export': () => ({ jobId: 'job-1' }),
    ...handlers,
  });
}

function open() {
  const onStarted = vi.fn();
  render(<ExportTrainingSetDialog setId="set-1" onClose={() => {}} onStarted={onStarted} />);
  return onStarted;
}

const exportButton = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Export' });

it('a cancelled picker keeps Export disabled', async () => {
  const user = userEvent.setup();
  install({ 'dialog:pickExportDirectory': () => null });
  open();
  await screen.findByText('5 to export, 3 skipped');
  await user.click(screen.getByRole('button', { name: 'Choose folder' }));
  expect(exportButton().disabled).toBe(true);
  expect((screen.getByRole('textbox', { name: 'Export folder' }) as HTMLInputElement).value).toBe('');
});

it('a chosen folder enables Export and shows the path read-only', async () => {
  const user = userEvent.setup();
  install();
  open();
  await screen.findByText('5 to export, 3 skipped');
  await user.click(screen.getByRole('button', { name: 'Choose folder' }));
  const folder = (await screen.findByDisplayValue('D:/out')) as HTMLInputElement;
  expect(folder.readOnly).toBe(true);
  expect(exportButton().disabled).toBe(false);
});

it('the counts switch with the choice for files without a caption', async () => {
  const user = userEvent.setup();
  install();
  open();
  expect(await screen.findByText('5 to export, 3 skipped')).toBeTruthy();
  await user.click(screen.getByRole('radio', { name: 'Export with an empty text' }));
  expect(screen.getByText('7 to export, 1 skipped')).toBeTruthy();
  await user.click(screen.getByRole('radio', { name: 'Skip' }));
  expect(screen.getByText('5 to export, 3 skipped')).toBeTruthy();
});

it('Export stays disabled with nothing to export', async () => {
  const user = userEvent.setup();
  install({
    'trainingSets:previewExport': () => ({
      ...PREVIEW,
      exportable: 0,
      withoutCaption: 0,
      bytes: 0,
      withoutCaptionBytes: 0,
    }),
  });
  open();
  await screen.findByText('0 to export, 1 skipped');
  await user.click(screen.getByRole('button', { name: 'Choose folder' }));
  await screen.findByDisplayValue('D:/out');
  expect(exportButton().disabled).toBe(true);
});

it('the start sends the set, the folder and the choice', async () => {
  const user = userEvent.setup();
  const api = install();
  const onStarted = open();
  await screen.findByText('5 to export, 3 skipped');
  await user.click(screen.getByRole('radio', { name: 'Export with an empty text' }));
  await user.click(screen.getByRole('button', { name: 'Choose folder' }));
  await screen.findByDisplayValue('D:/out');
  await user.click(exportButton());
  await waitFor(() => expect(onStarted).toHaveBeenCalledWith('job-1'));
  expect(api.calls.filter((c) => c.channel === 'trainingSets:export').map((c) => c.request)).toEqual([
    { setId: 'set-1', directory: 'D:/out', missingCaption: 'empty' },
  ]);
});

it('an export that is already running is refused inside the dialog', async () => {
  const user = userEvent.setup();
  install({
    'trainingSets:export': () => {
      throw fakeError('invalid_operation', 'This training set is already being exported');
    },
  });
  const onStarted = open();
  await screen.findByText('5 to export, 3 skipped');
  await user.click(screen.getByRole('button', { name: 'Choose folder' }));
  await screen.findByDisplayValue('D:/out');
  await user.click(exportButton());
  const alert = await screen.findByRole('alert');
  expect(within(alert).getByText('This training set is already being exported')).toBeTruthy();
  expect(onStarted).not.toHaveBeenCalled();
});
