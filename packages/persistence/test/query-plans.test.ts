import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ANALYZE_FILE_JOB } from '@assetforge/contracts';
import { PREVIEWABLE_MIME_TYPES, type WorkspaceDatabase } from '@assetforge/core';
import { MIGRATIONS_FOLDER, openWorkspaceDatabase } from '../src/index.js';

// The plans of statements the scale test does not cover: they must reach their table through a key or an index.

const T0 = '2026-01-01T00:00:00.000Z';
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const STORAGE_ID = uuid(1);

let dir: string;
let db: WorkspaceDatabase;
let handle: Database.Database;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'af-plans-'));
  const pragma = vi.spyOn(Database.prototype, 'pragma');
  try {
    db = await openWorkspaceDatabase(join(dir, 'ws.db'), MIGRATIONS_FOLDER);
    handle = pragma.mock.contexts[0] as Database.Database;
  } finally {
    pragma.mockRestore();
  }
  await db.storages.ensurePrimary({ id: STORAGE_ID, createdAt: T0 });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db.close();
  await rm(dir, { recursive: true, force: true });
});

/** A statement as the repository ran it. */
interface RanStatement {
  source: string;
  parameters: unknown[];
}

/**
 * The SELECT statements the connection runs while `run` runs, with the values they were bound to.
 *
 * @param run the repository call
 * @returns the SQL text and the parameters of each SELECT
 */
async function ranSelects(run: () => Promise<unknown>): Promise<RanStatement[]> {
  const ran: RanStatement[] = [];
  const prepare = handle.prepare.bind(handle);
  const spy = vi.spyOn(handle, 'prepare').mockImplementation((source: string) => {
    const statement = prepare(source);
    for (const method of ['all', 'get', 'run'] as const) {
      const original = statement[method].bind(statement) as (...parameters: unknown[]) => unknown;
      Object.assign(statement, {
        [method]: (...parameters: unknown[]) => {
          ran.push({ source, parameters });
          return original(...parameters);
        },
      });
    }
    return statement;
  });
  try {
    await run();
    return ran.filter((statement) => /^\s*select/i.test(statement.source));
  } finally {
    spy.mockRestore();
  }
}

/**
 * The plan of a statement with its parameters.
 *
 * @param statement the SQL text and the parameters
 * @returns the detail lines of the plan
 */
function planOf(statement: RanStatement): string[] {
  const rows = handle.prepare(`explain query plan ${statement.source}`).all(...statement.parameters);
  return (rows as { detail: string }[]).map((row) => row.detail);
}

