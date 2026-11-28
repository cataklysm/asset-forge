import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { FileScope } from '@assetforge/contracts';
import type { FileQuery, WorkspaceDatabase } from '@assetforge/core';
import { MIGRATIONS_FOLDER, openWorkspaceDatabase } from '../src/index.js';

const TS = '2026-01-01T00:00:00.000Z';
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const STORAGE = uuid(1);
const SHA = 'a'.repeat(64);

let dir: string;
let db: WorkspaceDatabase;
let handle: Database.Database;
let nextId = 100;
let minute = 0;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'af-caption-list-'));
  const pragma = vi.spyOn(Database.prototype, 'pragma');
  try {
    db = await openWorkspaceDatabase(join(dir, 'ws.db'), MIGRATIONS_FOLDER);
    handle = pragma.mock.contexts[0] as Database.Database;
  } finally {
    pragma.mockRestore();
  }
  await db.storages.ensurePrimary({ id: STORAGE, createdAt: TS });
});

afterEach(async () => {
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

/** An inbox file, newer than every file added before it; complete unless `complete` is false. */
async function addFile(name: string, options: { mimeType?: string; complete?: boolean } = {}): Promise<string> {
  const id = uuid(nextId++);
  await db.files.insertPending({
    id,
    storageId: STORAGE,
    originalName: name,
    relativePath: `inbox/${id}/${name}`,
    mimeType: options.mimeType ?? 'image/png',
    importedAt: new Date(Date.UTC(2026, 0, 1, 0, minute++)).toISOString(),
    kind: 'image',
  });
  if (options.complete !== false)
    await db.files.markComplete(id, { sizeBytes: 1, sha256: SHA, width: null, height: null });
  return id;
}

/** Writes a caption row directly. */
function addCaption(fileId: string, origin: 'ai' | 'manual'): void {
  handle
    .prepare(
      'insert into file_caption (file_id, text, origin, provider_name, model, prompt_name, updated_at) values (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      fileId,
      'a caption',
      origin,
      origin === 'ai' ? 'P' : null,
      origin === 'ai' ? 'm' : null,
      origin === 'ai' ? 'Default' : null,
      TS,
    );
}

/** Writes a caption proposal row directly. */
function addCaptionProposal(fileId: string): void {
  handle
    .prepare(
      'insert into file_caption_proposal (file_id, text, provider_name, model, prompt_name, created_at) values (?, ?, ?, ?, ?, ?)',
    )
    .run(fileId, 'a proposal', 'P', 'm', 'Default', TS);
}

/** Moves a file into the trash directly. */
function trashFile(fileId: string): void {
  handle.prepare('update file set deleted_at = ? where id = ?').run(TS, fileId);
}

const idsOf = async (filter: Partial<FileQuery> = {}, scope: FileScope = { kind: 'all' }) =>
  (await db.files.list({ limit: 60, offset: 0, scope, ...filter })).items.map((record) => record.id).sort();

describe('caption fields and filters of the file list', () => {
  test('records carry captionOrigin and hasCaptionProposal', async () => {
    const withAi = await addFile('ai.png');
    const withManual = await addFile('manual.png');
    const without = await addFile('none.png');
    addCaption(withAi, 'ai');
    addCaption(withManual, 'manual');
    addCaptionProposal(withManual);

    const prepare = handle.prepare.bind(handle);
    const statements: string[] = [];
    handle.prepare = ((source: string) => {
      statements.push(source);
      return prepare(source);
    }) as typeof handle.prepare;
    let records;
    try {
      records = (await db.files.list({ limit: 60, offset: 0, scope: { kind: 'all' } })).items;
    } finally {
      handle.prepare = prepare;
    }

    const byId = new Map(records.map((record) => [record.id, record]));
    expect(byId.get(withAi)).toMatchObject({ captionOrigin: 'ai', hasCaptionProposal: false });
    expect(byId.get(withManual)).toMatchObject({ captionOrigin: 'manual', hasCaptionProposal: true });
    expect(byId.get(without)).toMatchObject({ captionOrigin: null, hasCaptionProposal: false });
    // One batch read per table for the whole page, never one per row.
    expect(statements.filter((source) => source.includes('"file_caption"')).length).toBe(1);
    expect(statements.filter((source) => source.includes('"file_caption_proposal"')).length).toBe(1);
  });

  test('a record read alone carries the caption fields', async () => {
    const id = await addFile('one.png');
    addCaption(id, 'manual');
    addCaptionProposal(id);
    expect(await db.files.get(id)).toMatchObject({ captionOrigin: 'manual', hasCaptionProposal: true });
  });

  test('caption missing matches only files that can carry one', async () => {
    const bare = await addFile('bare.png');
    const captioned = await addFile('captioned.png');
    addCaption(captioned, 'ai');
    await addFile('vector.svg', { mimeType: 'image/svg+xml' });
    await addFile('pending.png', { complete: false });

    expect(await idsOf({ caption: 'missing' })).toEqual([bare]);
    expect(await idsOf({ caption: 'present' })).toEqual([captioned]);

    const binned = await addFile('binned.png');
    trashFile(binned);
    expect(await idsOf({ caption: 'missing' }, { kind: 'trash' })).toEqual([binned]);
    expect(await idsOf({ caption: 'missing' })).toEqual([bare]);
  });

  test('hasCaptionProposal narrows to files with a proposal and combines with ids and caption', async () => {
    const first = await addFile('first.png');
    const second = await addFile('second.png');
    const third = await addFile('third.png');
    for (const id of [first, second]) {
      addCaption(id, 'manual');
      addCaptionProposal(id);
    }
    addCaption(third, 'manual');

    expect(await idsOf({ hasCaptionProposal: true })).toEqual([first, second]);
    expect(await idsOf({ hasCaptionProposal: false })).toEqual([third]);
    expect(await idsOf({ hasCaptionProposal: true, ids: [second, third] })).toEqual([second]);
    expect(await idsOf({ hasCaptionProposal: true, caption: 'present' })).toEqual([first, second]);
    expect(await idsOf({ hasCaptionProposal: true, caption: 'missing' })).toEqual([]);
  });
});
