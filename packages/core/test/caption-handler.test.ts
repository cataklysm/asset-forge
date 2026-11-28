import { describe, expect, it } from 'vitest';
import { CAPTION_FILE_JOB, type CaptionFilePayload } from '@assetforge/contracts';
import { createCaptionFileHandler, JobError, type Job } from '../src/index.js';
import { rejectsWith, setup, T0, UNKNOWN_ID } from './analysis-setup.js';
import { FakeModelImageSource, FakeVisionProvider } from './fakes.js';
import { connectCaptions } from './memory-captions.js';

/** A provider entry id, as a lane. */
const LANE = '11111111-1111-4111-8111-111111111111';
const PROMPT = { name: 'Caption', text: 'Describe this image in one sentence.' };

/** A caption payload, forced or not. */
function payloadOf(force = false): CaptionFilePayload {
  return { v: 1, providerId: LANE, providerName: 'Local', model: 'mock-vision', prompt: { ...PROMPT }, force };
}

/** A workspace with connected caption fakes, one live PNG and the caption handler. */
async function captionSetup() {
  const c = await setup();
  connectCaptions(c.db);
  const vision = new FakeVisionProvider();
  const images = new FakeModelImageSource();
  const effects = { changed: [] as string[], throwing: false };
  let configured: FakeVisionProvider | null = vision;
  const lanes: string[] = [];
  const handler = createCaptionFileHandler({
    session: c.session,
    vision: (lane) => {
      lanes.push(lane);
      return configured;
    },
    images,
    effects: {
      fileChanged: (id) => {
        effects.changed.push(id);
        if (effects.throwing) throw new Error('listener failed');
      },
      fileAdded: () => undefined,
    },
  });
  const fileId = c.seedFile().id;
  /** Queues and claims a caption job of the file, as the scheduler would. */
  const claim = async (payload: unknown = payloadOf(), file: string | null = fileId): Promise<Job> => {
    await c.db.jobs.enqueue({
      jobs: [
        {
          id: c.session.newId(),
          type: CAPTION_FILE_JOB,
          resourceClass: 'local_gpu',
          fileId: file,
          lane: LANE,
          payload,
          dedupeKey: file === null ? null : `${CAPTION_FILE_JOB}:${file}`,
        },
      ],
      now: T0,
    });
    return (await c.db.jobs.claimNext({ resourceClass: 'local_gpu', types: [CAPTION_FILE_JOB], now: T0 }))!;
  };
  const run = (job: Job) => handler.run(job, new AbortController().signal);
  const configure = (provider: FakeVisionProvider | null) => {
    configured = provider;
  };
  return { ...c, vision, images, effects, handler, fileId, claim, run, configure, lanes };
}

/** A manual caption of the file, as the owner saved it. */
function manualCaption(fileId: string, text = 'Hand written') {
  return {
    fileId,
    text,
    origin: 'manual' as const,
    providerName: null,
    model: null,
    promptName: null,
    updatedAt: T0,
  };
}

