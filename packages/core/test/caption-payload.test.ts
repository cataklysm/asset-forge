import { describe, expect, it } from 'vitest';
import type { CaptionFilePayload } from '@assetforge/contracts';
import { JobError, parseCaptionPayload, rewriteCaptionForProvider } from '../src/index.js';

const STORED: CaptionFilePayload = {
  v: 1,
  providerId: '11111111-1111-4111-8111-111111111111',
  providerName: 'Local',
  model: 'mock-vision',
  prompt: { name: 'Caption', text: 'Describe this image.' },
  force: true,
};

describe('caption payload', () => {
  it('parseCaptionPayload answers a valid payload and refuses a broken one as internal_error', () => {
    expect(parseCaptionPayload(STORED)).toEqual(STORED);
    for (const broken of [null, { ...STORED, v: 2 }, { ...STORED, prompt: null }, { version: 4 }]) {
      let error: unknown = null;
      try {
        parseCaptionPayload(broken);
      } catch (thrown) {
        error = thrown;
      }
      expect(error).toBeInstanceOf(JobError);
      expect((error as JobError).code).toBe('internal_error');
    }
  });

  it('rewriteCaptionForProvider replaces the entry and the model and keeps prompt and force', () => {
    const to = { id: '22222222-2222-4222-8222-222222222222', name: 'Beta', model: 'm2' };
    expect(rewriteCaptionForProvider(STORED, to)).toEqual({
      ...STORED,
      providerId: to.id,
      providerName: 'Beta',
      model: 'm2',
    });
    expect(() => rewriteCaptionForProvider({ v: 9 }, to)).toThrow(JobError);
  });
});
