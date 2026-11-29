import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { FileDropZone } from '../../src/renderer/src/components/FileDropZone';

it('keeps the drop overlay across child drag transitions with no relatedTarget', () => {
  render(
    <FileDropZone destinationName="Oak" role="reference" busy={false} onFiles={() => {}}>
      <span>Child</span>
    </FileDropZone>,
  );
  const zone = screen.getByRole('region');
  const child = screen.getByText('Child');
  const dataTransfer = { types: ['Files'], files: [] };
  fireEvent.dragEnter(zone, { dataTransfer });
  fireEvent.dragEnter(child, { dataTransfer });
  fireEvent.dragLeave(child, { dataTransfer, relatedTarget: null });
  expect(screen.getByText('Add files to Oak')).toBeTruthy();
  fireEvent.dragLeave(zone, { dataTransfer });
  expect(screen.queryByText('Add files to Oak')).toBeNull();
});

it('resets hover on Escape, blur and dragend without consuming ordinary text drops', () => {
  const onFiles = vi.fn();
  render(
    <FileDropZone destinationName="Oak" busy={false} onFiles={onFiles}>
      <span>Files</span>
    </FileDropZone>,
  );
  const zone = screen.getByRole('region');
  const dataTransfer = { types: ['Files'], files: [] };
  for (const reset of [
    () => fireEvent.keyDown(window, { key: 'Escape' }),
    () => fireEvent.blur(window),
    () => fireEvent.dragEnd(window),
  ]) {
    fireEvent.dragEnter(zone, { dataTransfer });
    expect(screen.getByText('Add files to Oak')).toBeTruthy();
    reset();
    expect(screen.queryByText('Add files to Oak')).toBeNull();
  }
  expect(fireEvent.drop(zone, { dataTransfer: { types: ['text/plain'], files: [] } })).toBe(true);
  expect(onFiles).not.toHaveBeenCalled();
});
