import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImportDirectoryMemory } from '../src/main/import-directory.js';

const showOpenDialog = vi.fn();
vi.mock('electron', () => ({ dialog: { showOpenDialog: (...args: unknown[]) => showOpenDialog(...args) } }));

const { ElectronDialogs } = await import('../src/main/electron-dialogs.js');

/** A memory that records what it was asked to remember. */
function memory(current: string | undefined): ImportDirectoryMemory & { remembered: string[] } {
  const remembered: string[] = [];
  return {
    remembered,
    current: async () => current,
    remember: () => {},
    rememberDirectory: (directory) => void remembered.push(directory),
  };
}

beforeEach(() => showOpenDialog.mockReset());

describe('pickExportDirectory', () => {
  it('opens in the remembered export folder and remembers the chosen one', async () => {
    const exports = memory('D:\\last');
    const imports = memory('C:\\imports');
    showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['D:\\next'] });
    const dialogs = new ElectronDialogs(() => null, imports, exports);
    expect(await dialogs.pickExportDirectory()).toBe('D:\\next');
    expect(showOpenDialog).toHaveBeenCalledWith({
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: 'D:\\last',
    });
    expect(exports.remembered).toEqual(['D:\\next']);
    expect(imports.remembered).toEqual([]);
  });

  it('sets no start folder when nothing is remembered', async () => {
    showOpenDialog.mockResolvedValue({ canceled: false, filePaths: ['D:\\next'] });
    await new ElectronDialogs(() => null, memory(undefined), memory(undefined)).pickExportDirectory();
    expect(showOpenDialog).toHaveBeenCalledWith({ properties: ['openDirectory', 'createDirectory'] });
  });

  it('remembers nothing on a cancel', async () => {
    const exports = memory('D:\\last');
    showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] });
    expect(await new ElectronDialogs(() => null, memory(undefined), exports).pickExportDirectory()).toBeNull();
    expect(exports.remembered).toEqual([]);
  });
});
