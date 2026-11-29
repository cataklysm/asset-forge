import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { addAsset, addFile, closeFixture, openFixture, rows, uuid, type Fixture } from './asset-trash-fixtures.js';

// The writes of a running analysis or caption job on a file whose asset went to the trash meanwhile: they are
// refused like the writes on a trashed file, so the job writes nothing and ends as `file_unavailable`.

const ROCK = uuid(100);
const SHA = 'a'.repeat(64);
const DELETED = '2026-02-01T00:00:00.000Z';
const LATER = '2026-02-02T00:00:00.000Z';
const RECORD = { providerName: 'Local', model: 'qwen', promptName: 'Default' };

let fixture: Fixture;
let fileId: string;

beforeEach(async () => {
  fixture = await openFixture();
  await addAsset(fixture, ROCK, 'Rock');
  fileId = await addFile(fixture, 'a.png', { assetId: ROCK, role: 'reference' });
});

afterEach(async () => {
  await closeFixture(fixture);
});

const trashRock = () => fixture.db.assets.trash(ROCK, DELETED);
const tag = (name: string) => ({ name, displayName: name, newId: fixture.newId() });
const fingerprint = { provider: 'ollama', model: 'qwen', promptVersion: 1, promptName: null };
const count = (table: string) =>
  (rows(fixture, `select * from ${table} where file_id = ?`, fileId) as unknown[]).length;

describe('analysis writes on a file of a trashed asset', () => {
  test('apply writes nothing', async () => {
    await trashRock();
    const written = await fixture.db.analyses.apply({
      fileId,
      sha256: SHA,
      tags: [tag('rusty')],
      ...fingerprint,
      now: LATER,
    });
    expect(written).toBe(false);
    expect(count('file_analysis')).toBe(0);
    expect(count('file_tag')).toBe(0);
  });

  test('propose writes nothing', async () => {
    await trashRock();
    const written = await fixture.db.analyses.propose({
      fileId,
      sha256: SHA,
      tags: [{ name: 'rusty', displayName: 'rusty' }],
      ...fingerprint,
      createdAt: LATER,
    });
    expect(written).toBe(false);
    expect(count('file_analysis_proposal')).toBe(0);
  });

  test('accepting a proposal answers trashed and keeps it for a restore', async () => {
    const proposal = { fileId, sha256: SHA, tags: [{ name: 'rusty', displayName: 'rusty' }], ...fingerprint };
    expect(await fixture.db.analyses.propose({ ...proposal, createdAt: DELETED })).toBe(true);
    await trashRock();
    const outcome = await fixture.db.analyses.acceptProposal({
      fileId,
      sha256: SHA,
      createdAt: DELETED,
      tags: [tag('rusty')],
      now: LATER,
    });
    expect(outcome).toBe('trashed');
    expect(count('file_analysis_proposal')).toBe(1);
    expect(count('file_tag')).toBe(0);
  });
});

describe('caption writes on a file of a trashed asset', () => {
  test('saveManual, saveAi and a job result answer trashed and write nothing', async () => {
    await trashRock();
    expect(await fixture.db.captions.saveManual({ fileId, text: 'hand', baseUpdatedAt: null, now: LATER })).toBe(
      'trashed',
    );
    expect(await fixture.db.captions.saveAi({ fileId, text: 'ai', record: RECORD, now: LATER })).toBe('trashed');
    expect(
      await fixture.db.captions.applyJobResult({ fileId, text: 'job', record: RECORD, force: false, now: LATER }),
    ).toBe('trashed');
    expect(count('file_caption')).toBe(0);
  });

  test('accepting a caption proposal answers trashed and keeps caption and proposal', async () => {
    expect(await fixture.db.captions.saveManual({ fileId, text: 'hand', baseUpdatedAt: null, now: DELETED })).toBe(
      'saved',
    );
    const proposal = { fileId, text: 'job', record: RECORD, force: true, now: DELETED };
    expect(await fixture.db.captions.applyJobResult(proposal)).toBe('proposed');
    await trashRock();
    expect(await fixture.db.captions.acceptProposal({ fileId, createdAt: DELETED, now: LATER })).toBe('trashed');
    expect(rows(fixture, 'select text from file_caption where file_id = ?', fileId)).toEqual([{ text: 'hand' }]);
    expect(count('file_caption_proposal')).toBe(1);
  });

  test('the writes work again once the asset is restored', async () => {
    await trashRock();
    await fixture.db.assets.restore(ROCK, LATER);
    expect(await fixture.db.captions.saveAi({ fileId, text: 'ai', record: RECORD, now: LATER })).toBe('saved');
    expect(
      await fixture.db.analyses.apply({ fileId, sha256: SHA, tags: [tag('rusty')], ...fingerprint, now: LATER }),
    ).toBe(true);
  });
});
