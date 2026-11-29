import { describe, expect, it } from 'vitest';
import {
  FileScopeSchema,
  JobViewSchema,
  StartTrainingSetExportSchema,
  TrainingSetExportPayloadSchema,
  ipcContract,
} from '../src/index';

describe('training set contracts', () => {
  it('accepts the trainingSet file scope', () => {
    expect(FileScopeSchema.parse({ kind: 'trainingSet', setId: crypto.randomUUID() }).kind).toBe('trainingSet');
  });
  it('refuses an unknown missingCaption value', () => {
    expect(() =>
      StartTrainingSetExportSchema.parse({ setId: crypto.randomUUID(), directory: 'D:/x', missingCaption: 'drop' }),
    ).toThrow();
  });
  it('parses payload v1 with withoutCaption', () => {
    const payload = {
      v: 1,
      setId: crypto.randomUUID(),
      setName: 'S',
      directory: 'D:/x',
      folderName: 'S 2026-11-29 0905',
      missingCaption: 'skip',
      withoutCaption: 2,
      members: [{ fileId: crypto.randomUUID(), number: 1 }],
    };
    expect(TrainingSetExportPayloadSchema.parse(payload)).toEqual(payload);
  });
  // [Ruling] no path in the job view
  it('has no directory anywhere in the job view schema', () => {
    const shape = JobViewSchema.shape.trainingSetExport.unwrap().shape;
    expect(Object.keys(shape)).toEqual(['setName', 'folderName', 'exported', 'skippedUnavailable', 'skippedNoCaption']);
    expect(Object.keys(JobViewSchema.shape)).not.toContain('directory');
  });
  it('registers every training set channel', () => {
    for (const name of [
      'trainingSets:list',
      'trainingSets:export',
      'trainingSets:exportProgress',
      'jobs:showExportFolder',
      'dialog:pickExportDirectory',
    ]) {
      expect(ipcContract).toHaveProperty(name);
    }
  });
});
