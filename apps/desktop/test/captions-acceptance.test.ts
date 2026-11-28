import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ANALYZE_FILE_JOB,
  CAPTION_CHANGED_MESSAGE,
  CAPTION_DESCRIBE_AGAIN_MESSAGE,
  CAPTION_FILE_JOB,
  CAPTION_NO_PROPOSAL_MESSAGE,
  CAPTION_PROPOSAL_STALE_MESSAGE,
  type AnalysisTarget,
  type FileCaption,
  type FileRecord,
  type IpcChannel,
  type IpcRequest,
  type JobSummary,
} from '@assetforge/contracts';
import { CAPTION_PROMPT } from '@assetforge/core';
import {
  MOCK_MODEL,
  MOCK_SLASH_MODEL,
  startMockProvider,
  type MockProvider,
} from '../../../docker/mock-provider/server.mjs';
import { chatContents, createHarness, startTwoMocks, TEST_KEY, TEST_KEY_2, type Harness } from './analysis-harness.js';

// The image captions end to end: the real IPC handlers, a real workspace database, the real scheduler and the
// in-process mock provider. Nothing here reaches the network beyond the mocks on 127.0.0.1.

// The desktop package has no type declarations for better-sqlite3; this is the used subset.
interface RawDatabase {
  prepare(sql: string): { all(...parameters: unknown[]): unknown[]; run(...parameters: unknown[]): unknown };
  close(): void;
}
const Database = createRequire(import.meta.url)('better-sqlite3') as new (
  path: string,
  options: { readonly: boolean; timeout?: number },
) => RawDatabase;

const TRASHED_MESSAGE = 'The file is in the trash';
const ACTIVE_JOBS_MESSAGE = 'This provider still has active jobs; move or cancel them first';
const page = { limit: 100, offset: 0 };
const allFiles = { kind: 'all' as const };

/**
 * The jobs that are not finished.
 *
 * @param summary the job summary
 * @returns queued, running and waiting jobs together
 */
function active(summary: JobSummary): number {
  return summary.queued + summary.running + summary.waiting;
}

/**
 * A target of listed files.
 *
 * @param fileIds the files
 * @returns the target
 */
function files(fileIds: string[]): AnalysisTarget {
  return { kind: 'files', fileIds };
}

/**
 * The error of a call that must fail.
 *
 * @param h the harness
 * @param channel the channel
 * @param request the request
 * @returns the error's code and message
 * @throws when the call succeeded
 */
async function errorOf(h: Harness, channel: IpcChannel, request: unknown): Promise<{ code: string; message: string }> {
  const result = await h.call(channel, request);
  if (result.ok) throw new Error(`${channel} succeeded`);
  return result.error;
}

/**
 * The caption and proposal of a file through `captions:get`.
 *
 * @param h the harness
 * @param fileId the file
 * @returns the caption view
 */
function captionOf(h: Harness, fileId: string): Promise<FileCaption> {
  return h.ok('captions:get', { fileId });
}

/**
 * The file record of one file through `files:list`.
 *
 * @param h the harness
 * @param fileId the file
 * @param trashed whether the file is in the trash
 * @returns the record
 */
async function recordOf(h: Harness, fileId: string, trashed = false): Promise<FileRecord> {
  const scope = trashed ? { kind: 'trash' as const } : allFiles;
  const [record] = (await h.ok('files:list', { ...page, scope, ids: [fileId] })).items;
  if (record === undefined) throw new Error('The file is not listed');
  return record;
}

/**
 * The ids `files:list` answers for a request over every live file, sorted.
 *
 * @param h the harness
 * @param filter the caption filters of the request
 * @returns the sorted file ids
 */
async function listedIds(
  h: Harness,
  filter: Pick<IpcRequest<'files:list'>, 'caption' | 'hasCaptionProposal'>,
): Promise<string[]> {
  const list = await h.ok('files:list', { ...page, scope: allFiles, ...filter });
  return list.items.map((item) => item.id).sort();
}

/**
 * Starts caption jobs and waits until that many more jobs succeeded.
 *
 * @param h the harness
 * @param request the start
 * @param expected how many jobs the start must queue
 * @returns resolves once the jobs succeeded
 */
