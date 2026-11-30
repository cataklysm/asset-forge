import { expect, it } from 'vitest';
import { createAsset, createFileSet, listFileSets, renameFileSet, requireFileSet } from '../src/index.js';
import { setup, UNKNOWN_ID } from './analysis-setup.js';

it('normalises names, keeps them unique per asset and scopes all operations to a live asset', async () => {
  const c = await setup();
  const owner = await createAsset(c.session, {
    name: 'Shoot',
    typeId: (await c.session.database.assetTypes.list())[0]!.id,
  });
  const first = await createFileSet(c.session, { assetId: owner.id, name: '  Shoot May  ' });
  expect(first.name).toBe('Shoot May');
  await expect(createFileSet(c.session, { assetId: owner.id, name: 'SHOOT MAY' })).rejects.toMatchObject({
    code: 'invalid_operation',
  });
  expect(await renameFileSet(c.session, { setId: first.id, name: ' June ' })).toMatchObject({ name: 'June' });
  expect(await listFileSets(c.session, owner.id)).toHaveLength(1);
  await expect(createFileSet(c.session, { assetId: owner.id, name: ' ' })).rejects.toMatchObject({
    code: 'validation_failed',
  });
  await expect(requireFileSet(c.session, UNKNOWN_ID)).rejects.toMatchObject({ code: 'not_found' });
  await c.session.database.assets.trash(owner.id, '2026-11-30T14:00:00.000Z');
  await expect(listFileSets(c.session, owner.id)).rejects.toMatchObject({ code: 'invalid_operation' });
  await expect(requireFileSet(c.session, first.id)).rejects.toMatchObject({ code: 'invalid_operation' });
});
