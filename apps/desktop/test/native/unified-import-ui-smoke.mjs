import assert from 'node:assert/strict';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { app, BrowserWindow, ipcMain } from 'electron';
import { assetSummary, fileRecord, pageOf } from '../renderer/fixtures.ts';

// Native disk-backed File objects, actual React components and the production sandboxed preload.
// IPC import outcomes are synthetic; real ZIP/storage behavior stays covered by the core integration suite.
app.setPath('userData', process.env.ASSETFORGE_SMOKE_USER_DATA);
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
const requests = [];
const sourceUrl = 'https://gallery.example.com/albums/forest-guardian?view=all';
const profile = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Gallery originals',
  site: 'example.com',
  thumbnails: '//a/@href',
  pagination: '',
  file: '',
  kinds: ['image'],
  minBytes: 0,
  urlContains: '',
  maxPages: 20,
  maxFiles: 1000,
};
const asset = {
  ...assetSummary({ id: '11111111-1111-4111-8111-111111111111', name: 'Forest guardian' }),
  sources: [{ id: '33333333-3333-4333-8333-333333333333', url: sourceUrl, createdAt: '2026-11-29T12:00:00Z' }],
  coverIsChosen: false,
};
const files = [];
const operationId = '55555555-5555-4555-8555-555555555555';
const handlers = {
  'jobs:operations': () => ({
    items: [
      {
        id: operationId,
        name: 'Website import',
        type: 'file.download',
        assetName: 'Forest guardian',
        createdAt: '2026-11-29T12:00:00Z',
        total: 1000,
        succeeded: 820,
        failed: 2,
        cancelled: 0,
        running: 4,
        queued: 174,
        waiting: 0,
      },
    ],
    total: 1,
  }),
  'jobs:list': (request) => {
    assert.equal(request.operationId, operationId);
    const items = Array.from({ length: Math.min(request.limit, 1000 - request.offset) }, (_, i) => {
      const index = request.offset + i;
      return {
        id: `60000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
        type: 'file.download',
        status: index === 0 ? 'failed' : 'queued',
        attempt: 1,
        fileId: null,
        fileName: `operation-file-${index}.jpg`,
        errorCode: index === 0 ? 'download_forbidden' : null,
        errorMessage: index === 0 ? 'The download was forbidden' : null,
        createdAt: '2026-11-29T12:00:00Z',
        startedAt: null,
        finishedAt: null,
        runAfter: null,
        providerId: null,
        providerName: null,
        model: null,
        mode: null,
        url: `https://example.com/operation-file-${index}.jpg`,
        host: 'example.com',
        result: null,
        trainingSetExport: null,
      };
    });
    return { items, total: 1000 };
  },
  'sites:list': () => ({
    profiles: [{ ...profile, id: '44444444-4444-4444-8444-444444444444', site: 'other.example' }, profile],
  }),
  'sites:listCrawls': () => ({ items: [], total: 0 }),
  'assets:get': () => asset,
  'assetTypes:list': () => [
    {
      id: asset.typeId,
      key: 'character',
      name: 'Character',
      sortOrder: 0,
      builtIn: true,
      defaultWorkflowTemplateId: null,
    },
  ],
  'files:list': (request) =>
    pageOf(
      files.filter((file) =>
        request.scope.kind === 'inbox' ? file.assetId === null : file.assetId === request.scope.assetId,
      ),
    ),
  'assignments:listByAsset': () => [],
  'projects:list': () => pageOf([]),
  'relations:list': () => [],
  'assets:list': () => pageOf([]),
  'tags:suggest': () => [],
  'files:importProgress': () => null,
  'dialog:pickFiles': () => [],
  'files:import': (request) =>
    request.sourcePaths.map((sourcePath) => {
      const file = fileRecord({
        originalName: path.basename(sourcePath),
        assetId: request.target?.assetId ?? null,
        role: request.target?.role ?? null,
        kind: 'other',
        previewable: false,
        thumbnail: false,
      });
      files.push(file);
      return { sourcePath, entryName: null, file, error: null, duplicateOf: [] };
    }),
};

