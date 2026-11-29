import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { FileTrainingSets } from '../../src/renderer/src/components/FileTrainingSets';
import { fakeError, installFakeApi } from './fake-api';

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
