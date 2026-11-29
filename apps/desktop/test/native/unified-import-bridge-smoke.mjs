import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { app, BrowserWindow } from 'electron';

app.setPath('userData', process.env.ASSETFORGE_SMOKE_USER_DATA);
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});

app.whenReady().then(async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'assetforge-native-drop-'));
  let window;
  try {
    assert.ok(process.env.ASSETFORGE_IMPORT_SMOKE_PRELOAD, 'Use the isolated production preload build');
    const files = [path.join(directory, 'image.png'), path.join(directory, 'archive.zip')];
    await Promise.all(files.map((file) => writeFile(file, 'native disk-file fixture')));
    window = new BrowserWindow({
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        preload: process.env.ASSETFORGE_IMPORT_SMOKE_PRELOAD,
      },
    });
    await window.loadURL('data:text/html,<input type="file" multiple>');
    const debuggerApi = window.webContents.debugger;
    debuggerApi.attach('1.3');
    const { root } = await debuggerApi.sendCommand('DOM.getDocument');
    const { nodeId } = await debuggerApi.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: 'input' });
    await debuggerApi.sendCommand('DOM.setFileInputFiles', { nodeId, files });
    const actual = await window.webContents.executeJavaScript(
      `window.assetForge.getDroppedPaths(Array.from(document.querySelector('input').files))`,
    );
    assert.deepEqual(actual, files, 'The sandboxed bridge must resolve real disk-backed File objects');
    const synthetic = await window.webContents.executeJavaScript(
      `(() => { try { window.assetForge.getDroppedPaths([new File(['x'], 'fake.png')]); return 'accepted'; } catch(error) { return error.message; } })()`,
    );
    assert.equal(synthetic, 'Only files from your computer can be imported');
    console.log(
      'PASS: production sandboxed preload resolves multiple native files and refuses synthetic File objects.',
    );
  } catch (error) {
    console.error(error);
    app.exitCode = 1;
  } finally {
    window?.destroy();
    assert.equal(path.dirname(directory), path.resolve(tmpdir()));
    await rm(directory, { recursive: true, force: true });
    app.exit(app.exitCode ?? 0);
  }
});
