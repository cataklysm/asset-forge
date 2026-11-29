import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { app, BrowserWindow, ipcMain, protocol } from 'electron';
import { fileRecord } from '../renderer/fixtures.ts';

app.setPath('userData', process.env.ASSETFORGE_SMOKE_USER_DATA);
app.disableHardwareAcceleration();
protocol.registerSchemesAsPrivileged([
  { scheme: 'assetforge-media', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);
app.on('window-all-closed', () => {});
const id = (value) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
const reference = {
  id: id(1),
  sha256: 'a'.repeat(64),
  originalName: 'Forest study — original.png',
  sizeBytes: 8464000,
  mimeType: 'image/png',
  assetId: id(20),
  assetName: 'Forest environments',
  width: 4000,
  height: 3000,
  kind: 'image',
  thumbnail: true,
};
const variant = {
  ...reference,
  id: id(2),
  sha256: 'b'.repeat(64),
  originalName: 'Forest study — web.jpg',
  sizeBytes: 343000,
  mimeType: 'image/jpeg',
  assetId: id(21),
  assetName: 'Reference library',
  width: 1200,
  height: 900,
};
const copy = { ...reference, id: id(3), originalName: 'Forest study — copy.png', assetId: null, assetName: null };
const files = [reference, variant, copy];
const requests = [];
let paused = false;
let dismissed = false;
let revision = 1;
let comparisonGate = null;

/** The same bounded response before and after a background read. */
function comparisonOf(request) {
  return {
    total: 3,
    reference,
    items: files.slice(request.offset, request.offset + request.limit).map((file) => ({
      file,
      distance: file.id === variant.id ? 3 : 0,
      ignored: file.id === variant.id && dismissed,
      ignoredReferenceId: file.id === variant.id && dismissed ? reference.id : null,
    })),
  };
}

/** Records real IPC calls and supports deferred background answers. */
async function answerRequest(channel, handler, request) {
  requests.push({ channel, request });
  return { ok: true, value: await handler(request) };
}
const handlers = {
  'duplicates:status': () => ({ total: 1482, indexed: 1480, pending: 0, unavailable: 2, paused, revision }),
  'duplicates:list': () => ({
    total: 1,
    items: [{ id: reference.sha256, kind: 'visual', count: 3, reference, preview: [variant, copy] }],
  }),
  'duplicates:group': (request) => {
    if (comparisonGate && request.limit === 50) {
      comparisonGate.used = true;
      return comparisonGate.promise;
    }
    return comparisonOf(request);
  },
  'duplicates:setPaused': (request) => {
    paused = request.paused;
    return {};
  },
  'duplicates:dismiss': (request) => {
    dismissed = request.ignored;
    revision++;
    return {};
  },
  'duplicates:retry': () => ({}),
  'duplicates:reset': (request) => {
    paused = false;
    if (request.clearDismissed) dismissed = false;
    revision++;
    return {};
  },
  'files:list': (request) => ({
    total: 1,
    items: [fileRecord({ ...files.find((file) => file.id === request.ids[0]), previewable: true, openable: true })],
  }),
  'assets:list': () => ({ total: 0, items: [] }),
};
app
  .whenReady()
  .then(async () => {
    protocol.handle(
      'assetforge-media',
      () =>
        new Response(
          `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="#bcc9bc"/><stop offset="1" stop-color="#56766b"/></linearGradient></defs><rect width="800" height="600" fill="url(#sky)"/><path d="M0 470 200 230 380 440 580 160 800 400V600H0" fill="#37544e"/><path d="M0 540 140 360 320 520 520 330 800 530V600H0" fill="#233d37"/>${[55, 150, 275, 450, 640, 730].map((x, index) => `<path d="M${x} ${230 + index * 17}l-70 220h140z" fill="#162e29"/><path d="M${x} 390v210" stroke="#162923" stroke-width="12"/>`).join('')}<path d="M350 600q-40-120 70-180l40 180" fill="#8b967d"/></svg>`,
          { headers: { 'content-type': 'image/svg+xml' } },
        ),
    );
    for (const [channel, handler] of Object.entries(handlers))
      ipcMain.handle(channel, (_event, request) => answerRequest(channel, handler, request));
    const window = new BrowserWindow({
      width: 1440,
      height: 900,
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
    const evaluate = (code) => window.webContents.executeJavaScript(code);
    const wait = async (code) => {
      const deadline = Date.now() + 15000;
      while (!(await evaluate(`Boolean(${code})`))) {
        assert.ok(Date.now() < deadline, code);
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
    };
    const click = (label) =>
      evaluate(
        `Array.from(document.querySelectorAll('button')).find(button => button.getAttribute('aria-label')===${JSON.stringify(label)} || button.textContent.trim()===${JSON.stringify(label)})?.click()`,
      );
    const screenshot = async (name) => {
      await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
      const previous = paintCount;
      window.webContents.invalidate();
      const deadline = Date.now() + 3000;
      while (
        (paintCount === previous || Math.abs((painted?.getSize().width ?? 0) - window.getContentSize()[0]) > 2) &&
        Date.now() < deadline
      )
        await new Promise((resolve) => setTimeout(resolve, 40));
      assert.ok(painted && !painted.isEmpty());
      assert.ok(
        Math.abs(painted.getSize().width - window.getContentSize()[0]) <= 2,
        'Screenshot must show the current viewport',
      );
      if (process.env.ASSETFORGE_IMPORT_SMOKE_SCREENSHOTS)
        await writeFile(path.join(process.env.ASSETFORGE_IMPORT_SMOKE_SCREENSHOTS, name), painted.toPNG());
    };
    try {
      await window.loadURL(process.env.ASSETFORGE_IMPORT_SMOKE_URL);
      await wait(`document.querySelector('button[aria-label="Review Forest study — original.png"]')`);
      await click('Review Forest study — original.png');
      await wait(`document.querySelectorAll('article').length===3`);
      assert.equal(
        await evaluate(`document.querySelector('button[aria-label="Move selected to trash"]').disabled`),
        true,
      );
      await screenshot('duplicates-1440.png');
      assert.equal(
        await evaluate(
          `Array.from(document.querySelectorAll('button')).some(button=>button.textContent.trim()==='Refresh')`,
        ),
        false,
      );
      await evaluate(`(() => {
        const selected=Array.from(document.querySelectorAll('input')).find(input=>input.getAttribute('aria-label')===${JSON.stringify('Select ' + reference.originalName)});
        selected.click();window.savedDuplicateCheckbox=selected;
        window.savedDuplicateScroll=document.querySelector('section[aria-label="Duplicate comparison"] .overflow-y-auto');
        window.savedDuplicateScroll.scrollTop=60;window.savedDuplicateScrollTop=window.savedDuplicateScroll.scrollTop;
      })()`);
      await click('View Forest study — original.png');
      await wait(`document.querySelector('dialog[open] img')`);
      await screenshot('duplicate-viewer-1440.png');
      await evaluate(
        `document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true}))`,
      );
      await wait(`document.querySelector('dialog[open] header').textContent.includes('2 / 3')`);
      await wait(`document.querySelector('dialog[open] header').textContent.includes('web.jpg')`);
      await click('100%');
      await wait(
        `Array.from(document.querySelectorAll('dialog[open] button')).some(button=>button.textContent.trim()==='100%'&&button.getAttribute('aria-pressed')==='true')`,
      );
      await evaluate(
        `window.savedDuplicateDialog=document.querySelector('dialog[open]');window.savedDuplicateImage=window.savedDuplicateDialog.querySelector('img');true`,
      );
      const imageReads = requests.filter((request) => request.channel === 'files:list').length;
      let releaseComparison;
      comparisonGate = {
        used: false,
        promise: new Promise((resolve) => {
          releaseComparison = resolve;
        }),
      };
      revision++;
      const refreshDeadline = Date.now() + 10000;
      while (!comparisonGate.used && Date.now() < refreshDeadline)
        await new Promise((resolve) => setTimeout(resolve, 40));
      assert.ok(comparisonGate.used, 'An actual background detail read is required');
      assert.equal(
        await evaluate(
          `window.savedDuplicateDialog===document.querySelector('dialog[open]')&&window.savedDuplicateImage.isConnected`,
        ),
        true,
      );
      assert.equal(
        await evaluate(
          `Array.from(window.savedDuplicateDialog.querySelectorAll('button')).some(button=>button.textContent.trim()==='100%'&&button.getAttribute('aria-pressed')==='true')`,
        ),
        true,
      );
      comparisonGate = null;
      releaseComparison(comparisonOf({ offset: 0, limit: 50 }));
      await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
      assert.equal(
        await evaluate(
          `window.savedDuplicateDialog===document.querySelector('dialog[open]')&&window.savedDuplicateImage.isConnected`,
        ),
        true,
      );
      assert.equal(requests.filter((request) => request.channel === 'files:list').length, imageReads);
      await click('Close viewer');
      assert.equal(
        await evaluate(
          `window.savedDuplicateCheckbox.isConnected&&window.savedDuplicateCheckbox.checked&&window.savedDuplicateScroll.scrollTop===window.savedDuplicateScrollTop`,
        ),
        true,
      );
      await click('Pause indexing');
      await wait(`document.body.textContent.includes('Image indexing paused')`);
      assert.ok(requests.some((request) => request.channel === 'duplicates:setPaused' && request.request.paused));
      await click('Not a duplicate');
      await wait(`document.body.textContent.includes('Restore match')`);
      await click('Reset scan');
      await wait(`document.querySelector('dialog[open]')?.textContent.includes('Reset duplicate scan?')`);
      assert.equal(
        await evaluate(`document.querySelector('input[aria-label="Also restore dismissed matches"]').checked`),
        false,
      );
      assert.equal(
        requests.some((request) => request.channel === 'duplicates:reset'),
        false,
      );
      await screenshot('duplicate-reset-1440.png');
      await evaluate(`document.querySelector('input[aria-label="Also restore dismissed matches"]').click()`);
      await click('Reset and rescan');
      await wait(
        `!document.querySelector('dialog[open]') && document.body.textContent.includes('Compare before you keep')`,
      );
      assert.deepEqual(
        requests.filter((request) => request.channel === 'duplicates:reset').map((request) => request.request),
        [{ clearDismissed: true }],
      );
      await wait(`document.body.textContent.includes('Image index up to date')`);
      window.setContentSize(1024, 640);
      await window.loadURL(process.env.ASSETFORGE_IMPORT_SMOKE_URL);
      await wait(`document.querySelector('button[aria-label="Review Forest study — original.png"]')`);
      await click('Review Forest study — original.png');
      await wait(`document.querySelectorAll('article').length===3`);
      await screenshot('duplicates-1024.png');
      const geometry = await evaluate(
        `({width:innerWidth,scroll:document.documentElement.scrollWidth,height:innerHeight,scrollHeight:document.documentElement.scrollHeight})`,
      );
      if (geometry.scrollHeight > geometry.height)
        console.log(
          await evaluate(
            `(()=>{const result=[];let element=document.querySelector('section[aria-label="Duplicate comparison"]');while(element){result.push({tag:element.tagName,classes:element.className,height:element.getBoundingClientRect().height,scroll:element.scrollHeight,min:getComputedStyle(element).minHeight,flex:getComputedStyle(element).flex});element=element.parentElement;}return result;})()`,
          ),
        );
      assert.ok(
        geometry.scroll <= geometry.width && geometry.scrollHeight <= geometry.height,
        JSON.stringify(geometry),
      );
      assert.deepEqual(errors, []);
      assert.ok(
        requests
          .filter((request) => request.channel === 'duplicates:list')
          .every((request) => request.request.limit <= 25),
      );
      assert.ok(
        requests
          .filter((request) => request.channel === 'duplicates:group')
          .every((request) => request.request.limit <= 50),
      );
      console.log(
        'Native duplicate UI: background refresh, viewer, pause, dismissal, confirmed reset and bounded layout passed',
      );
    } finally {
      window.destroy();
      app.quit();
    }
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
