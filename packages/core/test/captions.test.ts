import { describe, expect, it } from 'vitest';
import {
  CAPTION_CHANGED_MESSAGE,
  CAPTION_DESCRIBE_AGAIN_MESSAGE,
  CAPTION_NO_PROPOSAL_MESSAGE,
  CAPTION_NOT_SUPPORTED_MESSAGE,
  CAPTION_PROPOSAL_STALE_MESSAGE,
} from '@assetforge/contracts';
import {
  acceptCaptionProposal,
  discardCaptionProposal,
  getCaption,
  saveCaption,
  saveDescribedCaption,
  TRASHED_FILE_MESSAGE,
} from '../src/index.js';
import { setup, T0, UNKNOWN_ID, type Setup } from './analysis-setup.js';
import { connectCaptions } from './memory-captions.js';

const RECORD = { providerName: 'Local', model: 'mock-vision', promptName: 'Default' };

/** A setup whose caption fakes are connected, with one live PNG. */
async function captionSetup(): Promise<Setup & { fileId: string }> {
  const c = await setup();
  connectCaptions(c.db);
  return { ...c, fileId: c.seedFile().id };
}

/** The error a promise rejects with. */
async function errorOf(promise: Promise<unknown>): Promise<{ code: string; message: string }> {
  return promise.then(
    () => {
      throw new Error('expected a rejection');
    },
    (error: { code: string; message: string }) => error,
  );
}

/** Puts a waiting proposal beside a manual caption of the file. */
function seedProposal(c: Setup, fileId: string, createdAt = T0): void {
  c.db.captions.captions.set(fileId, {
    fileId,
    text: 'Hand',
    origin: 'manual',
    providerName: null,
    model: null,
    promptName: null,
    updatedAt: T0,
  });
  c.db.captions.proposals.set(fileId, { fileId, text: 'Proposed', ...RECORD, createdAt });
}

