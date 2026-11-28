import { join } from 'node:path';
import { ipcContract, type FileCaption } from '@assetforge/contracts';
import { saveDescribedCaption } from '@assetforge/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createKeptDescription } from '../src/main/kept-description.js';
import { createHarness, type Harness } from './analysis-harness.js';

// The core caption functions are stubs until lane core lands; this test replaces the one it checks the call of.
vi.mock('@assetforge/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@assetforge/core')>()),
  saveDescribedCaption: vi.fn(),
}));

const fileA = '0a2b8c1e-5d4a-4b6e-8f10-1a2b3c4d5e6f';
const fileB = '1b2b8c1e-5d4a-4b6e-8f10-1a2b3c4d5e6f';

const answer = { fileId: fileA, text: 'A red fox.', providerName: 'Gateway', model: 'm', promptName: 'Default' };

describe('the kept description slot', () => {
  it('keeps one answer and answers it for its file only', () => {
    const slot = createKeptDescription();
    expect(slot.kept(fileA)).toBeNull();
    slot.keep(answer);
    expect(slot.kept(fileA)).toEqual(answer);
    expect(slot.kept(fileB)).toBeNull();
    // Reading does not consume it.
    expect(slot.kept(fileA)).toEqual(answer);
  });

  it('a new answer replaces the one before, and clear empties the slot', () => {
    const slot = createKeptDescription();
    slot.keep(answer);
    slot.keep({ ...answer, fileId: fileB, text: 'A grey wolf.' });
    expect(slot.kept(fileA)).toBeNull();
    expect(slot.kept(fileB)?.text).toBe('A grey wolf.');
    slot.clear();
    expect(slot.kept(fileB)).toBeNull();
  });

  it('answers copies, so a caller cannot change the kept answer', () => {
    const slot = createKeptDescription();
    const entry = { ...answer };
    slot.keep(entry);
    entry.text = 'changed';
    const read = slot.kept(fileA)!;
    read.text = 'changed again';
    expect(slot.kept(fileA)?.text).toBe('A red fox.');
  });
});

describe('captions:saveDescribed', () => {
  let h: Harness;

  beforeEach(async () => {
    h = await createHarness();
    vi.mocked(saveDescribedCaption).mockReset();
  });
  afterEach(async () => {
    await h.close();
  });

  it('saveDescribed stores only the kept text', async () => {
    // The contract refuses a text sent by the renderer.
    expect(ipcContract['captions:saveDescribed'].request.safeParse({ fileId: fileA, text: 'x' }).success).toBe(false);
    await h.ok('workspace:create', { name: 'Kept', rootPath: join(h.base, 'workspace') });
    const refused = await h.call('captions:saveDescribed', { fileId: fileA, text: 'A claimed answer.' });
    expect(refused).toMatchObject({ ok: false, error: { code: 'invalid_request' } });
    expect(saveDescribedCaption).not.toHaveBeenCalled();

    const stored: FileCaption = {
      caption: {
        text: answer.text,
        origin: 'ai',
        providerName: 'Gateway',
        model: 'm',
        promptName: 'Default',
        updatedAt: '2026-11-28T10:00:00.000Z',
      },
      proposal: null,
    };
    vi.mocked(saveDescribedCaption).mockResolvedValue(stored);
    const kept = vi.spyOn(h.services.describe, 'kept').mockReturnValue(answer);

    expect(await h.ok('captions:saveDescribed', { fileId: fileA })).toEqual(stored);
    expect(kept).toHaveBeenCalledWith(fileA);
    expect(saveDescribedCaption).toHaveBeenCalledTimes(1);
    expect(vi.mocked(saveDescribedCaption).mock.calls[0]![1]).toEqual({
      fileId: fileA,
      text: 'A red fox.',
      record: { providerName: 'Gateway', model: 'm', promptName: 'Default' },
    });
  });
});
