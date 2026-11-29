import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { vi } from 'vitest';
import type { Asset, FileRole, RelationKind, TagOrigin } from '@assetforge/contracts';
import { BUILT_IN_ASSET_TYPES, type WorkspaceDatabase } from '@assetforge/core';
import { MIGRATIONS_FOLDER, openWorkspaceDatabase } from '../src/index.js';

// Shared setup of the asset trash and asset merge tests: a workspace database with one storage, one asset type and
// one workflow template, plus helpers that write the rows an asset can own.

export const TS = '2026-01-01T00:00:00.000Z';
export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const STORAGE = uuid(1);
export const TYPE_ID = uuid(2);
export const OTHER_TYPE_ID = uuid(3);
const TEMPLATE = uuid(10);
const TEMPLATE_VERSION = uuid(11);
const STEP_DEFINITIONS = [uuid(12), uuid(13)];
const SHA = 'a'.repeat(64);

/** The open fixture: the repositories, the raw connection and the temporary folder. */
export interface Fixture {
  db: WorkspaceDatabase;
  handle: Database.Database;
  dir: string;
  newId: () => string;
}

let nextId = 5000;
let minute = 0;

/**
 * Opens a fresh workspace database with the storage, two asset types and a template version of two steps.
 *
 * @returns the fixture
 */
export async function openFixture(): Promise<Fixture> {
  const dir = await mkdtemp(join(tmpdir(), 'af-asset-trash-'));
  const pragma = vi.spyOn(Database.prototype, 'pragma');
  let db: WorkspaceDatabase;
  let handle: Database.Database;
  try {
    db = await openWorkspaceDatabase(join(dir, 'ws.db'), MIGRATIONS_FOLDER, {
      duplicateWorkerUrl: new URL('../.test-build/duplicate-search-worker.mjs', import.meta.url),
    });
    handle = pragma.mock.contexts[0] as Database.Database;
  } finally {
    pragma.mockRestore();
  }
  await db.storages.ensurePrimary({ id: STORAGE, createdAt: TS });
  await db.assetTypes.insertMissing(
    [TYPE_ID, OTHER_TYPE_ID].map((id, index) => ({
      id,
      key: BUILT_IN_ASSET_TYPES[index]!.key,
      name: `T${index}`,
      sortOrder: index,
      builtIn: true,
      defaultWorkflowTemplateId: null,
    })),
  );
  await db.workflowTemplates.insertTemplate({
    id: TEMPLATE,
    key: 'character',
    name: 'C',
    builtIn: true,
    createdAt: TS,
  });
  await db.workflowTemplates.insertVersion({
    id: TEMPLATE_VERSION,
    templateId: TEMPLATE,
    version: 1,
    createdAt: TS,
    steps: STEP_DEFINITIONS.map((id, position) => ({
      id,
      position,
      key: `s${position}`,
      name: `S${position}`,
      mandatory: true,
    })),
  });
  return { db, handle, dir, newId: () => uuid(nextId++) };
}

/**
 * Closes the database and removes the folder.
 *
 * @param fixture the open fixture
 */
export async function closeFixture(fixture: Fixture): Promise<void> {
  await fixture.db.close();
  await rm(fixture.dir, { recursive: true, force: true });
}

/**
 * Inserts a live asset.
 *
 * @param fixture the open fixture
 * @param id the asset id
 * @param name its name
 * @param fields further fields to set
 */
export async function addAsset(fixture: Fixture, id: string, name: string, fields: Partial<Asset> = {}) {
  await fixture.db.assets.insert({
    id,
    name,
    typeId: TYPE_ID,
    description: '',
    status: 'draft',
    createdAt: TS,
    updatedAt: TS,
    deletedAt: null,
    ...fields,
  });
}

/**
 * Inserts a file, complete unless told otherwise, in an asset when `placement` is given.
 *
 * @param fixture the open fixture
 * @param originalName the file name
 * @param placement the asset and role
 * @param complete false to keep the row pending
 * @returns the file id
 */
export async function addFile(
  fixture: Fixture,
  originalName: string,
  placement?: { assetId: string; role: FileRole },
  complete = true,
): Promise<string> {
  const id = fixture.newId();
  const importedAt = new Date(Date.UTC(2026, 0, 1, 0, minute++)).toISOString();
  await fixture.db.files.insertPending({
    id,
    storageId: STORAGE,
    originalName,
    relativePath: `inbox/${id}/${originalName}`,
    mimeType: 'image/png',
    importedAt,
    kind: 'image',
  });
  if (complete) await fixture.db.files.markComplete(id, { sizeBytes: 1, sha256: SHA, width: null, height: null });
  if (placement) {
    await fixture.db.files.setPlacement(id, {
      relativePath: `assets/${placement.assetId}/${id}_${originalName}`,
      ...placement,
    });
  }
  return id;
}

/**
 * Trashes a file on its own through a committed trash move, so it remembers its asset.
 *
 * @param fixture the open fixture
 * @param fileId the file
 */
export async function trashFile(fixture: Fixture, fileId: string): Promise<void> {
  await fixture.db.fileMoves.begin({
    fileId,
    kind: 'trash',
    targetRelativePath: `.assetforge/trash/${fileId}_f.png`,
    targetAssetId: null,
    targetRole: null,
    createdAt: TS,
  });
  await fixture.db.fileMoves.commit(fileId);
}

