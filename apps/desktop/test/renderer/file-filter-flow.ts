import { fireEvent, screen } from '@testing-library/react';

/** Opens the file filter disclosure before exercising an advanced filter. */
export async function openFileFilters(): Promise<void> {
  const trigger = await screen.findByRole('button', { name: 'Filters' });
  if (trigger.getAttribute('aria-expanded') === 'false') fireEvent.click(trigger);
}
