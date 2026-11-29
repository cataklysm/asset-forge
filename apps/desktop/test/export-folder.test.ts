import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LOCATION_IN_WORKSPACE_MESSAGE } from '@assetforge/contracts';
import { ExportTargetError } from '@assetforge/core';
import { createExportFolders } from '../src/main/export-folder.js';

let base: string;
let out: string;
let workspaceRoots: string[];
const sha = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const signal = () => new AbortController().signal;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), 'af-export-folder-'));
  out = join(base, 'out');
  await mkdir(out);
  await mkdir(join(base, 'userData'));
  workspaceRoots = [];
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const folders = () => createExportFolders({ roots: () => ({ workspaceRoots, userDataPath: join(base, 'userData') }) });
const target = () => ({ directory: out, folderName: 'set' });
const partial = () => join(out, 'set.partial');

describe('export folder', () => {
  it('never replaces a partial or a final folder', async () => {
    const adapter = folders();
    expect(await adapter.createPartial(out, 'set')).toBe(true);
    await writeFile(join(partial(), 'keep.txt'), 'x');
    expect(await adapter.createPartial(out, 'set')).toBe(false);
    expect(await readFile(join(partial(), 'keep.txt'), 'utf8')).toBe('x');

    await mkdir(join(out, 'set'));
    await writeFile(join(out, 'set', 'old.txt'), 'old');
    expect(await adapter.finish(target())).toBe(false);
    expect(await readdir(join(out, 'set'))).toEqual(['old.txt']);
    expect(await readdir(partial())).toEqual(['keep.txt']);
  });

  it('finishes by renaming the partial folder', async () => {
    const adapter = folders();
    await adapter.createPartial(out, 'set');
    await adapter.writeTextInto({ ...target(), name: 'a.txt' }, 'a');
    expect(await adapter.finish(target())).toBe(true);
    expect(await adapter.listFinal(target())).toEqual(['a.txt']);
    expect(await adapter.listPartial(target())).toEqual([]);
    expect(await adapter.listFinal({ directory: out, folderName: 'none' })).toBeNull();
  });

  it('rejects entry names that lead out of the partial folder', async () => {
    const adapter = folders();
    await adapter.createPartial(out, 'set');
    const source = join(base, 'src.bin');
    await writeFile(source, 'data');
    for (const name of ['../x', 'a/b', 'a\\b', '..', '']) {
      await expect(
        adapter.copyInto({ ...target(), name }, { absolutePath: source, expectedSha256: null }, signal()),
      ).rejects.toThrow();
      await expect(adapter.writeTextInto({ ...target(), name }, 'x')).rejects.toThrow();
    }
    await writeFile(join(out, 'outside.txt'), 'safe');
    await adapter.removeFromPartial(target(), ['../outside.txt', 'sub/../../outside.txt']);
    expect(await readFile(join(out, 'outside.txt'), 'utf8')).toBe('safe');
    expect(await readdir(partial())).toEqual([]);
  });

  it('copies with a checksum, replaces inside the partial and reports problems', async () => {
    const adapter = folders();
    await adapter.createPartial(out, 'set');
    const source = join(base, 'src.bin');
    const bytes = Buffer.from([1, 2, 3, 4, 250]);
    await writeFile(source, bytes);
    const name = { ...target(), name: 'a.png' };

    const wrong = { absolutePath: source, expectedSha256: 'f'.repeat(64) };
    expect(await adapter.copyInto(name, wrong, signal())).toBe('mismatch');
    expect(await readdir(partial())).toEqual([]);

    const right = { absolutePath: source, expectedSha256: sha(bytes) };
    expect(await adapter.copyInto(name, right, signal())).toBe('written');
    expect(await readFile(join(partial(), 'a.png'))).toEqual(bytes);
    await writeFile(source, 'other');
    expect(await adapter.copyInto(name, { absolutePath: source, expectedSha256: null }, signal())).toBe('written');
    expect(await readFile(join(partial(), 'a.png'), 'utf8')).toBe('other');

    const missing = { absolutePath: join(base, 'gone.bin'), expectedSha256: null };
    expect(await adapter.copyInto({ ...target(), name: 'b.png' }, missing, signal())).toBe('source_missing');
  });

  it('stops a copy on abort and removes the temporary file', async () => {
    const adapter = folders();
    await adapter.createPartial(out, 'set');
    const source = join(base, 'big.bin');
    await writeFile(source, Buffer.alloc(1024 * 1024));
    const controller = new AbortController();
    controller.abort();
    await expect(
      adapter.copyInto(
        { ...target(), name: 'c.png' },
        { absolutePath: source, expectedSha256: null },
        controller.signal,
      ),
    ).rejects.toThrow();
    expect(await readdir(partial())).toEqual([]);
  });

  it('writes text as UTF-8 without a byte order mark or carriage return', async () => {
    const adapter = folders();
    await adapter.createPartial(out, 'set');
    const text = 'a\nb\tü';
    await adapter.writeTextInto({ ...target(), name: 'a.txt' }, text);
    expect(await readFile(join(partial(), 'a.txt'))).toEqual(Buffer.from(text, 'utf8'));
    await adapter.writeTextInto({ ...target(), name: 'empty.txt' }, '');
    expect((await readFile(join(partial(), 'empty.txt'))).length).toBe(0);
  });

  it('accepts dotted names and refuses only names that lead out', async () => {
    const adapter = folders();
    const dotted = { directory: out, folderName: 'v2..final' };
    expect(await adapter.exists(out, 'v2..final')).toBe(false);
    expect(await adapter.createPartial(out, 'v2..final')).toBe(true);
    await adapter.writeTextInto({ ...dotted, name: 'a..png.txt' }, 'x');
    expect(await adapter.finish(dotted)).toBe(true);
    expect(await adapter.listFinal(dotted)).toEqual(['a..png.txt']);
    expect(await adapter.exists(out, 'v2..final')).toBe(true);
    await expect(adapter.exists(out, '..')).rejects.toMatchObject({ code: 'invalid_operation' });
    await expect(adapter.exists(out, '../x')).rejects.toMatchObject({ code: 'invalid_operation' });
  });

  it('tells a failing target from a failing source', async () => {
    const adapter = folders();
    await adapter.createPartial(out, 'set');
    const source = join(base, 'src.bin');
    await writeFile(source, 'data');
    await rm(partial(), { recursive: true });
    await expect(
      adapter.copyInto({ ...target(), name: 'a.png' }, { absolutePath: source, expectedSha256: null }, signal()),
    ).rejects.toBeInstanceOf(ExportTargetError);
    await expect(adapter.writeTextInto({ ...target(), name: 'a.txt' }, 'x')).rejects.toBeInstanceOf(ExportTargetError);
    await expect(adapter.finish(target())).rejects.toBeInstanceOf(ExportTargetError);

    await adapter.createPartial(out, 'set');
    const failure = await adapter
      .copyInto({ ...target(), name: 'b.png' }, { absolutePath: base, expectedSha256: null }, signal())
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(ExportTargetError);
    expect(await readdir(partial())).toEqual([]);
  });

  it('lists temporary names so the handler can remove its own', async () => {
    const adapter = folders();
    await adapter.createPartial(out, 'set');
    await writeFile(join(partial(), 'a.png.tmp'), 'x');
    await adapter.writeTextInto({ ...target(), name: 'a.txt' }, 'a');
    expect((await adapter.listPartial(target())).sort()).toEqual(['a.png.tmp', 'a.txt']);
    await adapter.removeFromPartial(target(), ['a.png.tmp', 'missing.txt']);
    expect(await adapter.listPartial(target())).toEqual(['a.txt']);
  });

  it('asks the directory rule with the roots of the moment', async () => {
    const adapter = folders();
    await expect(adapter.checkDirectory(out)).resolves.toBeUndefined();
    workspaceRoots.push(base);
    await expect(adapter.checkDirectory(out)).rejects.toMatchObject({ message: LOCATION_IN_WORKSPACE_MESSAGE });
  });

  it('reports existence and free space', async () => {
    const adapter = folders();
    await writeFile(join(out, 'there'), 'x');
    expect(await adapter.exists(out, 'there')).toBe(true);
    expect(await adapter.exists(out, 'not-there')).toBe(false);
    expect(await adapter.freeBytes(out)).toBeGreaterThan(0);
    expect(await adapter.freeBytes(join(base, 'missing'))).toBeNull();
  });
});
