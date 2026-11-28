import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CAPTION_PROPOSAL_STALE_MESSAGE, type CaptionView, type FileCaption } from '@assetforge/contracts';
import { expect, it, vi } from 'vitest';
import { CaptionReviewDialog } from '../../src/renderer/src/components/CaptionReviewDialog';
import { fakeCaptions, installFakeApi } from './fake-api';
import { nextId } from './fixtures';

const FILE_ID = nextId();

const CAPTION: CaptionView = {
  text: 'My own words',
  origin: 'manual',
  providerName: null,
  model: null,
  promptName: null,
  updatedAt: '2026-01-02T00:00:00.000Z',
};

const PROPOSAL: NonNullable<FileCaption['proposal']> = {
  text: 'A red fox in the snow',
  providerName: 'Local',
  model: 'qwen-vl',
  promptName: 'Detailed',
  createdAt: '2026-01-03T00:00:00.000Z',
};

function renderDialog(caption: CaptionView | null = CAPTION, proposal: FileCaption['proposal'] = PROPOSAL) {
  const onClose = vi.fn();
  const onDone = vi.fn();
  render(
    <CaptionReviewDialog
      open
      fileId={FILE_ID}
      caption={caption}
      proposal={proposal}
      onClose={onClose}
      onDone={onDone}
    />,
  );
  return { onClose, onDone };
}

const callsOf = (api: ReturnType<typeof installFakeApi>, channel: string) =>
  api.calls.filter((c) => c.channel === channel).map((c) => c.request);

it('review shows caption and proposal read-only with the proposal’s model and prompt', () => {
  installFakeApi(fakeCaptions({ [FILE_ID]: { caption: CAPTION, proposal: PROPOSAL } }).handlers);
  renderDialog();
  const current = screen.getByRole('region', { name: 'Current caption' });
  const proposal = screen.getByRole('region', { name: 'Proposal' });
  expect(within(current).getByText('My own words')).toBeTruthy();
  expect(within(proposal).getByText('A red fox in the snow')).toBeTruthy();
  expect(within(proposal).getByText('qwen-vl, prompt Detailed')).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
});

it('a file without a caption shows No caption beside the proposal', () => {
  installFakeApi(fakeCaptions({ [FILE_ID]: { proposal: PROPOSAL } }).handlers);
  renderDialog(null);
  expect(within(screen.getByRole('region', { name: 'Current caption' })).getByText('No caption')).toBeTruthy();
});

it('Accept sends captions:acceptProposal with the proposal’s createdAt', async () => {
  const fake = fakeCaptions({ [FILE_ID]: { caption: CAPTION, proposal: PROPOSAL } });
  const api = installFakeApi(fake.handlers);
  const { onClose, onDone } = renderDialog();
  const accept = screen.getByRole('button', { name: 'Accept' });
  expect(accept.title).toBe('Replace the caption with the proposal');
  await userEvent.click(accept);
  await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
  expect(callsOf(api, 'captions:acceptProposal')).toEqual([{ fileId: FILE_ID, createdAt: PROPOSAL.createdAt }]);
  expect(onDone.mock.calls[0]![0]).toMatchObject({ caption: { text: PROPOSAL.text, origin: 'ai' }, proposal: null });
  expect(onClose).toHaveBeenCalled();
});

it('Discard sends captions:discardProposal', async () => {
  const fake = fakeCaptions({ [FILE_ID]: { caption: CAPTION, proposal: PROPOSAL } });
  const api = installFakeApi(fake.handlers);
  const { onClose, onDone } = renderDialog();
  await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
  await waitFor(() => expect(onDone).toHaveBeenCalledWith({ caption: CAPTION, proposal: null }));
  expect(callsOf(api, 'captions:discardProposal')).toEqual([{ fileId: FILE_ID }]);
  expect(onClose).toHaveBeenCalled();
});

it('a stale answer shows its message and keeps the dialog open', async () => {
  // The stored proposal is newer than the one on screen.
  const newer = { ...PROPOSAL, createdAt: '2026-01-04T00:00:00.000Z' };
  installFakeApi(fakeCaptions({ [FILE_ID]: { caption: CAPTION, proposal: newer } }).handlers);
  const { onClose, onDone } = renderDialog();
  await userEvent.click(screen.getByRole('button', { name: 'Accept' }));
  expect((await screen.findByRole('alert')).textContent).toBe(CAPTION_PROPOSAL_STALE_MESSAGE);
  expect(onDone).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});
