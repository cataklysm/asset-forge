import { describe, expect, it, vi } from 'vitest';
import { createTrainingImageSource } from '../src/main/training-image-source.js';

const request = { sha256: 'a'.repeat(64), absolutePath: '/files/a.png' };

describe('training image source', () => {
  it('asks the preview service for the full rendition and answers its path', async () => {
    const get = vi.fn().mockResolvedValue('/cache/full/a.png');
    const path = await createTrainingImageSource({ get }).fullRendition(request, new AbortController().signal);
    expect(path).toBe('/cache/full/a.png');
    expect(get).toHaveBeenCalledWith({ sha256: request.sha256, sourcePath: request.absolutePath, size: 'full' });
  });

  it('answers null when the service has none or throws', async () => {
    const signal = new AbortController().signal;
    expect(await createTrainingImageSource({ get: async () => null }).fullRendition(request, signal)).toBeNull();
    const throwing = createTrainingImageSource({ get: () => Promise.reject(new Error('boom')) });
    expect(await throwing.fullRendition(request, signal)).toBeNull();
  });

  it('rejects with the reason of an aborted signal', async () => {
    const controller = new AbortController();
    controller.abort(new Error('stop'));
    const get = vi.fn();
    await expect(createTrainingImageSource({ get }).fullRendition(request, controller.signal)).rejects.toThrow('stop');
    expect(get).not.toHaveBeenCalled();
  });
});
