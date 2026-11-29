import assert from 'node:assert/strict';
import { app, BrowserWindow, session } from 'electron';
import { createElectronSiteSessions } from '../../src/main/site-sessions.ts';
import { crawlSite } from '@assetforge/core';

app.setPath('userData', process.env.ASSETFORGE_SMOKE_USER_DATA);
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
process.on('uncaughtException', (error) => {
  console.error(error);
  app.exit(1);
});
process.on('unhandledRejection', (error) => {
  console.error(error);
  app.exit(1);
});

/** Tests Chromium's real isolated world and page guards using only synthetic HTTPS responses. */
async function run() {
  const isolated = session.fromPartition('file-rule-native-smoke');
  const windows = [];
  const pages = {
    '/gallery': '<a href="/image">Image</a><a href="/video">Video</a>',
    '/image': `<div id="main-content"><figure><div role="button" id="open"><img src="/800px_preview.jpg"></div></figure></div>
      <script>window.clicked=0; document.querySelector('#open').onclick=()=>{ window.clicked++;
        setTimeout(()=>document.body.insertAdjacentHTML('beforeend', '<div role="img" style="background-image: url(&quot;/original.jpg&quot;)"></div>'), 120);
      };</script>`,
    '/video':
      '<div id="main-content"><figure><video onclick="window.videoClicked=true"><source src="/original.mp4"></video></figure></div>',
    '/missing': '<div role="button"><img src="/preview.jpg"></div>',
    '/leaves': '<div role="button" onclick="location.href=\'https://other.org/\'"><img src="/preview.jpg"></div>',
  };
  isolated.protocol.handle(
    'https',
    (request) =>
      new Response('<!doctype html>' + (pages[new URL(request.url).pathname] ?? ''), {
        headers: { 'content-type': 'text/html' },
      }),
  );
  const sessions = createElectronSiteSessions({
    fromPartition: () => isolated,
    createWindow: (options) => {
      const window = new BrowserWindow({ ...options, show: false });
      windows.push(window);
      return window;
    },
    resolve: async () => ['93.184.216.34'],
    timing: { pollMs: 30, settleMs: 350, totalMs: 1800 },
  });
  const fileRules = [
    { xpath: '//*[@id="main-content"]//figure//source[parent::video]', clickBeforeExtraction: false, clickXPath: '' },
    {
      xpath: '//div[@role="img" and contains(@style,"background-image")]',
      clickBeforeExtraction: true,
      clickXPath: '//*[@role="button" and img]',
    },
  ];
  const profile = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Native rules',
    site: 'example.com',
    thumbnails: '//a',
    pagination: '',
    file: '',
    fileRules,
    kinds: ['image', 'video'],
    minBytes: 0,
    urlContains: '',
    maxPages: 1,
    maxFiles: 20,
    detailConcurrency: 2,
    requestGapMs: 0,
  };
  const page = sessions.openPage(profile, () => {});
  try {
    const result = await crawlSite(
      { pages: page.loader, robots: async () => ({ kind: 'none' }), wait: async () => {} },
      {
        profile,
        url: 'https://example.com/gallery',
        signal: new AbortController().signal,
      },
    );
    assert.deepEqual(result.files.sort(), ['https://example.com/original.jpg', 'https://example.com/original.mp4']);
    assert.equal(result.pageFailures, 0);
    const imageWindow = windows.find((window) => window.webContents.getURL().endsWith('/image'));
    const videoWindow = windows.find((window) => window.webContents.getURL().endsWith('/video'));
    assert.equal(await imageWindow.webContents.executeJavaScript('window.clicked'), 1);
    assert.equal(await videoWindow.webContents.executeJavaScript('Boolean(window.videoClicked)'), false);
    const request = { queries: { file: '' }, waitFor: 'file', fileRules, signal: new AbortController().signal };
    assert.deepEqual(await page.loader.load('https://example.com/missing', request), { ok: false, reason: 'no_match' });
    assert.deepEqual(await page.loader.load('https://example.com/leaves', request), {
      ok: false,
      reason: 'left_site',
      host: 'other.org',
    });
    const invalid = await page.loader.load('https://example.com/image', {
      ...request,
      fileRules: [{ ...fileRules[1], clickXPath: '//*[' }],
    });
    assert.deepEqual(invalid, { ok: false, reason: 'invalid_xpath', query: 'file' });
    console.log(
      'PASS native Electron: mixed rules, one image click, delayed CSS original outside main-content, untouched video, missing original, off-site navigation guard, invalid XPath.',
    );
  } finally {
    page.close();
    sessions.shutdown();
    await isolated.clearStorageData();
  }
}

app
  .whenReady()
  .then(run)
  .then(() => app.exit(0))
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