describe('caption use cases', () => {
  it('saveCaption cleans the text and stores origin manual', async () => {
    const c = await captionSetup();
    const view = await saveCaption(c.session, { fileId: c.fileId, text: ' a\u0007b ', baseUpdatedAt: null });
    expect(view.caption).toMatchObject({ text: 'ab', origin: 'manual', providerName: null, model: null });
    expect(view.proposal).toBeNull();
    const tooLong = await errorOf(
      saveCaption(c.session, { fileId: c.fileId, text: 'x'.repeat(8001), baseUpdatedAt: view.caption!.updatedAt }),
    );
    expect(tooLong.code).toBe('validation_failed');
    expect(c.db.captions.captions.get(c.fileId)!.text).toBe('ab');
  });

  it('the length is checked after cleaning: padding over the limit is saved, a cleaned text over it is refused', async () => {
    const c = await captionSetup();
    const padded = `  ${'a'.repeat(8000)}\u0007\u0007  `;
    const view = await saveCaption(c.session, { fileId: c.fileId, text: padded, baseUpdatedAt: null });
    expect(view.caption!.text).toBe('a'.repeat(8000));
    const tooLong = await errorOf(
      saveCaption(c.session, {
        fileId: c.fileId,
        text: ` ${'b'.repeat(8001)} `,
        baseUpdatedAt: view.caption!.updatedAt,
      }),
    );
    expect(tooLong).toMatchObject({ code: 'validation_failed', message: 'The caption is too long' });
    expect(c.db.captions.captions.get(c.fileId)!.text).toBe('a'.repeat(8000));
  });

  it('an empty text after cleaning removes the caption', async () => {
    const c = await captionSetup();
    const saved = await saveCaption(c.session, { fileId: c.fileId, text: 'Text', baseUpdatedAt: null });
    const view = await saveCaption(c.session, {
      fileId: c.fileId,
      text: '\u0000 ',
      baseUpdatedAt: saved.caption!.updatedAt,
    });
    expect(view).toEqual({ caption: null, proposal: null });
    expect(c.db.captions.captions.has(c.fileId)).toBe(false);
  });

  it('a changed caption answers invalid_operation with CAPTION_CHANGED_MESSAGE and keeps the stored text', async () => {
    const c = await captionSetup();
    await saveCaption(c.session, { fileId: c.fileId, text: 'First', baseUpdatedAt: null });
    const error = await errorOf(saveCaption(c.session, { fileId: c.fileId, text: 'Second', baseUpdatedAt: null }));
    expect(error).toMatchObject({ code: 'invalid_operation', message: CAPTION_CHANGED_MESSAGE });
    expect(c.db.captions.captions.get(c.fileId)!.text).toBe('First');
  });

  it('two saves at the same time get distinct updatedAt', async () => {
    const c = await captionSetup();
    const first = await saveCaption(c.session, { fileId: c.fileId, text: 'One', baseUpdatedAt: null });
    const second = await saveCaption(c.session, {
      fileId: c.fileId,
      text: 'Two',
      baseUpdatedAt: first.caption!.updatedAt,
    });
    expect(second.caption!.updatedAt > first.caption!.updatedAt).toBe(true);
    const stale = await errorOf(
      saveCaption(c.session, { fileId: c.fileId, text: 'Three', baseUpdatedAt: first.caption!.updatedAt }),
    );
    expect(stale.message).toBe(CAPTION_CHANGED_MESSAGE);
  });

  it('a file that cannot carry a caption answers CAPTION_NOT_SUPPORTED_MESSAGE', async () => {
    const c = await captionSetup();
    const refused = [
      c.seedFile({ mimeType: 'image/svg+xml', originalName: 'a.svg', previewable: false }),
      c.seedFile({ mimeType: 'video/mp4', originalName: 'a.mp4', previewable: false, kind: 'video' }),
      c.seedFile({ status: 'pending', sha256: null }),
    ];
    for (const file of refused) {
      const error = await errorOf(saveCaption(c.session, { fileId: file.id, text: 'x', baseUpdatedAt: null }));
      expect(error).toMatchObject({ code: 'invalid_operation', message: CAPTION_NOT_SUPPORTED_MESSAGE });
    }
    const trashed = c.seedFile({ deletedAt: T0 });
    const trashError = await errorOf(saveCaption(c.session, { fileId: trashed.id, text: 'x', baseUpdatedAt: null }));
    expect(trashError).toMatchObject({ code: 'invalid_operation', message: TRASHED_FILE_MESSAGE });
    const unknown = await errorOf(saveCaption(c.session, { fileId: UNKNOWN_ID, text: 'x', baseUpdatedAt: null }));
    expect(unknown.code).toBe('not_found');
    expect(c.db.captions.captions.size).toBe(0);

    seedProposal(c, trashed.id);
    expect((await getCaption(c.session, trashed.id)).caption!.text).toBe('Hand');
    expect((await errorOf(getCaption(c.session, UNKNOWN_ID))).code).toBe('not_found');
  });

  it('every caption use case answers an unknown file with not_found and the same message', async () => {
    const c = await captionSetup();
    const errors = [
      await errorOf(getCaption(c.session, UNKNOWN_ID)),
      await errorOf(saveCaption(c.session, { fileId: UNKNOWN_ID, text: 'x', baseUpdatedAt: null })),
      await errorOf(discardCaptionProposal(c.session, UNKNOWN_ID)),
      await errorOf(acceptCaptionProposal(c.session, { fileId: UNKNOWN_ID, createdAt: T0 })),
    ];
    for (const error of errors) expect(error).toMatchObject({ code: 'not_found', message: 'File not found' });
  });

  it('saveDescribedCaption stores origin ai with the record and deletes the proposal', async () => {
    const c = await captionSetup();
    seedProposal(c, c.fileId);
    const view = await saveDescribedCaption(c.session, { fileId: c.fileId, text: ' Described\u0001 ', record: RECORD });
    expect(view.caption).toMatchObject({ text: 'Described', origin: 'ai', ...RECORD });
    expect(view.proposal).toBeNull();
    const error = await errorOf(saveDescribedCaption(c.session, { fileId: c.fileId, text: ' \u0000', record: RECORD }));
    expect(error).toMatchObject({ code: 'invalid_operation', message: CAPTION_DESCRIBE_AGAIN_MESSAGE });
    expect(c.db.captions.captions.get(c.fileId)!.text).toBe('Described');
  });

  it('acceptCaptionProposal', async () => {
    const c = await captionSetup();
    const none = await errorOf(acceptCaptionProposal(c.session, { fileId: c.fileId, createdAt: T0 }));
    expect(none).toMatchObject({ code: 'not_found', message: CAPTION_NO_PROPOSAL_MESSAGE });

    seedProposal(c, c.fileId);
    const stale = await errorOf(
      acceptCaptionProposal(c.session, { fileId: c.fileId, createdAt: '2026-02-01T00:00:00.000Z' }),
    );
    expect(stale).toMatchObject({ code: 'invalid_operation', message: CAPTION_PROPOSAL_STALE_MESSAGE });
    expect(c.db.captions.proposals.has(c.fileId)).toBe(true);

    const view = await acceptCaptionProposal(c.session, { fileId: c.fileId, createdAt: T0 });
    expect(view).toEqual({
      caption: expect.objectContaining({ text: 'Proposed', origin: 'ai', ...RECORD }),
      proposal: null,
    });
  });

  it('discardCaptionProposal deletes the proposal and refuses a trashed file', async () => {
    const c = await captionSetup();
    seedProposal(c, c.fileId);
    const view = await discardCaptionProposal(c.session, c.fileId);
    expect(view.proposal).toBeNull();
    expect(view.caption!.origin).toBe('manual');
    const trashed = c.seedFile({ deletedAt: T0 });
    seedProposal(c, trashed.id);
    const error = await errorOf(discardCaptionProposal(c.session, trashed.id));
    expect(error.message).toBe(TRASHED_FILE_MESSAGE);
    expect(c.db.captions.proposals.has(trashed.id)).toBe(true);
  });

  it('use cases report nothing to JobEffects', async () => {
    const c = await captionSetup();
    const saved = await saveCaption(c.session, { fileId: c.fileId, text: 'A', baseUpdatedAt: null });
    await saveCaption(c.session, { fileId: c.fileId, text: '', baseUpdatedAt: saved.caption!.updatedAt });
    await saveDescribedCaption(c.session, { fileId: c.fileId, text: 'B', record: RECORD });
    expect(c.effects.changed).toEqual([]);
    expect(c.effects.added).toEqual([]);
  });
});

