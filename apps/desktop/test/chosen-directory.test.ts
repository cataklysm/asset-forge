import { mkdir, mkdtemp, readdir, rm, symlink } from 'node:fs/promises';
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  LOCATION_IN_APP_DATA_MESSAGE,
  LOCATION_IN_WORKSPACE_MESSAGE,
  LOCATION_NOT_WRITABLE_MESSAGE,
} from '@assetforge/contracts';
import { validateDirectoryRule } from '../src/main/chosen-directory.js';

let base: string;
let workspace: string;
let userData: string;
let free: string;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'af-chosen-dir-'));
  workspace = join(base, 'workspace');
  userData = join(base, 'userData');
  free = join(base, 'free');
  for (const folder of [join(workspace, 'sub'), join(userData, 'sub'), free]) await mkdir(folder, { recursive: true });
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const check = (candidate: string) =>
  validateDirectoryRule(candidate, { workspaceRoots: [workspace], userDataPath: userData });

describe('directory rule', () => {
  it('refuses a missing folder', async () => {
    await expect(check(join(base, 'missing'))).rejects.toMatchObject({ message: LOCATION_NOT_WRITABLE_MESSAGE });
  });

  it('refuses a folder inside a workspace root', async () => {
    await expect(check(join(workspace, 'sub'))).rejects.toMatchObject({ message: LOCATION_IN_WORKSPACE_MESSAGE });
  });

  it('refuses a link into a workspace root', async () => {
    const link = join(base, 'link');
    await symlink(join(workspace, 'sub'), link, process.platform === 'win32' ? 'junction' : 'dir');
    await expect(check(link)).rejects.toMatchObject({ message: LOCATION_IN_WORKSPACE_MESSAGE });
  });

  it('refuses a folder inside the app data', async () => {
    await expect(check(join(userData, 'sub'))).rejects.toMatchObject({ message: LOCATION_IN_APP_DATA_MESSAGE });
  });

  it('answers the real path of a writable folder and leaves no probe behind', async () => {
    await expect(check(free)).resolves.toBe(realpathSync(free));
    expect(await readdir(free)).toEqual([]);
  });
});
