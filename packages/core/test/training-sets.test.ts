import { describe, expect, it } from 'vitest';
import {
  MAX_TRAINING_SET_MEMBERS,
  TRAINING_SET_FILE_REFUSED_MESSAGE,
  TRAINING_SET_FULL_MESSAGE,
  TRAINING_SET_NAME_INVALID_MESSAGE,
  TRAINING_SET_NAME_TAKEN_MESSAGE,
} from '@assetforge/contracts';
import {
  addTrainingSetFiles,
  createAsset,
  createTrainingSet,
  deleteTrainingSet,
  getTrainingSet,
  removeTrainingSetFiles,
  TRASHED_FILE_MESSAGE,
  trainingSetsOfFile,
  updateTrainingSet,
} from '../src/index.js';
import { setup, T0, UNKNOWN_ID } from './analysis-setup.js';

/** The error a promise rejects with. */
async function errorOf(promise: Promise<unknown>): Promise<{ code: string; message: string }> {
  return promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (error: { code: string; message: string }) => ({ code: error.code, message: error.message }),
  );
}

describe('training set use cases', () => {
  it('trims the name and refuses a duplicate regardless of case', async () => {
    const c = await setup();
    const set = await createTrainingSet(c.session, { name: '  Cars  ', description: ' d ' });
    expect(set).toMatchObject({ name: 'Cars', description: 'd', memberCount: 0 });
    const taken = await errorOf(createTrainingSet(c.session, { name: 'CARS', description: '' }));
    expect(taken).toEqual({ code: 'invalid_operation', message: TRAINING_SET_NAME_TAKEN_MESSAGE });
  });

  it('refuses a name of only spaces, a long name and a long description', async () => {
    const c = await setup();
    const blank = await errorOf(createTrainingSet(c.session, { name: '   ', description: '' }));
    expect(blank).toEqual({ code: 'validation_failed', message: TRAINING_SET_NAME_INVALID_MESSAGE });
    const long = await errorOf(createTrainingSet(c.session, { name: 'x'.repeat(121), description: '' }));
    expect(long.message).toBe(TRAINING_SET_NAME_INVALID_MESSAGE);
    const description = await errorOf(createTrainingSet(c.session, { name: 'a', description: 'x'.repeat(2001) }));
    expect(description.code).toBe('validation_failed');
  });

  it('updates the name and keeps an absent field, refusing a name another set has', async () => {
    const c = await setup();
    const a = await createTrainingSet(c.session, { name: 'A', description: 'keep' });
    await createTrainingSet(c.session, { name: 'B', description: '' });
    const renamed = await updateTrainingSet(c.session, { setId: a.id, name: ' A2 ' });
    expect(renamed).toMatchObject({ name: 'A2', description: 'keep' });
    const taken = await errorOf(updateTrainingSet(c.session, { setId: a.id, name: 'b' }));
    expect(taken.message).toBe(TRAINING_SET_NAME_TAKEN_MESSAGE);
    const missing = await errorOf(updateTrainingSet(c.session, { setId: UNKNOWN_ID, name: 'z' }));
    expect(missing).toEqual({ code: 'not_found', message: 'This training set does not exist' });
  });

  it('answers not_found for an unknown set on get, delete, add and remove', async () => {
    const c = await setup();
    for (const call of [
      getTrainingSet(c.session, UNKNOWN_ID),
      deleteTrainingSet(c.session, UNKNOWN_ID),
      addTrainingSetFiles(c.session, { setId: UNKNOWN_ID, fileIds: [c.file.id] }),
      removeTrainingSetFiles(c.session, { setId: UNKNOWN_ID, fileIds: [c.file.id] }),
    ]) {
      expect((await errorOf(call)).code).toBe('not_found');
    }
  });

  it('reports every refusal per file and adds the others in order, skipping duplicates', async () => {
    const c = await setup();
    const set = await createTrainingSet(c.session, { name: 'S', description: '' });
    const doc = c.seedFile({ previewable: false });
    const trashed = c.seedFile({ deletedAt: T0 });
    const asset = await createAsset(c.session, { name: 'Gone', typeId: (await c.db.assetTypes.list())[0]!.id });
    const inTrashedAsset = c.seedFile({ assetId: asset.id });
    await c.db.assets.trash(asset.id, T0);
    const pending = c.seedFile({ status: 'pending' });
    const second = c.seedFile();
    const ids = [c.file.id, UNKNOWN_ID, doc.id, trashed.id, inTrashedAsset.id, pending.id, second.id];
    const result = await addTrainingSetFiles(c.session, { setId: set.id, fileIds: ids });
    expect(result.added).toBe(2);
    expect(result.items.map((i) => i.error)).toEqual([
      null,
      { code: 'not_found', message: 'File not found' },
      { code: 'invalid_operation', message: TRAINING_SET_FILE_REFUSED_MESSAGE },
      { code: 'invalid_operation', message: TRASHED_FILE_MESSAGE },
      { code: 'invalid_operation', message: TRASHED_FILE_MESSAGE },
      { code: 'invalid_operation', message: TRAINING_SET_FILE_REFUSED_MESSAGE },
      null,
    ]);
    const again = await addTrainingSetFiles(c.session, { setId: set.id, fileIds: [c.file.id] });
    expect(again).toEqual({ items: [{ fileId: c.file.id, error: null }], added: 0 });
    expect(c.db.trainingSets.sets.get(set.id)!.members).toEqual([c.file.id, second.id]);
    expect(await trainingSetsOfFile(c.session, c.file.id)).toEqual([{ id: set.id, name: 'S' }]);
    expect(await removeTrainingSetFiles(c.session, { setId: set.id, fileIds: [c.file.id, UNKNOWN_ID] })).toEqual({
      removed: 1,
    });
  });

  it('writes nothing when the set would pass its limit', async () => {
    const c = await setup();
    const set = await createTrainingSet(c.session, { name: 'S', description: '' });
    const members = c.db.trainingSets.sets.get(set.id)!.members;
    members.push(...Array.from({ length: MAX_TRAINING_SET_MEMBERS }, (_, i) => `m${i}`));
    const error = await errorOf(addTrainingSetFiles(c.session, { setId: set.id, fileIds: [c.file.id] }));
    expect(error).toEqual({ code: 'invalid_operation', message: TRAINING_SET_FULL_MESSAGE });
    expect(members).toHaveLength(MAX_TRAINING_SET_MEMBERS);
  });

  it('deletes a set without touching its files', async () => {
    const c = await setup();
    const set = await createTrainingSet(c.session, { name: 'S', description: '' });
    await addTrainingSetFiles(c.session, { setId: set.id, fileIds: [c.file.id] });
    await deleteTrainingSet(c.session, set.id);
    expect(await c.db.files.get(c.file.id)).not.toBeNull();
    expect((await errorOf(deleteTrainingSet(c.session, set.id))).code).toBe('not_found');
  });
});