describe('query plans', () => {
  test('the import filename projection reads only names through the asset/status index', async () => {
    const statements = await ranSelects(() => db.files.completeOriginalNames(uuid(999)));
    expect(statements).toHaveLength(1);
    expect(planOf(statements[0]!).some((line) => line.includes('file_asset_id_status_idx'))).toBe(true);
    expect(statements[0]!.source).not.toMatch(/file_tag|file_caption|file_analysis/);
  });

  test.each(['knownUrls', 'locationsForUrls'] as const)(
    'bulk origin lookup %s starts at the requested URL index',
    async (method) => {
      const urls = Array.from({ length: 500 }, (_, index) => `https://example.com/${index}.jpg`);
      const statements = await ranSelects(() => db.fileOrigins[method](urls));
      expect(statements).toHaveLength(1);
      const plan = planOf(statements[0]!);
      expect(plan.some((line) => line.includes('file_origin_url_idx'))).toBe(true);
      expect(plan.some((line) => line.includes('file_status_idx'))).toBe(false);
    },
  );

  test('the target reader page reaches the files of a files target by key', async () => {
    const statements = await ranSelects(() =>
      db.analysisTargets.page({
        target: { kind: 'files', fileIds: [uuid(10), uuid(11)] },
        fingerprint: { provider: 'ollama', model: 'qwen', promptVersion: 1 },
        mimeTypes: PREVIEWABLE_MIME_TYPES,
        afterId: null,
        limit: 500,
      }),
    );
    expect(statements).toHaveLength(1);
    const lines = planOf(statements[0]!);
    expect(lines.some((line) => /^SEARCH file USING (INDEX|PRIMARY KEY|COVERING INDEX)\b/.test(line))).toBe(true);
    expect(lines.filter((line) => line.startsWith('SCAN '))).toEqual([]);
  });

  test('the target reader page of an asset target reaches its files through the asset index', async () => {
    const statements = await ranSelects(() =>
      db.analysisTargets.page({
        target: { kind: 'asset', assetId: uuid(20) },
        fingerprint: { provider: 'ollama', model: 'qwen', promptVersion: 1 },
        mimeTypes: PREVIEWABLE_MIME_TYPES,
        afterId: uuid(10),
        limit: 500,
      }),
    );
    expect(statements).toHaveLength(1);
    const lines = planOf(statements[0]!);
    expect(lines.filter((line) => line.startsWith('SCAN '))).toEqual([]);
    expect(lines.some((line) => /^SEARCH file USING .*INDEX/.test(line))).toBe(true);
  });

  test('the newest job of a file walks job_file_id_type_created_at_idx', async () => {
    const statements = await ranSelects(() => db.jobs.latestForFile(uuid(10), ANALYZE_FILE_JOB));
    expect(statements).toHaveLength(2);
    for (const statement of statements) {
      const lines = planOf(statement);
      expect(lines.filter((line) => line.startsWith('SCAN '))).toEqual([]);
      expect(lines.some((line) => line.includes('job_file_id_type_created_at_idx'))).toBe(true);
      expect(lines.some((line) => line.includes('TEMP B-TREE'))).toBe(false);
    }
  });

  test('the gallery page without a query walks asset_name_lower_id_idx in its order', async () => {
    const statements = await ranSelects(() => db.assets.list({ offset: 0, limit: 50 }));
    const page = statements.find((statement) => /order by lower\(/i.test(statement.source));
    expect(page).toBeDefined();
    const lines = planOf(page!);
    expect(lines.some((line) => line.includes('asset_name_lower_id_idx'))).toBe(true);
    expect(lines.some((line) => line.includes('TEMP B-TREE'))).toBe(false);
  });

  test('the inbox page walks file_asset_id_imported_at_id_idx in its order', async () => {
    const statements = await ranSelects(() => db.files.list({ scope: { kind: 'inbox' }, offset: 0, limit: 100 }));
    const page = statements.find((statement) => /order by/i.test(statement.source));
    expect(page).toBeDefined();
    const lines = planOf(page!);
    expect(lines.some((line) => line.includes('file_asset_id_imported_at_id_idx'))).toBe(true);
    expect(lines.some((line) => line.includes('TEMP B-TREE'))).toBe(false);
  });

  test('the files of an asset come in their order from the same index', async () => {
    const statements = await ranSelects(() =>
      db.files.list({ scope: { kind: 'asset', assetId: uuid(20) }, offset: 0, limit: 100 }),
    );
    const page = statements.find((statement) => /order by/i.test(statement.source));
    const lines = planOf(page!);
    expect(lines.some((line) => line.includes('file_asset_id_imported_at_id_idx'))).toBe(true);
    expect(lines.some((line) => line.includes('TEMP B-TREE'))).toBe(false);
  });

  test('the files of a trashed asset walk the same index in the same order and read the trash mark once', async () => {
    const statements = await ranSelects(() =>
      db.files.list({ scope: { kind: 'trashedAsset', assetId: uuid(20) }, offset: 0, limit: 100 }),
    );
    const page = statements.find((statement) => /order by/i.test(statement.source));
    expect(page).toBeDefined();
    const lines = planOf(page!);
    expect(lines.some((line) => line.includes('file_asset_id_imported_at_id_idx'))).toBe(true);
    expect(lines.some((line) => line.includes('TEMP B-TREE'))).toBe(false);
    expect(lines.some((line) => /^SEARCH asset USING (COVERING )?INDEX asset_deleted_at_idx/.test(line))).toBe(true);
    expect(lines.filter((line) => /^SCAN asset/.test(line))).toEqual([]);
  });

  test('the file lists read the trashed assets once through asset_deleted_at_idx', async () => {
    const scopes = [{ kind: 'all' }, { kind: 'inbox' }, { kind: 'asset', assetId: uuid(20) }] as const;
    for (const scope of scopes) {
      const statements = await ranSelects(() => db.files.list({ scope, offset: 0, limit: 100 }));
      const page = statements.find((statement) => /order by/i.test(statement.source));
      expect(page).toBeDefined();
      expect(page!.source).toMatch(/"asset"\."deleted_at" is not null/);
      const lines = planOf(page!);
      expect(lines.some((line) => /^SEARCH asset USING (COVERING )?INDEX asset_deleted_at_idx/.test(line))).toBe(true);
      expect(lines.filter((line) => /^SCAN asset\b/.test(line))).toEqual([]);
      // The inbox and the asset scope keep walking their index in its order; the whole list keeps the one sort of
      // the id tie-break it had before (file_imported_at_idx holds no id).
      if (scope.kind === 'all') {
        expect(lines.some((line) => line.includes('file_imported_at_idx'))).toBe(true);
        expect(lines.filter((line) => line.includes('TEMP B-TREE'))).toEqual([
          'USE TEMP B-TREE FOR LAST TERM OF ORDER BY',
        ]);
      } else {
        expect(lines.some((line) => line.includes('file_asset_id_imported_at_id_idx'))).toBe(true);
        expect(lines.some((line) => line.includes('TEMP B-TREE'))).toBe(false);
      }
    }
  });

  test('the trashed project list and its count read project through project_deleted_at_idx', async () => {
    const statements = await ranSelects(() => db.projects.listTrashed({ offset: 0, limit: 50 }));
    const page = statements.find((statement) => /order by/i.test(statement.source));
    expect(page).toBeDefined();
    const lines = planOf(page!);
    expect(lines.some((line) => /^SEARCH project USING (COVERING )?INDEX project_deleted_at_idx/.test(line))).toBe(
      true,
    );
    expect(lines.filter((line) => /^SCAN project/.test(line))).toEqual([]);
  });

  test('the gallery page checks the trash mark on the walked rows without leaving its index', async () => {
    const statements = await ranSelects(() => db.assets.list({ offset: 0, limit: 50 }));
    const page = statements.find((statement) => /order by lower\(/i.test(statement.source));
    expect(page!.source).toMatch(/\+"asset"\."deleted_at" is null/);
    const lines = planOf(page!);
    expect(lines.filter((line) => line.includes('asset_deleted_at_idx'))).toEqual([]);
    expect(lines.some((line) => line.includes('asset_name_lower_id_idx'))).toBe(true);
  });

  test('the asset filter of the file list reads the matching assets once and the tags by key', async () => {
    for (const name of ['metal', 'sharp']) {
      handle
        .prepare('insert into tag (id, name, display_name, created_at) values (?, ?, ?, ?)')
        .run(uuid(name === 'metal' ? 40 : 41), name, name, T0);
    }
    const statements = await ranSelects(() =>
      db.files.list({
        scope: { kind: 'all' },
        asset: { status: 'draft', query: 'iron', tagNames: ['metal'] },
        tagNames: ['sharp'],
        offset: 0,
        limit: 100,
      }),
    );
    const page = statements.find((statement) => /order by/i.test(statement.source));
    expect(page).toBeDefined();
    const lines = planOf(page!);
    // The asset ids are a list subquery read once and the files of those assets are reached through an index; the
    // tag links are looked up by key, never scanned for every file row.
    expect(lines.filter((line) => /^SCAN (file|asset|file_tag|asset_tag)\b/.test(line))).toEqual([]);
    expect(lines.some((line) => /^LIST SUBQUERY/.test(line))).toBe(true);
    expect(lines.some((line) => /^SEARCH file USING INDEX/.test(line))).toBe(true);
    expect(lines.filter((line) => /(file_tag|asset_tag)/.test(line)).every((line) => /^SEARCH/.test(line))).toBe(true);
    // Expected: the files are reached per matching asset through file_asset_id_status_idx, which holds no import
    // time, so `order by imported_at desc, id desc` over the files of all matching assets needs one temporary sort.
    // It covers only the files of the matching assets, never the whole file table.
    expect(lines.filter((line) => line.includes('TEMP B-TREE'))).toEqual(['USE TEMP B-TREE FOR ORDER BY']);
  });

  test('the caption filters and the record reads reach the caption tables by key', async () => {
    const fileId = uuid(30);
    await db.files.insertPending({
      id: fileId,
      storageId: STORAGE_ID,
      originalName: 'a.png',
      relativePath: `inbox/${fileId}/a.png`,
      mimeType: 'image/png',
      importedAt: T0,
      kind: 'image',
    });
    await db.files.markComplete(fileId, { sizeBytes: 1, sha256: 'a'.repeat(64), width: null, height: null });
    await db.captions.saveManual({ fileId, text: 'hand', baseUpdatedAt: null, now: T0 });
    const record = { providerName: 'Local', model: 'vision-1', promptName: 'Default' };
    await db.captions.applyJobResult({ fileId, text: 'proposed', record, force: true, now: T0 });

    const filters = [{ caption: 'missing' }, { caption: 'present' }, { hasCaptionProposal: true }] as const;
    for (const filter of filters) {
      const statements = await ranSelects(() =>
        db.files.list({ scope: { kind: 'all' }, ...filter, offset: 0, limit: 100 }),
      );
      const captionStatements = statements.filter((statement) => /file_caption/.test(statement.source));
      expect(captionStatements.length).toBeGreaterThan(0);
      for (const statement of captionStatements) {
        expect(planOf(statement).filter((line) => /^SCAN file_caption/.test(line))).toEqual([]);
      }
    }
  });

  test('the caption target reader reaches the caption table and the jobs by key', async () => {
    const statements = await ranSelects(() =>
      db.captionTargets.page({
        target: { kind: 'files', fileIds: [uuid(10), uuid(11)] },
        mimeTypes: PREVIEWABLE_MIME_TYPES,
        afterId: null,
        limit: 500,
      }),
    );
    expect(statements).toHaveLength(1);
    expect(planOf(statements[0]!).filter((line) => line.startsWith('SCAN '))).toEqual([]);
  });

  test('clearing a cover and a prompt version reach their rows through an index', () => {
    const cover = handle.prepare('explain query plan update asset set cover_file_id = null where cover_file_id = ?');
    expect((cover.all(uuid(10)) as { detail: string }[]).map((row) => row.detail)).toEqual([
      expect.stringContaining('asset_cover_file_id_idx'),
    ]);
    const version = handle.prepare('explain query plan select id from generation where prompt_version_id = ?');
    expect((version.all(uuid(11)) as { detail: string }[]).map((row) => row.detail)).toEqual([
      expect.stringContaining('generation_prompt_version_id_idx'),
    ]);
  });

  test('the training set page reaches its members by the set key and never scans the file table', async () => {
    const statements = await ranSelects(() =>
      db.files.list({ scope: { kind: 'trainingSet', setId: uuid(12) }, offset: 0, limit: 100 }),
    );
    const page = statements.find((statement) => /order by/i.test(statement.source));
    expect(page).toBeDefined();
    const lines = planOf(page!);
    expect(lines.filter((line) => /^SCAN file/.test(line))).toEqual([]);
    expect(lines.some((line) => line.includes('training_set_member'))).toBe(true);
  });
});