app.whenReady().then(async () => {
  const directory = path.join(app.getPath('userData'), 'sources');
  let window;
  try {
    await mkdir(directory, { recursive: true });
    const diskFiles = [path.join(directory, 'reference.png'), path.join(directory, 'archive.zip')];
    await Promise.all(diskFiles.map((file) => writeFile(file, 'native path fixture')));
    for (const [channel, handler] of Object.entries(handlers))
      ipcMain.handle(channel, (_event, request) => {
        requests.push({ channel, request });
        return { ok: true, value: handler(request) };
      });
    window = new BrowserWindow({
      width: 1280,
      height: 800,
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        offscreen: true,
        backgroundThrottling: false,
        preload: process.env.ASSETFORGE_IMPORT_SMOKE_PRELOAD,
      },
    });
    let painted;
    let paintCount = 0;
    window.webContents.on('paint', (_event, _rect, image) => {
      painted = image;
      paintCount++;
    });
    const errors = [];
    window.webContents.on('console-message', (details) => {
      if (details.level === 'error' && !details.message?.includes('Security Warning')) errors.push(details.message);
    });
    await window.loadURL(process.env.ASSETFORGE_IMPORT_SMOKE_URL);
    const evaluate = (code) => window.webContents.executeJavaScript(code);
    const wait = async (code) => {
      const deadline = Date.now() + 20_000;
      while (!(await evaluate(`Boolean(${code})`))) {
        assert.ok(Date.now() < deadline, 'UI wait timed out: ' + code);
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
    };
    const click = (label) =>
      evaluate(
        `Array.from(document.querySelectorAll('button')).find(button => button.textContent === ${JSON.stringify(label)})?.click()`,
      );
    const screenshot = async (name) => {
      if (!process.env.ASSETFORGE_IMPORT_SMOKE_SCREENSHOTS) return;
      await evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
      const previous = paintCount;
      window.webContents.invalidate();
      const deadline = Date.now() + 3000;
      while (paintCount === previous && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 40));
      assert.ok(painted && !painted.isEmpty(), 'An actual offscreen paint is required for visual evidence');
      assert.ok(
        Math.abs(painted.getSize().width - window.getContentSize()[0]) <= 2,
        'Screenshot must show the current viewport',
      );
      await writeFile(path.join(process.env.ASSETFORGE_IMPORT_SMOKE_SCREENSHOTS, name), painted.toPNG());
    };
    const dialog = `document.querySelector('[role="dialog"][aria-label="Import options"]')`;
    await wait(`Array.from(document.querySelectorAll('button')).some(button => button.textContent === 'Import')`);
    for (const [width, height] of [
      [1280, 800],
      [1024, 640],
    ]) {
      window.setContentSize(width, height);
      await click('Import');
      await wait(dialog);
      const geometry = await evaluate(
        `(() => { const rect = ${dialog}.getBoundingClientRect(); return {left:rect.left, top:rect.top, right:rect.right, bottom:rect.bottom, width:innerWidth, height:innerHeight}; })()`,
      );
      assert.ok(
        geometry.left >= 0 &&
          geometry.top >= 0 &&
          geometry.right <= geometry.width &&
          geometry.bottom <= geometry.height,
        JSON.stringify(geometry),
      );
      await screenshot(`import-${width}.png`);
      await evaluate(
        `${dialog}.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true}))`,
      );
    }
    await click('Import');
    await wait(dialog);
    await evaluate(
      `(() => { const select = document.querySelector('select[aria-label="Role for imported files"]'); select.value='texture'; select.dispatchEvent(new Event('change', {bubbles:true})); })()`,
    );
    await evaluate(
      `${dialog}.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true}))`,
    );
    await screenshot('asset-source-download-button.png');
    await evaluate(`document.querySelector('button[aria-label="Import from site"]').click()`);
    const siteDialog = `Array.from(document.querySelectorAll('dialog[open]')).find(dialog => dialog.textContent.includes('Import from site'))`;
    await wait(`${siteDialog}?.querySelector('select')?.value === ${JSON.stringify(profile.id)}`);
    assert.equal(await evaluate(`${siteDialog}.querySelector('textarea').value`), sourceUrl);
    assert.ok(
      await evaluate(
        `${siteDialog}.textContent.includes('Forest guardian') && ${siteDialog}.textContent.includes('Texture')`,
      ),
    );
    assert.equal(requests.filter((request) => request.channel === 'sites:enqueueCrawl').length, 0);
    assert.equal(requests.filter((request) => request.channel === 'assets:openSource').length, 0);
    const siteGeometry = await evaluate(
      `(() => { const rect = ${siteDialog}.getBoundingClientRect(); return {left:rect.left, top:rect.top, right:rect.right, bottom:rect.bottom, width:innerWidth, height:innerHeight}; })()`,
    );
    assert.ok(
      siteGeometry.left >= 0 &&
        siteGeometry.top >= 0 &&
        siteGeometry.right <= siteGeometry.width &&
        siteGeometry.bottom <= siteGeometry.height,
      JSON.stringify(siteGeometry),
    );
    await screenshot('asset-source-site-dialog.png');
    await click('Close');
    await wait(`document.querySelectorAll('dialog[open]').length === 0`);
    window.webContents.debugger.attach('1.3');
    const { root } = await window.webContents.debugger.sendCommand('DOM.getDocument');
    const { nodeId } = await window.webContents.debugger.sendCommand('DOM.querySelector', {
      nodeId: root.nodeId,
      selector: '#native-files',
    });
    await window.webContents.debugger.sendCommand('DOM.setFileInputFiles', { nodeId, files: diskFiles });
    const drop = () =>
      evaluate(
        `(() => { const transfer = new DataTransfer(); for(const file of document.querySelector('#native-files').files) transfer.items.add(file); const zone = document.querySelector('[aria-label="Import files to Forest guardian"]'); zone.dispatchEvent(new DragEvent('dragenter', {bubbles:true, cancelable:true, dataTransfer:transfer})); zone.dispatchEvent(new DragEvent('drop', {bubbles:true, cancelable:true, dataTransfer:transfer})); })()`,
      );
    await drop();
    await wait(
      `Array.from(document.querySelectorAll('dialog[open]')).some(dialog => dialog.textContent.includes('archive.zip'))`,
    );
    assert.equal(requests.filter((request) => request.channel === 'files:import').length, 0);
    assert.ok(
      await evaluate(
        `Array.from(document.querySelectorAll('dialog[open]')).some(dialog => dialog.textContent.includes('Forest guardian') && dialog.textContent.includes('Texture') && dialog.textContent.includes('1 file'))`,
      ),
    );
    await screenshot('zip-choice.png');
    await click('Cancel');
    await wait(`document.querySelectorAll('dialog[open]').length === 0`);
    assert.equal(requests.filter((request) => request.channel === 'files:import').length, 0);
    await drop();
    await wait(`document.querySelectorAll('dialog[open]').length === 1`);
    await click('Unpack');
    await wait(`document.body.textContent.includes('2 imported')`);
    assert.deepEqual(
      requests.filter((request) => request.channel === 'files:import').map((entry) => entry.request),
      [{ sourcePaths: diskFiles, target: { assetId: asset.id, role: 'texture' }, unpackArchives: true }],
    );
    assert.equal(requests.filter((request) => request.channel === 'dialog:pickFiles').length, 0);
    const location = window.webContents.getURL();
    assert.equal(location, process.env.ASSETFORGE_IMPORT_SMOKE_URL);
    await evaluate(`Array.from(document.querySelectorAll('nav a')).find(link => link.textContent === 'Jobs').click()`);
    await wait(`document.body.textContent.includes('822 / 1000 finished')`);
    assert.equal(requests.filter((request) => request.channel === 'jobs:list').length, 0);
    await screenshot('job-operations-collapsed.png');
    await evaluate(
      `document.querySelector('button[aria-expanded="false"][aria-controls], section button[aria-expanded="false"]').click()`,
    );
    await wait(`document.body.textContent.includes('operation-file-0.jpg')`);
    assert.ok(
      requests.some((request) => request.channel === 'jobs:list' && request.request.operationId === operationId),
    );
    await screenshot('job-operations-expanded.png');
    assert.deepEqual(errors, []);
    console.log(
      'PASS: native source import, ZIP choices, collapsed operation summaries and lazy scoped member table with 1,000 jobs; no navigation or renderer errors.',
    );
  } catch (error) {
    console.error(error);
    if (window && !window.isDestroyed()) {
      console.error(await window.webContents.executeJavaScript('document.body.innerText'));
    }
    app.exitCode = 1;
  } finally {
    window?.destroy();
    assert.equal(
      path.dirname(directory),
      path.resolve(app.getPath('userData')),
      'Cleanup stays inside the isolated test profile',
    );
    await rm(directory, { recursive: true, force: true });
    app.exit(app.exitCode ?? 0);
  }
});
