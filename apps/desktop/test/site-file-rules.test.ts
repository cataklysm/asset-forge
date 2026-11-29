// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { createPageLoader, type PageView } from '../src/main/site-page-loader.js';

const url = 'https://gallery.test/detail/1';
const timing = { pollMs: 2, settleMs: 40, totalMs: 160 };
const video = { xpath: '//video/source', clickBeforeExtraction: false, clickXPath: '' };
const image = { xpath: '//div[@role="img"]', clickBeforeExtraction: true, clickXPath: '//button[img]' };

/** Runs the real isolated-world expressions against a local DOM and the real loader. */
function fixture(fileRules = [video, image], signal = new AbortController().signal) {
  const view: PageView = {
    navigate: async (_url, parsed) => { parsed?.(); return 'loaded'; },
    evaluate: async (code) => (0, eval)(code),
    currentUrl: () => url,
    stop: vi.fn(),
    onLeftSite: () => {},
    onResponse: () => {},
  };
  return { view, load: () => createPageLoader(view, 'gallery.test', timing).load(url, {
    queries: { file: '' }, waitFor: 'file', fileRules, signal,
  }) };
}

afterEach(() => { document.body.innerHTML = ''; });

it('clicks the image rule once, waits for the inserted background original, and never takes the preview', async () => {
  document.body.innerHTML = '<button><img src="/800px_preview.jpg"></button>';
  const click = vi.fn(() => setTimeout(() => {
    document.body.insertAdjacentHTML('beforeend', '<div role="img" style="background-image:url(https://gallery.test/original.jpg)"></div>');
  }, 15));
  document.querySelector('button')!.addEventListener('click', click);
  const { load } = fixture();
  expect(await load()).toMatchObject({ ok: true, results: { file: ['https://gallery.test/original.jpg'] } });
  expect(click).toHaveBeenCalledTimes(1);
});

it('extracts video without clicking it and skips the absent image target', async () => {
  document.body.innerHTML = '<video><source src="/original.mp4"></video>';
  const click = vi.fn();
  document.querySelector('video')!.addEventListener('click', click);
  expect(await fixture().load()).toMatchObject({ ok: true, results: { file: ['/original.mp4'] } });
  expect(click).not.toHaveBeenCalled();
});

it('ignores the click XPath when its checkbox is off', async () => {
  document.body.innerHTML = '<img src="/original.jpg">';
  expect(await fixture([{ xpath: '//img', clickBeforeExtraction: false, clickXPath: '//*[' }]).load()).toMatchObject({ ok: true });
});

it('fails rather than returning another rule while a clicked original never appears', async () => {
  document.body.innerHTML = '<button><img src="/preview.jpg"></button><video><source src="/video.mp4"></video>';
  expect(await fixture().load()).toMatchObject({ ok: false, reason: 'no_match' });
});

it('cancels waiting for a clicked original and stops the page', async () => {
  document.body.innerHTML = '<button><img src="/preview.jpg"></button>';
  const abort = new AbortController();
  document.querySelector('button')!.addEventListener('click', () => abort.abort());
  const { load, view } = fixture([image], abort.signal);
  expect(await load()).toEqual({ ok: false, reason: 'failed' });
  expect(view.stop).toHaveBeenCalledTimes(1);
});
