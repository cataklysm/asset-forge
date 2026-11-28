import { describe, expect, test } from 'vitest';
import {
  CAPTION_FILE_JOB,
  CAPTION_RAW_TEXT_MAX,
  CAPTION_TEXT_MAX,
  CaptionFilePayloadSchema,
  CaptionPreviewSchema,
  CaptionTextSchema,
  CaptionViewSchema,
  EnqueueCaptionResultSchema,
  FileCaptionSchema,
  ANALYZE_FILE_JOB,
  VISION_JOB_TYPES,
  canCarryCaption,
  captionJobFields,
  cleanCaptionText,
  ipcContract,
} from '../src/index';

const id = '3f2b8c1e-5d4a-4b6e-8f10-1a2b3c4d5e6f';
const now = '2026-11-28T10:00:00.000Z';

const payload = {
  v: 1,
  providerId: id,
  providerName: 'Local',
  model: 'qwen',
  prompt: { name: 'Default', text: 'Describe.' },
  force: false,
};

describe('caption text', () => {
  test('cleanCaptionText trims and keeps line feed and tab', () => {
    expect(cleanCaptionText('  a\u0000b\r\n\tc\u0007 ')).toBe('ab\n\tc');
    expect(cleanCaptionText('a\rb\u001bc\u007fd\u0085e')).toBe('abcde');
    expect(cleanCaptionText('\u0000 ')).toBe('');
    expect(cleanCaptionText('line one\nline two')).toBe('line one\nline two');
  });

  test('CaptionTextSchema takes a raw text up to CAPTION_RAW_TEXT_MAX; the stored limit is checked after cleaning', () => {
    expect(CAPTION_TEXT_MAX).toBe(8000);
    expect(CAPTION_RAW_TEXT_MAX).toBe(16000);
    // A text that is only too long before cleaning (padding, control characters) passes the schema.
    expect(CaptionTextSchema.safeParse(` ${'a'.repeat(8000)} `).success).toBe(true);
    expect(CaptionTextSchema.safeParse('a'.repeat(16000)).success).toBe(true);
    expect(CaptionTextSchema.safeParse('a'.repeat(16001)).success).toBe(false);
    expect(CaptionTextSchema.safeParse('').success).toBe(true);
  });

  test('canCarryCaption', () => {
    expect(canCarryCaption({ previewable: true, status: 'complete' })).toBe(true);
    expect(canCarryCaption({ previewable: false, status: 'complete' })).toBe(false);
    expect(canCarryCaption({ previewable: true, status: 'pending' })).toBe(false);
    expect(canCarryCaption({ previewable: true, status: 'failed' })).toBe(false);
  });
});

describe('caption payload', () => {
  test('the job types', () => {
    expect(CAPTION_FILE_JOB).toBe('vision.caption_file');
    expect(VISION_JOB_TYPES).toEqual([ANALYZE_FILE_JOB, CAPTION_FILE_JOB]);
  });

  test('CaptionFilePayloadSchema refuses an unknown version and a missing force', () => {
    expect(CaptionFilePayloadSchema.safeParse(payload).success).toBe(true);
    expect(CaptionFilePayloadSchema.safeParse({ ...payload, v: 2 }).success).toBe(false);
    const { force: _force, ...withoutForce } = payload;
    expect(CaptionFilePayloadSchema.safeParse(withoutForce).success).toBe(false);
    expect(CaptionFilePayloadSchema.safeParse({ ...payload, prompt: { name: 'Default' } }).success).toBe(false);
  });

  test('captionJobFields answers nulls for a foreign payload', () => {
    expect(captionJobFields(payload)).toEqual({ providerName: 'Local', model: 'qwen' });
    expect(captionJobFields({ version: 4, model: 'qwen', mode: 'apply', prompt: null, providerName: 'Local' })).toEqual(
      { providerName: null, model: null },
    );
    expect(captionJobFields(null)).toEqual({ providerName: null, model: null });
  });
});

describe('caption views and channels', () => {
  test('a file caption holds a caption and a proposal or nulls', () => {
    const caption = {
      text: 'An oak.',
      origin: 'manual',
      providerName: null,
      model: null,
      promptName: null,
      updatedAt: now,
    };
    expect(CaptionViewSchema.safeParse(caption).success).toBe(true);
    expect(CaptionViewSchema.safeParse({ ...caption, origin: 'other' }).success).toBe(false);
    const proposal = { text: 'An oak.', providerName: 'Local', model: 'qwen', promptName: 'Default', createdAt: now };
    expect(FileCaptionSchema.safeParse({ caption, proposal }).success).toBe(true);
    expect(FileCaptionSchema.safeParse({ caption: null, proposal: null }).success).toBe(true);
    expect(FileCaptionSchema.safeParse({ caption: null, proposal: { ...proposal, model: null } }).success).toBe(false);
  });

  test('preview and enqueue answers are counts', () => {
    const preview = {
      toCaption: 1,
      toReplace: 0,
      toPropose: 0,
      alreadyCaptioned: 2,
      alreadyQueued: 0,
      notAnalysable: 3,
    };
    expect(CaptionPreviewSchema.safeParse(preview).success).toBe(true);
    expect(CaptionPreviewSchema.safeParse({ ...preview, toCaption: -1 }).success).toBe(false);
    const skipped = { notFound: 0, notAnalysable: 1, alreadyQueued: 2, alreadyCaptioned: 3 };
    expect(EnqueueCaptionResultSchema.safeParse({ enqueued: 1, skipped }).success).toBe(true);
  });

  test('the seven caption channels are in the contract', () => {
    for (const channel of [
      'captions:get',
      'captions:save',
      'captions:saveDescribed',
      'captions:acceptProposal',
      'captions:discardProposal',
      'captions:preview',
      'captions:enqueue',
    ]) {
      expect(channel in ipcContract, channel).toBe(true);
    }
  });

  test('captions:save takes the base updatedAt and an empty text', () => {
    const request = ipcContract['captions:save'].request;
    expect(request.safeParse({ fileId: id, text: '', baseUpdatedAt: null }).success).toBe(true);
    expect(request.safeParse({ fileId: id, text: 'An oak.', baseUpdatedAt: now }).success).toBe(true);
    expect(request.safeParse({ fileId: id, text: 'An oak.' }).success).toBe(false);
  });

  test('captions:saveDescribed takes no text', () => {
    const request = ipcContract['captions:saveDescribed'].request;
    expect(request.safeParse({ fileId: id }).success).toBe(true);
    expect(request.safeParse({ fileId: id, text: 'An oak.' }).success).toBe(false);
  });

  test('captions:enqueue needs a model and force', () => {
    const request = ipcContract['captions:enqueue'].request;
    const target = { kind: 'files', fileIds: [id] };
    expect(request.safeParse({ target, model: 'qwen', force: false }).success).toBe(true);
    expect(request.safeParse({ target, model: 'qwen', force: true, promptId: id, providerId: id }).success).toBe(true);
    expect(request.safeParse({ target, force: false }).success).toBe(false);
    expect(request.safeParse({ target, model: 'qwen' }).success).toBe(false);
    expect(ipcContract['captions:preview'].request.safeParse({ target, force: false }).success).toBe(true);
  });
});
