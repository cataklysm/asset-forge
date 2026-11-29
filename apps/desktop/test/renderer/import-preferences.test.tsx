import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { ImportPreferencesProvider, useImportRole } from '../../src/renderer/src/import-preferences';

function Choice({ id }: { id: string }) {
  const [role, setRole] = useImportRole(id);
  return (
    <>
      <output aria-label="Role">{role}</output>
      <button onClick={() => setRole('texture')}>Texture</button>
    </>
  );
}

it('remembers roles per asset across screen remounts, and resets with a new workspace', () => {
  const view = (workspace: string, asset: string) => (
    <ImportPreferencesProvider key={workspace}>
      <Choice key={asset} id={asset} />
    </ImportPreferencesProvider>
  );
  const mounted = render(view('one', 'oak'));
  fireEvent.click(screen.getByRole('button', { name: 'Texture' }));
  mounted.rerender(view('one', 'rock'));
  expect(screen.getByRole('status', { name: 'Role' }).textContent).toBe('reference');
  mounted.rerender(view('one', 'oak'));
  expect(screen.getByRole('status', { name: 'Role' }).textContent).toBe('texture');
  mounted.rerender(view('two', 'oak'));
  expect(screen.getByRole('status', { name: 'Role' }).textContent).toBe('reference');
});