async function runCaptions(h: Harness, request: IpcRequest<'captions:enqueue'>, expected: number): Promise<void> {
  const before = (await h.ok('jobs:summary', {})).succeeded;
  expect((await h.ok('captions:enqueue', request)).enqueued).toBe(expected);
  await h.until((summary) => summary.succeeded >= before + expected);
}

/**
 * Saves a manual caption through `captions:save` from the stored caption.
 *
 * @param h the harness
 * @param fileId the file
 * @param text the text; empty removes the caption
 * @returns the caption view after the save
 */
async function saveManual(h: Harness, fileId: string, text: string): Promise<FileCaption> {
  const { caption } = await captionOf(h, fileId);
  return h.ok('captions:save', { fileId, text, baseUpdatedAt: caption?.updatedAt ?? null });
}

/**
 * Imports a text file, which cannot carry a caption.
 *
 * @param h the harness
 * @param name the file name
 * @returns the file id
 */
async function importText(h: Harness, name: string): Promise<string> {
  const path = join(h.base, 'sources', name);
  await writeFile(path, `notes ${name}`);
  const [result] = await h.ok('files:import', { sourcePaths: [path] });
  if (result?.file == null) throw new Error('The text file could not be imported');
  return result.file.id;
}

/**
 * Resolves once the mock received this many Ollama chat requests.
 *
 * @param mock the mock
 * @param count the number of requests
 * @returns resolves once they arrived
 */
