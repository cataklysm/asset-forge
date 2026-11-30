import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/** Opens the gallery processing menu before selecting a whole-list action. */
export async function openGalleryProcess(): Promise<void> {
  const trigger = await screen.findByRole('button', { name: 'Process' });
  if (trigger.getAttribute('aria-expanded') === 'false') await userEvent.click(trigger);
}