/**
 * Tags an asset.
 *
 * @param fixture the open fixture
 * @param assetId the asset
 * @param name the normalised name
 * @param origin manual or ai
 * @param now the time of the link
 */
export async function tagAsset(
  fixture: Fixture,
  assetId: string,
  name: string,
  origin: TagOrigin = 'manual',
  now = TS,
) {
  await fixture.db.tags.addToAsset({ assetId, name, displayName: name, origin, newId: fixture.newId(), now });
}

/**
 * Adds a source URL to an asset.
 *
 * @param fixture the open fixture
 * @param assetId the asset
 * @param url the normalised URL
 * @param createdAt the time of the source
 * @returns the source id
 */
export async function addSource(fixture: Fixture, assetId: string, url: string, createdAt = TS): Promise<string> {
  const id = fixture.newId();
  await fixture.db.assetSources.insert({ id, assetId, url, createdAt });
  return id;
}

/**
 * Relates two assets.
 *
 * @param fixture the open fixture
 * @param fromAssetId the start
 * @param toAssetId the end
 * @param kind the kind
 */
export async function relate(fixture: Fixture, fromAssetId: string, toAssetId: string, kind: RelationKind) {
  await fixture.db.relations.insert({ fromAssetId, toAssetId, kind, createdAt: TS });
}

/**
 * Inserts a project if missing and assigns the asset to it.
 *
 * @param fixture the open fixture
 * @param projectId the project
 * @param assetId the asset
 * @param notes the notes of the assignment
 */
export async function assign(fixture: Fixture, projectId: string, assetId: string, notes = '') {
  if (!(await fixture.db.projects.get(projectId))) {
    await fixture.db.projects.insert({
      id: projectId,
      name: 'P',
      description: '',
      status: 'active',
      createdAt: TS,
      updatedAt: TS,
      deletedAt: null,
    });
  }
  await fixture.db.projectAssets.insert({
    projectId,
    assetId,
    priority: 'high',
    intendedUse: 'x',
    approvalStatus: 'pending',
    notes,
    assignedAt: TS,
    updatedAt: TS,
  });
}

/**
 * Gives the asset a workflow with two steps.
 *
 * @param fixture the open fixture
 * @param assetId the asset
 * @returns the workflow id
 */
export async function addWorkflow(fixture: Fixture, assetId: string): Promise<string> {
  const id = fixture.newId();
  await fixture.db.assetWorkflows.insert(
    { id, assetId, templateVersionId: TEMPLATE_VERSION, createdAt: TS },
    STEP_DEFINITIONS.map((stepDefinitionId) => ({ id: fixture.newId(), stepDefinitionId, updatedAt: TS })),
  );
  return id;
}

/**
 * Inserts a download job targeting an asset.
 *
 * @param fixture the open fixture
 * @param assetId the target asset
 * @param status the job status
 * @param version the payload version
 * @returns the job id
 */
export function addDownloadJob(
  fixture: Fixture,
  assetId: string,
  status: 'queued' | 'retry_wait' | 'running' | 'failed' | 'cancelled' | 'succeeded',
  version: 1 | 2 = 1,
): string {
  const id = fixture.newId();
  const base = {
    v: version,
    url: 'https://example.com/a.png',
    target: { assetId, role: 'reference' },
    skipDuplicates: true,
  };
  const payload =
    version === 1 ? base : { ...base, siteProfileId: uuid(99), filter: { kinds: ['image'], minBytes: 0 } };
  fixture.handle
    .prepare(
      `insert into job (id, type, resource_class, status, payload, created_at, updated_at)
       values (?, 'file.download', 'io', ?, ?, ?, ?)`,
    )
    .run(id, status, JSON.stringify(payload), TS, TS);
  return id;
}

/**
 * The target asset of a job's payload.
 *
 * @param fixture the open fixture
 * @param jobId the job
 * @returns the asset id in `target.assetId`
 */
export function jobTarget(fixture: Fixture, jobId: string): string | null {
  const row = fixture.handle.prepare('select payload from job where id = ?').get(jobId) as { payload: string };
  return (JSON.parse(row.payload) as { target: { assetId: string } | null }).target?.assetId ?? null;
}

/**
 * The rows of a statement.
 *
 * @param fixture the open fixture
 * @param statement the SQL
 * @param parameters its parameters
 * @returns the rows
 */
export function rows(fixture: Fixture, statement: string, ...parameters: unknown[]): unknown[] {
  return fixture.handle.prepare(statement).all(...parameters);
}

/**
 * The number of rows of a table that name the asset in a column.
 *
 * @param fixture the open fixture
 * @param table the table
 * @param column the column
 * @param assetId the asset
 * @returns the count
 */
export function countWhere(fixture: Fixture, table: string, column: string, assetId: string): number {
  return (
    fixture.handle.prepare(`select count(*) as n from ${table} where ${column} = ?`).get(assetId) as { n: number }
  ).n;
}

/**
 * The ids the gallery search finds.
 *
 * @param fixture the open fixture
 * @param query the search text
 * @returns the asset ids
 */
export async function searchIds(fixture: Fixture, query: string): Promise<string[]> {
  return (await fixture.db.assets.list({ limit: 20, offset: 0, query })).items.map((item) => item.id);
}