async function chats(mock: MockProvider, count: number): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (chatContents(mock).length < count) {
    if (Date.now() > deadline) throw new Error('The mock never got the request');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/**
 * Reads rows of the open workspace's database read-only.
 *
 * @param h the harness
 * @param workspaceId the workspace
 * @param sql the query
 * @param parameters its parameters
 * @returns the rows
 */
function rawRows(h: Harness, workspaceId: string, sql: string, ...parameters: unknown[]): unknown[] {
  const raw = new Database(join(h.userData, 'workspaces', workspaceId, 'assetforge.sqlite'), { readonly: true });
  try {
    return raw.prepare(sql).all(...parameters);
  } finally {
    raw.close();
  }
}

/**
 * Marks a file trashed in the workspace database behind the app's back: a trash whose cancel never reached the
 * running job, as when it lands between the provider's answer and the write.
 *
 * @param h the harness
 * @param workspaceId the workspace
 * @param fileId the file, an inbox file (no asset, no role)
 */
function markTrashed(h: Harness, workspaceId: string, fileId: string): void {
  const raw = new Database(join(h.userData, 'workspaces', workspaceId, 'assetforge.sqlite'), {
    readonly: false,
    timeout: 5000,
  });
  try {
    raw.prepare('UPDATE file SET deleted_at = ? WHERE id = ?').run(new Date().toISOString(), fileId);
  } finally {
    raw.close();
  }
}

/**
 * Starts an in-process mock on a free port and keeps it for closing.
 *
 * @param mocks the mocks to close after the test
 * @param options the mock's options
 * @returns the mock
 */
async function startTrackedMock(
  mocks: MockProvider[],
  options: Parameters<typeof startMockProvider>[0],
): Promise<MockProvider> {
  const mock = await startMockProvider({ port: 0, ...options });
  mocks.push(mock);
  return mock;
}

/**
 * Creates the workspace of a test.
 *
 * @param h the harness
 * @returns the workspace id
 */
async function createCaptionsWorkspace(h: Harness): Promise<string> {
  return (await h.ok('workspace:create', { name: 'Captions', rootPath: join(h.base, 'workspace') })).id;
}

describe('image captions acceptance', () => {
  let h: Harness;
  const mocks: MockProvider[] = [];

  beforeEach(async () => {
    h = await createHarness();
  });
  afterEach(async () => {
    await h.call('jobs:cancelAll', {});
    await h.close();
    await Promise.allSettled(mocks.splice(0).map((mock) => mock.close()));
  });

  /**
   * Starts an in-process mock that is closed after the test.
   *
   * @param options the mock's options
   * @returns the mock
   */
  function mockOf(options: Parameters<typeof startMockProvider>[0]): Promise<MockProvider> {
    return startTrackedMock(mocks, options);
  }

  /**
   * Creates the workspace of the test.
   *
   * @returns the workspace id
   */
  function createWorkspace(): Promise<string> {
    return createCaptionsWorkspace(h);
  }

  it('a batch writes AI captions, skips present ones and proposes for manual ones with force', async () => {
    const mock = await mockOf({ apiKey: TEST_KEY });
    const hanging = await mockOf({ apiKey: TEST_KEY_2, failures: ['hang'] });
    const entry = await h.provider({ name: 'Mock', url: mock.url, apiKey: TEST_KEY });
    const slow = await h.provider({ name: 'Slow', url: hanging.url, apiKey: TEST_KEY_2 });
    const workspaceId = await createWorkspace();
    const [none, ai, manual, busy] = (await h.importImages(4)) as [string, string, string, string];
    const text = await importText(h, 'notes.txt');
    const all = files([none, ai, manual, busy, text]);
    const start = { target: all, providerId: entry.id, model: MOCK_MODEL };

    // An AI caption through a job of its own, a manual one through the editor.
    await runCaptions(h, { ...start, target: files([ai]), force: false }, 1);
    const aiBefore = await captionOf(h, ai);
    expect(aiBefore).toMatchObject({
      caption: { origin: 'ai', providerName: 'Mock', model: MOCK_MODEL, promptName: 'Default' },
      proposal: null,
    });
    const manualBefore = await saveManual(h, manual, 'A hand-written caption.\nWith a second line.');
    expect(manualBefore).toMatchObject({
      caption: { text: 'A hand-written caption.\nWith a second line.', origin: 'manual', providerName: null },
      proposal: null,
    });
    // A file held by a running caption job counts as queued, also when it has a manual caption and force is on.
    await saveManual(h, busy, 'Busy.');
    expect(
      (await h.ok('captions:enqueue', { ...start, target: files([busy]), providerId: slow.id, force: true })).enqueued,
    ).toBe(1);
    await chats(hanging, 1);

    expect((await recordOf(h, none)).captionOrigin).toBeNull();
    expect((await recordOf(h, ai)).captionOrigin).toBe('ai');
    expect((await recordOf(h, manual)).captionOrigin).toBe('manual');
    expect(await listedIds(h, { caption: 'missing' })).toEqual([none]);
    expect(await listedIds(h, { caption: 'present' })).toEqual([ai, manual, busy].sort());

    // Without force: only the file without a caption.
    expect(await h.ok('captions:preview', { target: all, providerId: entry.id, force: false })).toEqual({
      toCaption: 1,
      toReplace: 0,
      toPropose: 0,
      alreadyCaptioned: 2,
      alreadyQueued: 1,
      notAnalysable: 1,
    });
    const filterTarget = { kind: 'fileFilter' as const, filter: { scope: allFiles, caption: 'missing' as const } };
    expect(await h.ok('captions:preview', { target: filterTarget, force: false })).toMatchObject({ toCaption: 1 });
    // The asset filter reaches the reader: every file is in the inbox, so none belongs to an asset.
    const assetFilterTarget = { ...filterTarget, filter: { ...filterTarget.filter, asset: {} } };
    expect(await h.ok('captions:preview', { target: assetFilterTarget, force: false })).toMatchObject({ toCaption: 0 });
    const succeeded = (await h.ok('jobs:summary', {})).succeeded;
    expect(await h.ok('captions:enqueue', { ...start, force: false })).toEqual({
      enqueued: 1,
      skipped: { notFound: 0, notAnalysable: 1, alreadyQueued: 1, alreadyCaptioned: 2 },
    });
    await h.until((summary) => summary.succeeded === succeeded + 1);
    const noneAfter = await captionOf(h, none);
    expect(noneAfter).toMatchObject({
      caption: { origin: 'ai', providerName: 'Mock', model: MOCK_MODEL, promptName: 'Default' },
      proposal: null,
    });
    expect(noneAfter.caption!.text.length).toBeGreaterThan(0);
    expect(await captionOf(h, ai)).toEqual(aiBefore);
    expect(await captionOf(h, manual)).toEqual(manualBefore);
    // The job sends the prompt's text and nothing appended.
    expect(chatContents(mock)).toEqual([CAPTION_PROMPT, CAPTION_PROMPT]);

    // A second start without force queues nothing.
    expect(await h.ok('captions:enqueue', { ...start, force: false })).toEqual({
      enqueued: 0,
      skipped: { notFound: 0, notAnalysable: 1, alreadyQueued: 1, alreadyCaptioned: 3 },
    });

    // With force and another prompt: AI captions replaced, the manual one kept and given a proposal.
    const second = await h.ok('analysisPrompts:save', { purpose: 'caption', name: 'Second', text: 'Caption it.' });
    expect(await h.ok('captions:preview', { target: all, providerId: entry.id, force: true })).toEqual({
      toCaption: 0,
      toReplace: 2,
      toPropose: 1,
      alreadyCaptioned: 0,
      alreadyQueued: 1,
      notAnalysable: 1,
    });
    const beforeForce = (await h.ok('jobs:summary', {})).succeeded;
    expect(await h.ok('captions:enqueue', { ...start, promptId: second.id, force: true })).toEqual({
      enqueued: 3,
      skipped: { notFound: 0, notAnalysable: 1, alreadyQueued: 1, alreadyCaptioned: 0 },
    });
    await h.until((summary) => summary.succeeded === beforeForce + 3);
    expect(chatContents(mock).slice(2)).toEqual(['Caption it.', 'Caption it.', 'Caption it.']);
    for (const [fileId, before] of [
      [none, noneAfter],
      [ai, aiBefore],
    ] as const) {
      const after = await captionOf(h, fileId);
      expect(after).toMatchObject({ caption: { origin: 'ai', promptName: 'Second' }, proposal: null });
      expect(after.caption!.text).toBe(before.caption!.text);
      expect(after.caption!.updatedAt > before.caption!.updatedAt).toBe(true);
    }
    const manualAfter = await captionOf(h, manual);
    expect(manualAfter.caption).toEqual(manualBefore.caption);
    expect(manualAfter.proposal).toMatchObject({ providerName: 'Mock', model: MOCK_MODEL, promptName: 'Second' });
    expect(manualAfter.proposal!.text.length).toBeGreaterThan(0);
    expect(await recordOf(h, manual)).toMatchObject({ captionOrigin: 'manual', hasCaptionProposal: true });
    expect(await recordOf(h, none)).toMatchObject({ captionOrigin: 'ai', hasCaptionProposal: false });
    expect(await listedIds(h, { hasCaptionProposal: true })).toEqual([manual]);

    // No caption text in a job payload, a job error or a job result (spec anti-goal), nor in a log line.
    await h.ok('jobs:cancelAll', {});
    await h.until((summary) => active(summary) === 0);
    const texts = [noneAfter.caption!.text, manualBefore.caption!.text, manualAfter.proposal!.text, 'Busy.'];
    const jobs = rawRows(h, workspaceId, 'SELECT * FROM job');
    expect(jobs.length).toBeGreaterThanOrEqual(6);
    const views = (await h.ok('jobs:list', page)).items;
    expect(views.filter((view) => view.type === CAPTION_FILE_JOB)).toHaveLength(views.length);
    for (const stored of [...jobs, ...views].map((row) => JSON.stringify(row))) {
      for (const caption of texts) expect(stored).not.toContain(JSON.stringify(caption).slice(1, -1));
    }
    for (const line of h.logs) for (const caption of texts) expect(line).not.toContain(caption);
  });

  it('a proposal lives only while the caption is manual, and a stale save writes nothing', async () => {
    const mock = await mockOf({ apiKey: TEST_KEY });
    const entry = await h.provider({ name: 'Mock', url: mock.url, apiKey: TEST_KEY });
    await createWorkspace();
    const [fileId] = (await h.importImages(1)) as [string];
    const force = { target: files([fileId]), providerId: entry.id, model: MOCK_MODEL, force: true };

    const first = await saveManual(h, fileId, 'Hand text.');
    await runCaptions(h, force, 1);
    const proposed = await captionOf(h, fileId);
    expect(proposed.caption).toEqual(first.caption);
    const proposal = proposed.proposal!;
    expect(proposal).toMatchObject({ providerName: 'Mock', model: MOCK_MODEL, promptName: 'Default' });
    expect(await recordOf(h, fileId)).toMatchObject({ captionOrigin: 'manual', hasCaptionProposal: true });
    expect(await listedIds(h, { hasCaptionProposal: true })).toEqual([fileId]);

    // Accept naming another creation time is refused and keeps the proposal.
    const otherTime = new Date(Date.parse(proposal.createdAt) + 1000).toISOString();
    expect(await errorOf(h, 'captions:acceptProposal', { fileId, createdAt: otherTime })).toEqual({
      code: 'invalid_operation',
      message: CAPTION_PROPOSAL_STALE_MESSAGE,
    });
    expect((await captionOf(h, fileId)).proposal).toEqual(proposal);

    // An edit of the manual caption keeps the proposal; a save from the old base writes nothing.
    const edited = await h.ok('captions:save', {
      fileId,
      text: 'Hand text, edited.',
      baseUpdatedAt: first.caption!.updatedAt,
    });
    expect(edited).toMatchObject({ caption: { text: 'Hand text, edited.', origin: 'manual' }, proposal });
    for (const baseUpdatedAt of [first.caption!.updatedAt, null]) {
      expect(await errorOf(h, 'captions:save', { fileId, text: 'Lost update.', baseUpdatedAt })).toEqual({
        code: 'invalid_operation',
        message: CAPTION_CHANGED_MESSAGE,
      });
    }
    expect(await errorOf(h, 'captions:save', { fileId, text: '', baseUpdatedAt: first.caption!.updatedAt })).toEqual({
      code: 'invalid_operation',
      message: CAPTION_CHANGED_MESSAGE,
    });
    expect(await captionOf(h, fileId)).toEqual(edited);

    // Accept with the right creation time: the provider's text with origin ai and the proposal's record.
    const accepted = await h.ok('captions:acceptProposal', { fileId, createdAt: proposal.createdAt });
    expect(accepted).toMatchObject({
      caption: {
        text: proposal.text,
        origin: 'ai',
        providerName: proposal.providerName,
        model: proposal.model,
        promptName: proposal.promptName,
      },
      proposal: null,
    });
    expect(await captionOf(h, fileId)).toEqual(accepted);
    expect(await recordOf(h, fileId)).toMatchObject({ captionOrigin: 'ai', hasCaptionProposal: false });
    expect(await listedIds(h, { hasCaptionProposal: true })).toEqual([]);
    expect(await errorOf(h, 'captions:acceptProposal', { fileId, createdAt: proposal.createdAt })).toEqual({
      code: 'not_found',
      message: CAPTION_NO_PROPOSAL_MESSAGE,
    });

    // Discard deletes only the proposal.
    const manualAgain = await saveManual(h, fileId, 'Manual again.');
    await runCaptions(h, force, 1);
    expect((await captionOf(h, fileId)).proposal).not.toBeNull();
    expect(await h.ok('captions:discardProposal', { fileId })).toEqual(manualAgain);
    expect((await recordOf(h, fileId)).hasCaptionProposal).toBe(false);

    // Saving an empty text removes the caption and its proposal.
    await runCaptions(h, force, 1);
    expect((await recordOf(h, fileId)).hasCaptionProposal).toBe(true);
    expect(await saveManual(h, fileId, '  \n\t ')).toEqual({ caption: null, proposal: null });
    expect(await recordOf(h, fileId)).toMatchObject({ captionOrigin: null, hasCaptionProposal: false });
    expect(await listedIds(h, { caption: 'missing' })).toEqual([fileId]);
    expect(await listedIds(h, { caption: 'present' })).toEqual([]);

    // Save as caption (the kept Image to prompt text) leaves no manual caption and deletes the proposal too.
    await saveManual(h, fileId, 'Manual once more.');
    await runCaptions(h, force, 1);
    expect((await captionOf(h, fileId)).proposal).not.toBeNull();
    const described = await h.ok('analysis:describe', {
      requestId: randomUUID(),
      fileId,
      model: MOCK_MODEL,
      providerId: entry.id,
    });
    if (!described.ok) throw new Error(`describe failed: ${described.code}`);
    expect(await h.ok('captions:saveDescribed', { fileId })).toMatchObject({
      caption: { text: described.text, origin: 'ai' },
      proposal: null,
    });
    expect((await recordOf(h, fileId)).hasCaptionProposal).toBe(false);
  });

  it('reroute moves analysis and caption jobs to another provider and model; delete is refused meanwhile', async () => {
    const two = await startTwoMocks({ failuresA: ['hang'] });
    mocks.push(two.a, two.b);
    const a = await h.provider({ name: 'A', url: two.a.url, apiKey: TEST_KEY });
    const b = await h.ok('providers:save', {
      kind: 'openai',
      name: 'B',
      baseUrl: `${two.b.url}/v1`,
      apiKey: TEST_KEY_2,
      timeoutSeconds: 30,
      taggingModel: null,
      promptModel: null,
    });
    await createWorkspace();
    const [held, tagged1, tagged2, captioned1, captioned2] = (await h.importImages(5)) as [
      string,
      string,
      string,
      string,
      string,
    ];

    // One caption job hangs on A: the entry has an active caption job and nothing else.
    expect(
      (await h.ok('captions:enqueue', { target: files([held]), providerId: a.id, model: MOCK_MODEL, force: false }))
        .enqueued,
    ).toBe(1);
    await chats(two.a, 1);
    expect(await errorOf(h, 'providers:delete', { id: a.id })).toEqual({
      code: 'invalid_operation',
      message: ACTIVE_JOBS_MESSAGE,
    });
    expect((await h.ok('providers:list', {})).providers.map((provider) => provider.id)).toContain(a.id);

    // Two analysis and two caption jobs wait behind it and are counted together.
    const analysis = { model: MOCK_MODEL, mode: 'apply' as const, force: true, providerId: a.id };
    expect((await h.ok('analysis:enqueue', { ...analysis, target: files([tagged1, tagged2]) })).enqueued).toBe(2);
    const captions = { model: MOCK_MODEL, force: false, providerId: a.id };
    expect((await h.ok('captions:enqueue', { ...captions, target: files([captioned1, captioned2]) })).enqueued).toBe(2);
    expect(await h.ok('jobs:waitingByProvider', {})).toEqual([{ providerId: a.id, providerName: 'A', waiting: 4 }]);

    expect(await h.ok('jobs:reroute', { fromProviderId: a.id, toProviderId: b.id, model: MOCK_SLASH_MODEL })).toEqual({
      moved: 4,
    });
    await h.until((summary) => summary.succeeded === 4);

    const completions = two.b.requests.filter((request) => request.path === '/v1/chat/completions');
    expect(completions).toHaveLength(4);
    for (const request of completions) expect(request.body).toMatchObject({ model: MOCK_SLASH_MODEL });
    for (const fileId of [captioned1, captioned2]) {
      expect((await captionOf(h, fileId)).caption).toMatchObject({
        origin: 'ai',
        providerName: 'B',
        model: MOCK_SLASH_MODEL,
        promptName: 'Default',
      });
    }
    for (const fileId of [tagged1, tagged2]) {
      expect((await recordOf(h, fileId)).tags.some((tag) => tag.origin === 'ai')).toBe(true);
    }
    const moved = (await h.ok('jobs:list', { ...page, providerId: b.id })).items;
    expect(moved.map((job) => job.type).sort()).toEqual(
      [ANALYZE_FILE_JOB, ANALYZE_FILE_JOB, CAPTION_FILE_JOB, CAPTION_FILE_JOB].sort(),
    );
    for (const job of moved) {
      expect(job).toMatchObject({ status: 'succeeded', providerName: 'B', model: MOCK_SLASH_MODEL });
    }
    // The running caption job stayed on A.
    expect((await h.ok('jobs:list', { ...page, providerId: a.id })).items).toMatchObject([
      { type: CAPTION_FILE_JOB, status: 'running', fileId: held },
    ]);

    await h.ok('jobs:cancelAll', {});
    await h.until((summary) => active(summary) === 0);
    expect(await h.ok('providers:delete', { id: a.id })).toEqual({});
  });

  it('trash cancels a waiting caption job, keeps the caption through restore and purge deletes it', async () => {
    const mock = await mockOf({ apiKey: TEST_KEY });
    const hanging = await mockOf({ apiKey: TEST_KEY_2, failures: ['hang'] });
    const entry = await h.provider({ name: 'Mock', url: mock.url, apiKey: TEST_KEY });
    const slow = await h.provider({ name: 'Slow', url: hanging.url, apiKey: TEST_KEY_2 });
    const workspaceId = await createWorkspace();
    const [kept, waiting, held] = (await h.importImages(3)) as [string, string, string];

    // A manual caption with a proposal.
    await saveManual(h, kept, 'Kept through the trash.');
    await runCaptions(h, { target: files([kept]), providerId: entry.id, model: MOCK_MODEL, force: true }, 1);
    const before = await captionOf(h, kept);
    expect(before.caption).not.toBeNull();
    expect(before.proposal).not.toBeNull();

    // One caption job hangs on the slow entry, the next one waits behind it.
    const slowStart = { providerId: slow.id, model: MOCK_MODEL, force: false };
    await h.ok('captions:enqueue', { ...slowStart, target: files([held]) });
    await chats(hanging, 1);
    await h.ok('captions:enqueue', { ...slowStart, target: files([waiting]) });
    expect(await h.ok('jobs:waitingByProvider', {})).toEqual([
      { providerId: slow.id, providerName: 'Slow', waiting: 1 },
    ]);

    const trashed = await h.ok('files:trashMany', { fileIds: [waiting, kept] });
    expect(trashed.items.map((item) => item.error)).toEqual([null, null]);
    const slowJobs = (await h.ok('jobs:list', { ...page, providerId: slow.id })).items;
    expect(slowJobs.find((job) => job.fileId === waiting)).toMatchObject({ status: 'cancelled' });
    expect(slowJobs.find((job) => job.fileId === held)).toMatchObject({ status: 'running' });

    // A trashed file keeps its caption, is no target and takes no caption.
    expect(await captionOf(h, kept)).toEqual(before);
    expect(await recordOf(h, kept, true)).toMatchObject({ captionOrigin: 'manual', hasCaptionProposal: true });
    expect(
      await errorOf(h, 'captions:save', { fileId: kept, text: 'Edited.', baseUpdatedAt: before.caption!.updatedAt }),
    ).toEqual({ code: 'invalid_operation', message: TRASHED_MESSAGE });
    const target = { target: files([kept]), providerId: entry.id, force: true };
    expect(await h.ok('captions:preview', target)).toEqual({
      toCaption: 0,
      toReplace: 0,
      toPropose: 0,
      alreadyCaptioned: 0,
      alreadyQueued: 0,
      notAnalysable: 1,
    });
    expect(await h.ok('captions:enqueue', { ...target, model: MOCK_MODEL })).toEqual({
      enqueued: 0,
      skipped: { notFound: 0, notAnalysable: 1, alreadyQueued: 0, alreadyCaptioned: 0 },
    });
    expect(await captionOf(h, kept)).toEqual(before);

    // Restore brings the caption and the proposal back unchanged.
    const restored = await h.ok('files:restoreMany', { fileIds: [kept] });
    expect(restored.items[0]!.error).toBeNull();
    expect(await captionOf(h, kept)).toEqual(before);

    // Purge removes both rows.
    const rows = (table: string) => rawRows(h, workspaceId, `SELECT file_id FROM ${table} WHERE file_id = ?`, kept);
    expect(rows('file_caption')).toHaveLength(1);
    expect(rows('file_caption_proposal')).toHaveLength(1);
    await h.ok('files:trashMany', { fileIds: [kept] });
    const purged = await h.ok('files:purgeMany', { fileIds: [kept] });
    expect(purged.items[0]!.error).toBeNull();
    expect(rows('file_caption')).toHaveLength(0);
    expect(rows('file_caption_proposal')).toHaveLength(0);
  });

  it('a caption job whose file is trashed while the provider answers writes nothing', async () => {
    // Every chat answer is held, so the trash lands while the request is open.
    const mock = await mockOf({ apiKey: TEST_KEY, delayMs: 1500 });
    const entry = await h.provider({ name: 'Mock', url: mock.url, apiKey: TEST_KEY });
    const workspaceId = await createWorkspace();
    const [cancelled, failed] = (await h.importImages(2)) as [string, string];
    const start = { providerId: entry.id, model: MOCK_MODEL, force: false };
    const rows = (fileId: string) =>
      ['file_caption', 'file_caption_proposal'].map((table) =>
        rawRows(h, workspaceId, `SELECT file_id FROM ${table} WHERE file_id = ?`, fileId),
      );
    const jobOf = async (fileId: string) => (await h.ok('jobs:list', page)).items.find((job) => job.fileId === fileId);

    // Through the trash: the running job is cancelled and its answer is dropped.
    await h.ok('captions:enqueue', { ...start, target: files([cancelled]) });
    await chats(mock, 1);
    expect((await h.ok('files:trashMany', { fileIds: [cancelled] })).items[0]!.error).toBeNull();
    await h.until((summary) => summary.cancelled >= 1 && active(summary) === 0);
    expect(await jobOf(cancelled)).toMatchObject({ status: 'cancelled' });

    // Trashed behind the job's back: the answer arrives, the write finds the file trashed and the job fails.
    await h.ok('captions:enqueue', { ...start, target: files([failed]) });
    await chats(mock, 2);
    markTrashed(h, workspaceId, failed);
    await h.until((summary) => summary.failed >= 1 && active(summary) === 0);
    expect(await jobOf(failed)).toMatchObject({ status: 'failed', errorCode: 'file_unavailable' });

    for (const fileId of [cancelled, failed]) {
      expect(await captionOf(h, fileId)).toEqual({ caption: null, proposal: null });
      expect(await recordOf(h, fileId, true)).toMatchObject({ captionOrigin: null, hasCaptionProposal: false });
      expect(rows(fileId)).toEqual([[], []]);
    }
  });

  it('Image to prompt then Save as caption stores origin ai with the provider, model and prompt of the request', async () => {
    const mock = await mockOf({ apiKey: TEST_KEY });
    const entry = await h.provider({ name: 'Mock', url: mock.url, apiKey: TEST_KEY });
    await createWorkspace();
    const [fileId, other] = (await h.importImages(2)) as [string, string];
    const describeAgain = { code: 'invalid_operation', message: CAPTION_DESCRIBE_AGAIN_MESSAGE };

    expect(await errorOf(h, 'captions:saveDescribed', { fileId })).toEqual(describeAgain);
    const prose = await h.ok('analysisPrompts:save', { purpose: 'image_prompt', name: 'Prose', text: 'Describe it.' });
    const answer = await h.ok('analysis:describe', {
      requestId: randomUUID(),
      fileId,
      model: MOCK_MODEL,
      promptId: prose.id,
      providerId: entry.id,
    });
    if (!answer.ok) throw new Error(`describe failed: ${answer.code}`);
    expect(chatContents(mock)).toEqual(['Describe it.']);

    // The kept text belongs to the described file only.
    expect(await errorOf(h, 'captions:saveDescribed', { fileId: other })).toEqual(describeAgain);
    expect((await captionOf(h, other)).caption).toBeNull();

    const saved = await h.ok('captions:saveDescribed', { fileId });
    expect(saved).toEqual({
      caption: {
        text: answer.text,
        origin: 'ai',
        providerName: 'Mock',
        model: MOCK_MODEL,
        promptName: 'Prose',
        updatedAt: saved.caption!.updatedAt,
      },
      proposal: null,
    });
    expect(await captionOf(h, fileId)).toEqual(saved);
    expect((await recordOf(h, fileId)).captionOrigin).toBe('ai');
  });
});
