import { describe, expect, it } from 'vitest';
import { createExportProgressTracker } from '../src/index.js';

const JOB = '11111111-1111-4111-8111-111111111111';
const SET = '22222222-2222-4222-8222-222222222222';

describe('export progress tracker', () => {
  it('is empty before begin', () => {
    expect(createExportProgressTracker().current()).toBeNull();
  });

  it('counts steps', () => {
    const tracker = createExportProgressTracker();
    tracker.begin({ jobId: JOB, setId: SET, total: 3 });
    tracker.step(JOB);
    tracker.step(JOB);
    expect(tracker.current()).toEqual({ jobId: JOB, setId: SET, done: 2, total: 3, cancelling: false });
  });

  it('marks cancelling', () => {
    const tracker = createExportProgressTracker();
    tracker.begin({ jobId: JOB, setId: SET, total: 3 });
    tracker.markCancelling(JOB);
    expect(tracker.current()?.cancelling).toBe(true);
  });

  it('ignores another job id and ends with its own', () => {
    const tracker = createExportProgressTracker();
    tracker.begin({ jobId: JOB, setId: SET, total: 3 });
    tracker.step('other');
    tracker.markCancelling('other');
    tracker.end('other');
    expect(tracker.current()).toEqual({ jobId: JOB, setId: SET, done: 0, total: 3, cancelling: false });
    tracker.end(JOB);
    expect(tracker.current()).toBeNull();
  });

  it('answers a copy', () => {
    const tracker = createExportProgressTracker();
    tracker.begin({ jobId: JOB, setId: SET, total: 1 });
    const seen = tracker.current()!;
    tracker.step(JOB);
    expect(seen.done).toBe(0);
  });
});