describe('in-memory caption repository', () => {
  it('two saves in one millisecond get distinct updatedAt', async () => {
    const c = await captionSetup();
    const captions = c.db.captions;
    await captions.saveManual({ fileId: c.fileId, text: 'One', baseUpdatedAt: null, now: T0 });
    await captions.saveManual({ fileId: c.fileId, text: 'Two', baseUpdatedAt: T0, now: T0 });
    expect(captions.captions.get(c.fileId)!.updatedAt).toBe('2026-01-01T00:00:00.001Z');
    expect(await captions.saveManual({ fileId: c.fileId, text: 'Three', baseUpdatedAt: T0, now: T0 })).toBe('changed');
  });

  it('follows the decision table of applyJobResult', async () => {
    const c = await captionSetup();
    const captions = c.db.captions;
    const apply = (force: boolean, now: string) =>
      captions.applyJobResult({ fileId: c.fileId, text: `Job ${now}`, record: RECORD, force, now });
    expect(await apply(false, T0)).toBe('captioned');
    expect(await apply(false, '2026-01-02T00:00:00.000Z')).toBe('already_captioned');
    expect(await apply(true, '2026-01-03T00:00:00.000Z')).toBe('replaced');
    const manual = await captions.saveManual({
      fileId: c.fileId,
      text: 'Hand',
      baseUpdatedAt: captions.captions.get(c.fileId)!.updatedAt,
      now: '2026-01-04T00:00:00.000Z',
    });
    expect(manual).toBe('saved');
    const before = structuredClone(captions.captions.get(c.fileId));
    expect(await apply(false, '2026-01-05T00:00:00.000Z')).toBe('already_captioned');
    expect(await apply(true, '2026-01-06T00:00:00.000Z')).toBe('proposed');
    expect(await apply(true, '2026-01-07T00:00:00.000Z')).toBe('proposed');
    expect(captions.captions.get(c.fileId)).toEqual(before);
    expect(captions.proposals.get(c.fileId)).toMatchObject({ createdAt: '2026-01-07T00:00:00.000Z' });

    const trashed = c.seedFile({ deletedAt: T0 });
    const trashedResult = await captions.applyJobResult({
      fileId: trashed.id,
      text: 'x',
      record: RECORD,
      force: true,
      now: T0,
    });
    expect(trashedResult).toBe('trashed');
    const missing = await captions.applyJobResult({
      fileId: UNKNOWN_ID,
      text: 'x',
      record: RECORD,
      force: true,
      now: T0,
    });
    expect(missing).toBe('missing');
  });
});