describe('createCaptionFileHandler', () => {
  it('the handler sends the 1024 px JPEG with the prompt text and nothing appended', async () => {
    const c = await captionSetup();
    expect(c.handler.resourceClass).toBe('local_gpu');
    expect(c.handler.onInterrupted).toBe('requeue');
    c.images.script = [new Uint8Array([1, 2, 3])];
    await c.run(await c.claim());
    expect(c.lanes).toEqual([LANE]);
    expect(c.vision.describeCalls).toEqual([
      { image: new Uint8Array([1, 2, 3]), prompt: PROMPT.text, model: 'mock-vision' },
    ]);
    expect(c.images.calls).toHaveLength(1);
    expect(c.db.captions.captions.get(c.fileId)).toMatchObject({
      text: 'A red sports car seen from the front.',
      origin: 'ai',
      providerName: 'Local',
      model: 'mock-vision',
      promptName: PROMPT.name,
    });
  });

  it('the answer is cleaned and cut at CAPTION_TEXT_MAX', async () => {
    const c = await captionSetup();
    c.vision.description = `\u0001${'a'.repeat(9000)}`;
    await c.run(await c.claim());
    expect(c.db.captions.captions.get(c.fileId)!.text).toBe('a'.repeat(8000));

    const other = c.seedFile().id;
    c.vision.description = '\u0000  ';
    await rejectsWith(c.run(await c.claim(payloadOf(), other)), 'invalid_response');
    expect(c.db.captions.captions.has(other)).toBe(false);
  });

  it('without force a present caption succeeds with already_captioned and sends nothing', async () => {
    const c = await captionSetup();
    c.db.captions.captions.set(c.fileId, manualCaption(c.fileId));
    const job = await c.claim();
    await c.run(job);
    expect(c.vision.describeCalls).toEqual([]);
    expect(c.images.calls).toEqual([]);
    expect(c.db.jobs.results.get(job.id)).toBe('already_captioned');
    expect(c.effects.changed).toEqual([]);
  });

  it('a manual caption that appears while the job waits is kept', async () => {
    for (const force of [false, true]) {
      const c = await captionSetup();
      c.vision.describe = async () => {
        c.db.captions.captions.set(c.fileId, manualCaption(c.fileId));
        return 'From the model';
      };
      const job = await c.claim(payloadOf(force));
      await c.run(job);
      expect(c.db.captions.captions.get(c.fileId)).toEqual(manualCaption(c.fileId));
      if (force) {
        expect(c.db.captions.proposals.get(c.fileId)).toMatchObject({ text: 'From the model' });
        expect(c.db.jobs.results.has(job.id)).toBe(false);
      } else {
        expect(c.db.captions.proposals.has(c.fileId)).toBe(false);
        expect(c.db.jobs.results.get(job.id)).toBe('already_captioned');
      }
    }
  });

  it('with force an ai caption is replaced and a manual caption gets a proposal', async () => {
    const c = await captionSetup();
    c.db.captions.captions.set(c.fileId, { ...manualCaption(c.fileId, 'Old model text'), origin: 'ai' });
    await c.run(await c.claim(payloadOf(true)));
    expect(c.db.captions.captions.get(c.fileId)).toMatchObject({
      text: 'A red sports car seen from the front.',
      origin: 'ai',
    });

    const manual = c.seedFile().id;
    c.db.captions.captions.set(manual, manualCaption(manual));
    await c.run(await c.claim(payloadOf(true), manual));
    expect(c.db.captions.captions.get(manual)).toEqual(manualCaption(manual));
    expect(c.db.captions.proposals.get(manual)).toMatchObject({ text: 'A red sports car seen from the front.' });
  });

  it('a trashed or purged file fails as file_unavailable', async () => {
    const c = await captionSetup();
    const job = await c.claim();
    c.db.files.records.get(c.fileId)!.deletedAt = T0;
    await rejectsWith(c.run(job), 'file_unavailable');
    expect(c.vision.describeCalls).toEqual([]);

    const later = await captionSetup();
    later.vision.describe = async () => {
      later.db.files.records.get(later.fileId)!.deletedAt = T0;
      return 'Too late';
    };
    await rejectsWith(later.run(await later.claim()), 'file_unavailable');
    expect(later.db.captions.captions.has(later.fileId)).toBe(false);

    const purged = await captionSetup();
    purged.vision.describe = async () => {
      purged.db.files.records.delete(purged.fileId);
      return 'Gone';
    };
    await rejectsWith(purged.run(await purged.claim()), 'file_unavailable');
    expect(purged.db.captions.captions.size).toBe(0);
  });

  it('a broken payload, a job without a file or a lane without a provider fails', async () => {
    const c = await captionSetup();
    await rejectsWith(c.run(await c.claim({ v: 2 })), 'internal_error');
    const other = c.seedFile().id;
    const job = await c.claim(payloadOf(), other);
    await rejectsWith(c.run({ ...job, fileId: null }), 'internal_error');
    c.configure(null);
    await rejectsWith(c.run(job), 'provider_not_configured');
    await rejectsWith(c.run({ ...job, lane: null }), 'provider_not_configured');
    await rejectsWith(c.run({ ...job, fileId: UNKNOWN_ID }), 'provider_not_configured');
    expect(c.vision.describeCalls).toEqual([]);
  });

  it('a cancelled run writes nothing', async () => {
    const c = await captionSetup();
    const controller = new AbortController();
    c.vision.describe = async () => {
      controller.abort(new Error('cancelled'));
      return 'Never stored';
    };
    const error = await c.handler.run(await c.claim(), controller.signal).then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).not.toBeNull();
    expect(c.db.captions.captions.has(c.fileId)).toBe(false);
  });

  it('the stored payload and the job error hold no answer text', async () => {
    const c = await captionSetup();
    c.vision.description = 'SECRET-CAPTION';
    const job = await c.claim();
    await c.run(job);
    const failing = c.seedFile().id;
    c.vision.describe = async () => {
      throw new JobError('provider_unreachable');
    };
    const failed = await c.claim(payloadOf(), failing);
    const error = await c.run(failed).then(
      () => null,
      (e: unknown) => e,
    );
    expect(JSON.stringify(c.db.jobs.rows)).not.toContain('SECRET-CAPTION');
    expect(JSON.stringify(c.db.jobs.rows.find((row) => row.id === job.id)!.payload)).not.toContain('SECRET');
    expect(String((error as Error).message)).not.toContain('SECRET-CAPTION');
  });

  it('the handler reports the file through JobEffects.fileChanged', async () => {
    const c = await captionSetup();
    await c.run(await c.claim());
    expect(c.effects.changed).toEqual([c.fileId]);

    const other = c.seedFile().id;
    c.effects.throwing = true;
    await c.run(await c.claim(payloadOf(), other));
    expect(c.effects.changed).toEqual([c.fileId, other]);
    expect(c.db.captions.captions.has(other)).toBe(true);
  });
});
