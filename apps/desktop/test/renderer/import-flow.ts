import { screen, within } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';

/** Opens the one source chooser, or keeps it open while a role is selected. */
export async function openImportOptions(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  const shown = screen.queryByRole('dialog', { name: 'Import options' });
  if (shown !== null) return shown;
  await user.click(await screen.findByRole('button', { name: 'Import' }));
  return screen.findByRole('dialog', { name: 'Import options' });
}

/** Chooses a source through the same visible entry point as a user. */
export async function chooseImport(user: ReturnType<typeof userEvent.setup>, source: string): Promise<void> {
  await user.click(within(await openImportOptions(user)).getByRole('button', { name: source }));
}

/** Opens the source chooser before editing its shared role control. */
export async function importRoleField(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
  return within(await openImportOptions(user)).getByRole('combobox', { name: 'Role for imported files' });
}
