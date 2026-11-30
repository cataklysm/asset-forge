import { afterEach, beforeEach, expect, it } from 'vitest';
import { ACTIVE_JOB_STATUSES, FILE_DOWNLOAD_JOB } from '@assetforge/contracts';
import { IMAGE_FINGERPRINT_JOB } from '@assetforge/core';
import { closeFixture, openFixture, TS, uuid, type Fixture } from './asset-trash-fixtures.js';

let fixture: Fixture;
beforeEach(async () => {
  fixture = await openFixture();
});
afterEach(async () => closeFixture(fixture));

/** @param number id suffix @param type job type @param status status @param payload raw JSON, including corrupt fixtures */
function insert(number: number, type: string, status: string, payload: string): void {
  fixture.handle
    .prepare("insert into job(id,type,resource_class,status,payload,created_at,updated_at) values(?,?,'io',?,?,?,?)")
    .run(uuid(number), type, status, payload, TS, TS);
}

it('returns only active ids of the selected type without decoding corrupt or unrelated payloads', async () => {
  for (let index = 0; index < ACTIVE_JOB_STATUSES.length; index++)
    insert(100 + index, IMAGE_FINGERPRINT_JOB, ACTIVE_JOB_STATUSES[index]!, 'not JSON');
  insert(200, IMAGE_FINGERPRINT_JOB, 'succeeded', '{}');
  insert(201, FILE_DOWNLOAD_JOB, 'queued', 'not JSON');
  expect(await fixture.db.jobs.activeIdsOfType(IMAGE_FINGERPRINT_JOB)).toEqual(
    ACTIVE_JOB_STATUSES.map((_, index) => uuid(100 + index)),
  );
  const plan = fixture.handle
    .prepare('explain query plan select id from job where type=? and status in (?,?)')
    .all(IMAGE_FINGERPRINT_JOB, 'queued', 'running') as { detail: string }[];
  expect(plan.map((row) => row.detail).join(' ')).toContain('job_type_status_created_at_id_idx');
});

it('validates narrowed download candidates across pages and ignores malformed, old and finished jobs', async () => {
  const profileId = uuid(800);
  const payload = {
    v: 2,
    url: 'https://example.com/file.png',
    target: null,
    skipDuplicates: true,
    siteProfileId: profileId,
    filter: { kinds: ['image'], minBytes: 0, urlContains: '' },
  };
  insert(100, FILE_DOWNLOAD_JOB, 'queued', 'not JSON');
  insert(101, FILE_DOWNLOAD_JOB, 'queued', JSON.stringify({ ...payload, v: 1 }));
  insert(102, FILE_DOWNLOAD_JOB, 'succeeded', JSON.stringify(payload));
  for (let index = 0; index < 101; index++)
    insert(1000 + index, FILE_DOWNLOAD_JOB, 'queued', JSON.stringify({ v: 2, siteProfileId: profileId }));
  expect(await fixture.db.jobs.hasActiveDownloadForProfile(profileId)).toBe(false);
  insert(2000, FILE_DOWNLOAD_JOB, 'waiting_remote', JSON.stringify(payload));
  expect(await fixture.db.jobs.hasActiveDownloadForProfile(profileId)).toBe(true);
  expect(await fixture.db.jobs.hasActiveDownloadForProfile(uuid(999))).toBe(false);
});
