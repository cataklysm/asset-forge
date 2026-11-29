import { expect, it } from 'vitest';
import { NO_SELECTION, clickSelect, dropSelected, selectAll, toggleSelect } from '../../src/renderer/src/selection';

interface Row {
  id: string;
  name: string;
}
const rows: Row[] = [
  { id: 'a', name: 'One' },
  { id: 'b', name: 'Two' },
  { id: 'c', name: 'Three' },
];

it('the selection helpers work for items that are not files', () => {
  expect([...selectAll(rows).selected.keys()]).toEqual(['a', 'b', 'c']);
  const toggled = toggleSelect<Row>(NO_SELECTION, 1, (index) => rows[index] ?? null);
  expect([...toggled.selected.keys()]).toEqual(['b']);
  expect(toggled.anchor).toBe(1);
  expect(dropSelected(selectAll(rows), new Set(['b'])).selected.has('b')).toBe(false);
  expect(typeof clickSelect).toBe('function');
});
