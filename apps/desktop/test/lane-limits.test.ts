import { TRAINING_SET_EXPORT_LANE } from '@assetforge/contracts';
import { describe, expect, it } from 'vitest';
import { exportLaneLimit } from '../src/main/lane-limits.js';

describe('exportLaneLimit', () => {
  it('lets one export run at a time', () => {
    expect(exportLaneLimit()('io', TRAINING_SET_EXPORT_LANE)).toBe(1);
  });

  it('leaves download lanes and other classes alone', () => {
    const limit = exportLaneLimit();
    expect(limit('io', 'example.com')).toBeUndefined();
    expect(limit('io', 'export')).toBeUndefined();
    expect(limit('io', null)).toBeUndefined();
    expect(limit('local_gpu', TRAINING_SET_EXPORT_LANE)).toBeUndefined();
    expect(limit('remote_api', TRAINING_SET_EXPORT_LANE)).toBeUndefined();
  });
});
