import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build, preview } from 'vite';
import CDP from 'chrome-remote-interface';
import { closeHeadlessSession, launchHeadlessBrowser, removeTemporaryDirectory } from './renderer-headless-browser.mjs';

const root = path.resolve(import.meta.dirname, '..');
process.chdir(root);
const temporary = mkdtempSync(path.join(tmpdir(), 'drifting-mobile-interface-'));
const screenshots = '.qa/mobile-interface';
const entry = 'scripts/mobile-interface-ui.html';
const outDir = path.join(temporary, 'dist');
const browserExecutable = process.env.DRIFTING_PERF_CHROME;
const now = '2026-12-01T00:00:00.000Z';
const books = [
  { id: 'synthetic-1', name: '山间来信', summary: '雾从河面升起，一封没有寄出的信把她带回了故乡。' },
  { id: 'synthetic-2', name: '潮汐之外那些没有被写进航海日志里的夜晚', summary: '关于海岸、灯塔和没有归来的船。' },
].map((book, index) => ({
  ...book, kvJson: '[]', createdAt: now, updatedAt: now,
  stats: { wordsReady: true, words: 18050, chapters: 12, storylines: 3, elements: 8 },
  cover: { words: [950, 1400, 1100, 2100, 0, 1900, 1650, 720, 1420, 1850, 640, 700], storylines: [
    { color: index === 0 ? '#716357' : '#536472', chapters: [0, 1, 2, 3, 7, 8] },
    { color: '#806954', chapters: [4, 5, 6, 9, 10, 11] },
  ] },
}));

function syntheticData() {
  return {
    name: 'mobile-interface-synthetic-data',
    enforce: 'pre',
    transform(code, id) {
      if (id.endsWith('/platform/runtime.ts')) return code.replace(
        '  return snapshot;\n}',
        "  return new URLSearchParams(location.search).has('desktop') ? snapshot : { ...snapshot, isMobile: true, isMobileShell: true };\n}",
      );
      if (id.endsWith('/lib/config.ts')) return code.replace(
        "return canUseNetwork('hosted-service');",
        "return new URLSearchParams(location.search).has('cloud-removal');",
      );
      if (id.endsWith('/sync/product-authority-react.ts')) return code.replace(
        'return useSyncExternalStore(',
        'const snapshot = useSyncExternalStore(',
      ).replace(
        '  );',
        "  );\n  return new URLSearchParams(location.search).has('cloud-removal') ? { ...snapshot, mode: 'hosted' } : snapshot;",
      );
      if (id.endsWith('/sync/hosted/delete-project.ts')) return `
        export async function keepProjectOnDevice(projectId) {
          document.body.dataset.cloudRemoval = projectId;
        }
        export async function deleteProjectEverywhere() {
          throw new Error('Unexpected permanent delete in the browser fixture');
        }
      `;
      if (id.endsWith('/usecase/useProject.ts')) return `
        const projects = ${JSON.stringify(books)};
        const useCases = {
          loadProjectSummaries: async () => new URLSearchParams(location.search).has('empty') ? [] : projects,
          loadTrashedProjects: async () => [],
          purgeExpiredTrashedProjects: async () => [],
        };
        export const useProject = () => useCases;
        export const projectTrashExpiresAt = () => new Date(0);
      `;
      if (id.endsWith('/views/shelf/useShelfWritingYear.ts')) return `
        import { deriveWritingYear } from '../../store/writing-stats-store';
        const year = deriveWritingYear([], '2026-12-01');
        export const useShelfWritingYear = () => year;
      `;
      if (id.endsWith('/desk/mobile-paper-marks.ts')) return `
        export const useMobilePaperMarks = targets => targets.map(({ id }) => ({
          kind: 'chapter', seed: id, title: '第 ' + (Number(id) + 1) + ' 章 · 从山间寄出的第一封信',
        }));
      `;
    },
  };
}

let browser, client, server;
try {
  process.env.VITE_LOCAL_ONLY_MODE = 'true';
  process.env.VITE_API_BASE_URL = 'http://localhost:3000';
  await build({
    root, configFile: 'vite.renderer.config.ts', envDir: false, logLevel: 'error',
    plugins: [syntheticData()],
    build: { outDir, rollupOptions: { input: path.join(root, entry) } },
  });
  server = await preview({ root, configFile: false, logLevel: 'warn', build: { outDir }, preview: { host: '127.0.0.1', port: 0 } });
  browser = await launchHeadlessBrowser({ executable: browserExecutable, profile: path.join(temporary, 'profile') });
  client = await CDP({ port: browser.port, target: await CDP.New({ port: browser.port }) });
  await client.Page.enable();
  await client.Runtime.enable();
  const errors = [];
  client.Runtime.exceptionThrown(({ exceptionDetails }) => errors.push(exceptionDetails.exception?.description ?? exceptionDetails.text));
  const evaluate = async expression => {
    const result = await client.Runtime.evaluate({ expression, awaitPromise: true, returnByValue: true });
    assert.equal(result.exceptionDetails, undefined, JSON.stringify(result.exceptionDetails));
    return result.result.value;
  };
  const waitFor = selector => evaluate(`new Promise((resolve, reject) => {
    let tries = 0;
    const check = () => {
      if (document.querySelector(${JSON.stringify(selector)})) resolve(true);
      else if (++tries === 120) reject(new Error('Missing ' + ${JSON.stringify(selector)}));
      else setTimeout(check, 50);
    };
    check();
  })`);
  const settle = () => evaluate('document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))');
  const open = async (width, query, ready, height = 820) => {
    const mobile = width < 1000;
    const seaLoading = query.includes('sea-loading');
    await client.Emulation.setDeviceMetricsOverride({ width, height, deviceScaleFactor: seaLoading ? 3 : 1, mobile });
    await client.Emulation.setTouchEmulationEnabled({ enabled: mobile });
    await client.Emulation.setEmulatedMedia({ features: [{ name: 'prefers-reduced-motion', value: seaLoading ? 'no-preference' : 'reduce' }] });
    const loaded = client.Page.loadEventFired();
    await client.Page.navigate({ url: server.resolvedUrls.local[0] + entry + query });
    await loaded;
    try {
      await waitFor(ready);
    } catch (error) {
      const page = await evaluate('({ url: location.href, text: document.body.innerText.slice(0, 400) })');
      throw new Error(`Browser fixture did not render ${ready}: ${JSON.stringify({ page, errors })}`, { cause: error });
    }
    await settle();
  };
  const screenshot = async name => {
    mkdirSync(screenshots, { recursive: true });
    const { data } = await client.Page.captureScreenshot();
    writeFileSync(path.join(screenshots, name + '.png'), Buffer.from(data, 'base64'));
  };
  const tap = async (selector, text) => {
    const point = await evaluate(`(() => {
      const text = ${JSON.stringify(text)};
      const element = Array.from(document.querySelectorAll(${JSON.stringify(selector)}))
        .find(node => text === undefined || node.textContent.trim() === text);
      if (!element) throw new Error('Tap target not found');
      element.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    })()`);
    await client.Input.dispatchTouchEvent({ type: 'touchStart', touchPoints: [point] });
    await client.Input.dispatchTouchEvent({ type: 'touchEnd', touchPoints: [] });
    await settle();
  };
  const samples = [];
  for (const width of [320, 375, 430, 1280]) {
    const desktop = width === 1280;
    const dark = width === 430;
    await open(width, desktop ? '?desktop' : dark ? '?dark' : '', '.pp-card__title');
    await waitFor('.pp-cover__art, .pp-cover__band');
    await settle();
    const layout = await evaluate(`(() => {
      const grid = document.querySelector('.pp-grid');
      const year = document.querySelector('.pp-heat');
      const create = document.querySelector('.pp-mobile-create, .pp-card--new');
      const title = document.querySelectorAll('.pp-card__title')[1];
      const card = document.querySelector('.pp-card');
      const cardStyle = getComputedStyle(card);
      const context = document.createElement('canvas').getContext('2d');
      const luminance = color => {
        context.clearRect(0, 0, 1, 1);
        context.fillStyle = color;
        context.fillRect(0, 0, 1, 1);
        const channels = Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3).map(channel => {
          const value = channel / 255;
          return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        });
        return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
      };
      const background = luminance(cardStyle.backgroundColor);
      const foreground = luminance(getComputedStyle(card.querySelector('.pp-card__meta')).color);
      return {
        shelfTitleSize: parseFloat(getComputedStyle(document.querySelector('.pp-head__title')).fontSize),
        coverWidth: card.querySelector('.pp-cover').getBoundingClientRect().width,
        columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
        createBeforeBooks: create.getBoundingClientRect().bottom <= grid.getBoundingClientRect().top,
        booksBeforeYear: grid.getBoundingClientRect().bottom <= year.getBoundingClientRect().top,
        createHeight: create.offsetHeight,
        cardRadius: parseFloat(cardStyle.borderTopLeftRadius),
        createFillsColumn: Math.abs(create.offsetWidth - grid.offsetWidth) <= 1,
        activityHeading: !!year.querySelector('h2'),
        metadataContrast: Math.round((Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05) * 100) / 100,
        titleWraps: title.offsetHeight > parseFloat(getComputedStyle(title).lineHeight) + 1,
        overflow: document.querySelector('.pp').scrollWidth > innerWidth,
      };
    })()`);
    await screenshot(`shelf-${width}`);
    assert.equal(layout.columns, desktop ? 2 : 1);
    assert.equal(layout.createBeforeBooks, !desktop);
    assert.equal(layout.booksBeforeYear, !desktop);
    assert(!layout.overflow && layout.createHeight >= 44, JSON.stringify({ width, ...layout }));
    assert.equal(layout.titleWraps, !desktop);
    assert.equal(layout.activityHeading, !desktop);
    assert.equal(layout.createFillsColumn, !desktop);
    if (!desktop) {
      assert.equal(layout.shelfTitleSize, 24);
      assert(layout.coverWidth >= 52 && layout.coverWidth <= 72);
      assert.equal(layout.cardRadius, 16);
      assert(layout.metadataContrast >= 4.5, JSON.stringify({ width, ...layout }));
      await tap('.pp-mobile-create');
      await waitFor('[role=dialog] .pp-dialog input');
      await tap('[role=dialog] .ui-button--ghost');
      await tap('.pp-act--more');
      const menu = await evaluate(`(() => {
        const element = document.querySelector('.pp-mobile-menu');
        const { left, right } = element.getBoundingClientRect();
        return {
          portaled: element.parentElement === document.body && getComputedStyle(element).position === 'fixed',
          fits: left >= 0 && right <= innerWidth,
          rowHeights: Array.from(element.querySelectorAll('[role=menuitem]'), item => item.offsetHeight),
        };
      })()`);
      assert(menu.portaled && menu.fits);
      assert.equal(menu.rowHeights.length, 3);
      assert(menu.rowHeights.every(height => height >= 44));
      if (width === 375) await screenshot('book-actions-375');
      await tap('.pp-mobile-menu [role=menuitem]');
      await waitFor('[role=dialog] .pp-dialog input');
      await tap('[role=dialog] .ui-button--ghost');
      await tap('.pp-hit');
      assert.equal(await evaluate("document.querySelector('#opened-book')?.textContent"), '/project/synthetic-1');
    }
    samples.push({ screen: 'shelf', width, theme: dark ? 'dark' : 'light', ...layout });
  }

  await open(320, '', '.pp-heat__cells');
  const heatPoint = await evaluate(`(() => {
    const scroll = document.querySelector('.pp-heat__scroll').getBoundingClientRect();
    const grid = document.querySelector('.pp-heat__cells').getBoundingClientRect();
    return { x: Math.max(grid.left, scroll.left) + 32, y: grid.top + 4 };
  })()`);
  const tapHeatDay = async (point) => {
    await client.Input.dispatchTouchEvent({ type: 'touchStart', touchPoints: [point] });
    await client.Input.dispatchTouchEvent({ type: 'touchEnd', touchPoints: [] });
    await settle();
  };
  await tapHeatDay(heatPoint);
  const firstDay = await evaluate("document.querySelector('.pp-heat__selection')?.textContent");
  assert(firstDay);
  await client.Input.dispatchMouseEvent({ type: 'mouseMoved', x: 3, y: 3 });
  assert.equal(await evaluate("document.querySelector('.pp-heat__selection')?.textContent"), firstDay);
  const secondDayPoint = { ...heatPoint, x: heatPoint.x + 28 };
  await tapHeatDay(secondDayPoint);
  const secondDay = await evaluate("document.querySelector('.pp-heat__selection')?.textContent");
  assert(secondDay && secondDay !== firstDay);
  await tapHeatDay(secondDayPoint);
  assert.equal(await evaluate("document.querySelector('.pp-heat__selection') === null"), true);
  samples.push({ screen: 'shelfHeatmap', width: 320, persistsAfterTap: true, canSwitchAndDismiss: true });

  for (const width of [320, 430]) {
    const populated = width === 320;
    await open(width, populated ? '?notifications' : '', '.pp-card__title');
    await tap('.pp-rail__foot .notification-pill-button');
    await waitFor('.notification-center');
    const overlay = await evaluate(`(() => {
      const center = document.querySelector('.notification-center');
      const bell = document.querySelector('.pp-rail__foot .notification-pill-button').getBoundingClientRect();
      const { top, left, right, bottom } = center.getBoundingClientRect();
      const list = center.querySelector('.notification-center__list');
      return {
        placement: center.dataset.placement,
        fixedInBody: center.parentElement === document.body && getComputedStyle(center).position === 'fixed',
        withinViewport: left >= 8 && right <= innerWidth - 8 && top >= 8 && bottom <= innerHeight - 8,
        belowBell: top > bell.bottom,
        scrollable: !!list && list.scrollHeight > list.clientHeight,
      };
    })()`);
    assert.deepEqual(overlay, {
      placement: 'bottom-end', fixedInBody: true, withinViewport: true, belowBell: true, scrollable: populated,
    });
    await screenshot(`notifications-${width}`);
    await tap('.pp-rail__account');
    await waitFor('.user-menu');
    assert.equal(await evaluate("!!document.querySelector('.notification-center')"), false);
    await tap('.user-menu button', '设定');
    await waitFor('.m-settings__index');
    assert.equal(await evaluate("!!document.querySelector('.m-settings__content')"), false);
    if (populated) await screenshot('shelf-settings-index-320');
    if (populated) {
      await tap('.m-settings__index button', '模型与 API');
      await waitFor('.set-custom-api');
      const menu = await evaluate("[...document.querySelectorAll('.set-provider-line__name')].map(node => node.textContent)");
      assert.deepEqual(menu, ['DeepSeek', 'Anthropic', 'OpenAI', '自定义 API']);
      await tap('.set-custom-api button');
      await waitFor('.set-custom-api input[type=url]');
      assert.equal(await evaluate("!!document.querySelector('.set-custom-api input[type=password]')"), true);
      await tap('.set-head__back');
      await waitFor('.m-settings__index');
      samples.push({ screen: 'mobileApiSettings', width, presets: 3, customAddressAndMaskedKey: true });
    }
    await tap('.m-settings__index button', '同步与数据');
    await waitFor('.m-settings__content #sync');
    await tap('.set-head__back');
    await waitFor('.m-settings__index');
    await tap('.set-head__back');
    await waitFor('.pp-card__title');
    samples.push({ screen: 'shelfControls', width, populated, ...overlay, settingsIndexAndBack: true, explicitSyncSection: true });
  }

  await open(375, '?empty', '.pp-mobile-empty');
  await screenshot('shelf-empty-375');
  assert(await evaluate("!document.querySelector('.pp-hit, .pp-heat, .pp-cover-style') && !document.querySelector('.pp-mobile-create').disabled"));
  await tap('.pp-mobile-create');
  await waitFor('[role=dialog] .pp-dialog input');
  samples.push({ screen: 'emptyShelf', width: 375, createOpensDialog: true, hidesBookActivity: true });

  await open(320, '?dock', '.m-dock__row [aria-selected=true]');
  const currentVisible = () => evaluate(`(() => {
    const row = document.querySelector('.m-dock__row').getBoundingClientRect();
    const active = document.querySelector('[data-dock-current=true]').getBoundingClientRect();
    return active.left >= row.left - 1 && active.right <= row.right + 1;
  })()`);
  assert(await currentVisible());
  assert(await evaluate("document.querySelector('.m-dock__row').scrollLeft > 0"));
  const dockLabels = await evaluate("Array.from(document.querySelectorAll('.m-dock__side-label'), e => e.textContent)");
  assert.deepEqual(dockLabels, ['章节', '帮手']);
  const dockTouchHeights = await evaluate("Array.from(document.querySelectorAll('.m-dock__moon'), e => e.offsetHeight)");
  assert(dockTouchHeights.every(height => height >= 44));
  const dockHeight = await evaluate("document.querySelector('.m-dock').offsetHeight");
  assert(dockHeight <= 54, JSON.stringify({ dockHeight }));
  await screenshot('dock-320');
  await tap('[data-debug-id=mobile-open-left-desk]');
  assert.equal(await evaluate("document.querySelector('.m-root').dataset.testDrawer"), 'left');
  await tap('.m-dock__row [aria-selected=true]');
  await waitFor('.m-dock[data-spread]');
  assert(await currentVisible());
  const track = await evaluate(`(() => {
    const row = document.querySelector('.m-dock__row');
    const { x, y, width, height } = row.getBoundingClientRect();
    return { x: Math.round(x + width / 4), y: Math.round(y + height / 2), scrollLeft: row.scrollLeft };
  })()`);
  await client.Input.dispatchTouchEvent({ type: 'touchStart', touchPoints: [{ x: track.x, y: track.y }] });
  for (let dx = 12; dx <= 120; dx += 12) {
    await client.Input.dispatchTouchEvent({ type: 'touchMove', touchPoints: [{ x: track.x + dx, y: track.y }] });
    await settle();
  }
  await client.Input.dispatchTouchEvent({ type: 'touchEnd', touchPoints: [] });
  await settle();
  const afterSwipe = await evaluate("document.querySelector('.m-dock__row').scrollLeft");
  assert(afterSwipe < track.scrollLeft, `Expanded papers should scroll horizontally under a finger (${track.scrollLeft} → ${afterSwipe})`);
  samples.push({ screen: 'dock', width: 320, dockLabels, dockTouchHeights, dockHeight, currentVisible: true, drawerOpened: true, expandedTouchScroll: true });

  await open(320, '?settings&german', '.m-settings__index button');
  await evaluate("document.documentElement.dataset.interfaceTextSize = 'largest'");
  await settle();
  await screenshot('settings-320');
  const settingsGroups = await evaluate(`Array.from(document.querySelectorAll('.set-rail__rows'), group => ({
    radius: parseFloat(getComputedStyle(group).borderTopLeftRadius),
    minRowHeight: Math.min(...Array.from(group.querySelectorAll('button'), button => button.offsetHeight)),
  }))`);
  assert.equal(settingsGroups.length, 4);
  assert(settingsGroups.every(({ radius, minRowHeight }) => radius === 16 && minRowHeight >= 44));
  const settingsHeaderHeight = await evaluate("document.querySelector('.m-settings__head').offsetHeight");
  assert(settingsHeaderHeight <= 50, JSON.stringify({ settingsHeaderHeight }));
  await tap('.m-settings__index button:nth-of-type(2)');
  await waitFor('.m-settings__content #editor');
  await settle();
  await screenshot('editor-settings-320');
  const settingsLayout = await evaluate(`(() => {
    const body = document.querySelector('.m-settings__body');
    const content = document.querySelector('.m-settings__content');
    body.scrollTop = body.scrollHeight;
    return { scrollTop: body.scrollTop, scrollWidth: body.scrollWidth, clientWidth: body.clientWidth,
      overflowY: getComputedStyle(content).overflowY };
  })()`);
  assert(settingsLayout.scrollTop > 0 && settingsLayout.scrollWidth === settingsLayout.clientWidth
    && settingsLayout.overflowY === 'visible', JSON.stringify(settingsLayout));
  await tap('.set-head__back');
  await waitFor('.m-settings__index button');
  samples.push({ screen: 'settings', width: 320, language: 'de', textSize: 'largest', settingsGroups, settingsHeaderHeight, scrollAndBack: true });

  await open(375, '?settings&dark', '.set-rail__rows button');
  const darkSettings = await evaluate(`(() => {
    const group = document.querySelector('.set-rail__rows');
    return {
      theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
      groupCount: document.querySelectorAll('.set-rail__rows').length,
      groupRadius: parseFloat(getComputedStyle(group).borderTopLeftRadius),
    };
  })()`);
  assert.deepEqual(darkSettings, { theme: 'dark', groupCount: 4, groupRadius: 16 });
  await screenshot('settings-dark-375');
  samples.push({ screen: 'settings', width: 375, language: 'zh-CN', ...darkSettings });

  await open(320, '?cloud-removal', '.pp-card__title');
  await tap('.pp-act--more');
  await tap('.pp-mobile-menu [role=menuitem]', '移除云端副本');
  await waitFor('[role=dialog] .ui-button--danger');
  const removalDialog = await evaluate(`(() => {
    const dialog = document.querySelector('[role=dialog]');
    const { left, right } = dialog.querySelector('.pp-dialog').getBoundingClientRect();
    return {
      fits: left >= 0 && right <= innerWidth,
      explainsLocalRetention: dialog.textContent.includes('这台设备会保留作品及附件'),
      explainsOtherDevices: dialog.textContent.includes('其他同步设备联网后将移除'),
    };
  })()`);
  assert.deepEqual(removalDialog, { fits: true, explainsLocalRetention: true, explainsOtherDevices: true });
  await screenshot('cloud-removal-confirm-320');
  await tap('[role=dialog] button', '取消');
  assert.equal(await evaluate('document.body.dataset.cloudRemoval'), undefined);
  await tap('.pp-act--more');
  await tap('.pp-mobile-menu [role=menuitem]', '移除云端副本');
  await tap('[role=dialog] .ui-button--danger');
  assert.equal(await evaluate('document.body.dataset.cloudRemoval'), 'synthetic-1');
  assert.equal(await evaluate("document.querySelector('.pp-card__meta').textContent.includes('仅本机')"), true);
  await tap('.pp-act--more');
  assert.equal(await evaluate("document.querySelector('.pp-mobile-menu').textContent.includes('移除云端副本')"), false);
  samples.push({ screen: 'cloud-removal', width: 320, ...removalDialog, cancelSendsNothing: true,
    confirmationTargetsSelectedBook: true, localOnlyStatus: true, repeatActionHidden: true });

  for (const [width, height] of [[320, 640], [360, 640], [430, 820]]) {
    const dark = width !== 320;
    await open(width, dark ? '?project-home&dark' : '?project-home', '.home-create__tile', height);
    const home = await evaluate(`(() => {
      const find = selector => document.querySelector(selector);
      const rect = selector => find(selector).getBoundingClientRect();
      const caption = rect('.dash-title__main .dash-ro');
      const views = rect('.dash-title__views');
      const dockStart = innerHeight - 54;
      return {
        titleSize: parseFloat(getComputedStyle(find('.dash-title__name')).fontSize),
        groupGap: parseFloat(getComputedStyle(find('.dash__inner')).rowGap),
        captionSharesViewRow: caption.top < views.bottom && caption.bottom > views.top && caption.right <= views.left,
        createColumns: getComputedStyle(find('.home-create--tiles')).gridTemplateColumns.split(' ').length,
        createFitsAboveDock: rect('.home-create--tiles').bottom < dockStart,
        touchTargets: ['.dash-title__views button', '.dash-continue', '.home-create__tile']
          .every(selector => rect(selector).height >= 44),
        overflow: find('.dash').scrollWidth > innerWidth,
      };
    })()`);
    await screenshot(`project-home-${width}`);
    if (home.overflow) {
      const excess = await evaluate(`Array.from(document.querySelectorAll('.dash *')).filter(node =>
        node.getBoundingClientRect().right > innerWidth + 1).slice(0, 10).map(node => [node.className, node.getBoundingClientRect().right])`);
      assert.fail(JSON.stringify(excess));
    }
    assert.deepEqual(home, { titleSize: 24, groupGap: 16, captionSharesViewRow: true,
      createColumns: 3, createFitsAboveDock: true, touchTargets: true, overflow: false });
    await tap('.dash-title__views button', '设定');
    await waitFor('.dash-title__views button[aria-checked=true]');
    assert.equal(await evaluate("document.querySelector('.dash-title__views button[aria-checked=true]').textContent.trim()"), '设定');
    await tap('.dash-title__views button', '概览');
    await waitFor('.home-create__tile');
    samples.push({ screen: 'project-home', width, height, theme: dark ? 'dark' : 'light', ...home, settingsRoundTrip: true });
  }

  for (const long of [false, true]) {
    await open(360, long ? '?paper-scroll&long' : '?paper-scroll', '.m-paper-scrollbar__thumb', 800);
    const paper = await evaluate(`(() => {
      const scroller = document.querySelector('.editor-scroll');
      const track = document.querySelector('.m-paper-scrollbar').getBoundingClientRect();
      const thumb = document.querySelector('.m-paper-scrollbar__position').getBoundingClientRect();
      const hit = document.querySelector('.m-paper-scrollbar__thumb').getBoundingClientRect();
      const marker = document.querySelector('.editor__scrollmap-tick').getBoundingClientRect();
      return {
        viewport: scroller.clientHeight, content: scroller.scrollHeight,
        track: track.height, thumb: thumb.height, hit: hit.height,
        travel: track.height - thumb.height,
        markerBesideThumb: marker.width > 0 && Math.abs(marker.left - hit.right) < 1 && marker.right <= innerWidth,
      };
    })()`);
    assert(paper.content > paper.viewport && paper.hit >= 44);
    assert(paper.markerBesideThumb);
    assert(Math.abs(paper.thumb - Math.max(14, paper.track * paper.viewport / paper.content)) <= 1);
    await tap('.editor__scrollmap-tick');
    await waitFor('.m-paper-scrollbar__thumb[aria-valuenow="50"]');
    const point = await evaluate(`(() => {
      const hit = document.querySelector('.m-paper-scrollbar__thumb').getBoundingClientRect();
      return { x: hit.left + hit.width / 2, y: hit.top + hit.height / 2 };
    })()`);
    await client.Input.dispatchTouchEvent({ type: 'touchStart', touchPoints: [point] });
    await client.Input.dispatchTouchEvent({ type: 'touchMove', touchPoints: [{ ...point, y: point.y + paper.travel / 2 }] });
    await client.Input.dispatchTouchEvent({ type: 'touchEnd', touchPoints: [] });
    await settle();
    const position = await evaluate(`(() => {
      const scroller = document.querySelector('.editor-scroll');
      return { bottomGap: scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop,
        value: document.querySelector('.m-paper-scrollbar__thumb').getAttribute('aria-valuenow') };
    })()`);
    assert(position.bottomGap <= 2, JSON.stringify({ paper, position }));
    assert.equal(position.value, '100');
    samples.push({ screen: 'paper-scrollbar', width: 360, height: 800, long,
      visibleRatio: paper.viewport / paper.content, trackHeight: paper.track,
      thumbHeight: paper.thumb, touchHeight: paper.hit, dragReachesBottom: true, markerMovesScroll: true,
      markerBesideThumb: true });
  }

  await open(360, '?paper-scroll&long', '.page__ornament-trigger', 800);
  await evaluate("document.querySelector('.editor-scroll').scrollTop = document.querySelector('.editor-scroll').scrollHeight");
  await settle();
  await tap('.page__ornament-trigger');
  const chapterEndMenu = '.chapter-end-popover';
  await waitFor(chapterEndMenu);
  const menuPosition = await evaluate(`(() => {
    const menu = document.querySelector('${chapterEndMenu}');
    const rect = menu.getBoundingClientRect();
    const anchor = document.querySelector('.page__ornament-trigger').getBoundingClientRect();
    return {
      fits: menu.parentElement === document.body && rect.left >= 0 && rect.top >= 0 &&
        rect.right <= innerWidth && rect.bottom <= innerHeight,
      centeredBelow: rect.top >= anchor.bottom && Math.abs(rect.left + rect.width / 2 - anchor.left - anchor.width / 2) < 1,
      placement: menu.dataset.placement,
      top: rect.top,
      height: rect.height,
      anchorBottom: anchor.bottom,
    };
  })()`);
  assert(menuPosition.fits && menuPosition.centeredBelow, JSON.stringify(menuPosition));
  await tap(`${chapterEndMenu} [data-action="finish"]`);
  await waitFor('.page__ornament-trigger[data-finished="true"][aria-expanded="false"]');
  await tap('.page__ornament-trigger');
  await waitFor(chapterEndMenu);
  await tap(`${chapterEndMenu} [data-action="insert"]`);
  await waitFor('.m-root[data-chapter-inserted="true"]');
  await tap('.page__ornament-trigger');
  await waitFor(chapterEndMenu);
  await tap(`${chapterEndMenu} [data-action="review"]`);
  await waitFor('.m-root[data-review-started="true"]');
  samples.push({ screen: 'chapter-end-actions', width: 360, height: 800,
    menuFits: menuPosition.fits, centeredBelow: menuPosition.centeredBelow,
    finishDispatches: true, insertDispatches: true, reviewDispatches: true });

  await open(360, '?paper-scroll&long&immersive', '.m-paper__immersive button', 800);
  const immersiveToggle = '.m-paper__immersive button';
  await tap(immersiveToggle);
  await waitFor(`${immersiveToggle}[aria-pressed="true"]`);
  assert(await evaluate("getComputedStyle(document.querySelector('.m-dock')).visibility === 'hidden'"));
  await tap(immersiveToggle);
  await waitFor(`${immersiveToggle}[aria-pressed="false"]`);
  assert(await evaluate("getComputedStyle(document.querySelector('.m-dock')).visibility === 'visible'"));
  samples.push({ screen: 'immersive-writing-toggle', width: 360, height: 800, hidesDock: true, restoresDock: true });

  await open(360, '?workspace-touch', '.editor__scrollmap-tick', 800);
  await client.Emulation.setEmulatedMedia({ features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  await evaluate(`(() => {
    window.drawerTrace = [];
    for (const type of ['pointerdown', 'pointermove', 'pointercancel', 'pointerup', 'gotpointercapture', 'lostpointercapture']) {
      document.addEventListener(type, event => window.drawerTrace.push([
        type, event.clientX, event.clientY, event.target.className, getComputedStyle(event.target).touchAction,
      ]), true);
    }
  })()`);
  const paperX = () => evaluate("new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.m-paper')).transform).m41");
  const swipe = async (coordinates, y, drawer, direction) => {
    const touch = async (type, x) => client.Input.dispatchTouchEvent({ type, touchPoints: x == null ? [] : [{ x, y }] });
    await touch('touchStart', coordinates[0]);
    let previous = await paperX();
    for (const x of coordinates.slice(1)) {
      await touch('touchMove', x);
      await settle();
      const current = await paperX();
      if ((current - previous) * direction < -1) {
        assert.fail(JSON.stringify({ coordinates, previous, current, events: await evaluate('window.drawerTrace.slice(-18)') }));
      }
      previous = current;
    }
    assert(Math.abs(previous) > 100 || drawer === 'none');
    await touch('touchEnd');
    await settle();
    const afterRelease = await paperX();
    assert((afterRelease - previous) * direction >= -2, JSON.stringify({ coordinates, previous, afterRelease }));
    await waitFor(`.m-root[data-drawer="${drawer}"]:not([data-panning])`);
    await evaluate(`new Promise((resolve, reject) => {
      const expected = ${drawer === 'left' ? 308 : drawer === 'right' ? -308 : 0};
      const stop = performance.now() + 1400;
      const check = () => {
        const paper = document.querySelector('.m-paper');
        if (Math.abs(new DOMMatrixReadOnly(getComputedStyle(paper).transform).m41 - expected) < 1) resolve(true);
        else if (performance.now() > stop) reject(new Error('Drawer did not settle'));
        else requestAnimationFrame(check);
      };
      check();
    })`);
  };
  await swipe([100, 140, 180, 225, 285], 430, 'left', 1);
  const elementRow = '.m-under__side--left [data-touch-preview]';
  const holdPoint = await evaluate(`(() => {
    const row = document.querySelector('${elementRow}').getBoundingClientRect();
    return { x: row.x + row.width / 2, y: row.y + row.height / 2 };
  })()`);
  await client.Input.dispatchTouchEvent({ type: 'touchStart', touchPoints: [holdPoint] });
  await waitFor('.hover-card--interactive');
  await client.Input.dispatchTouchEvent({ type: 'touchEnd', touchPoints: [] });
  await settle();
  assert(await evaluate("!document.querySelector('.m-root').dataset.opened"));
  await tap('.hover-card button', '打开');
  await waitFor('.m-root[data-opened="touch-element"]');
  await swipe([240, 193, 146, 95, 46], 430, 'none', -1);
  await swipe([270, 223, 177, 126, 71], 430, 'right', -1);
  await tap('.review-card__body');
  await waitFor('.hover-card--interactive');
  assert(await evaluate("document.querySelector('.m-root').dataset.opened === 'touch-element'"));
  await tap('.hover-card button', '跳转到关联文字');
  await waitFor('.m-root[data-opened="touch-chapter"]');
  await swipe([82, 126, 170, 217, 275], 430, 'none', 1);

  await swipe([100, 140, 180, 225, 285], 430, 'left', 1);
  await tap(elementRow, '合成要素');
  await waitFor('.m-root[data-opened="touch-element"]');
  assert(await evaluate("!document.querySelector('.hover-card--interactive')"));

  await open(360, '?workspace-touch', '.editor__scrollmap-tick', 800);
  await tap('.entity-link');
  await waitFor('.hover-card--interactive');
  assert(await evaluate("!document.querySelector('.m-root').dataset.opened"));
  await tap('.hover-card button', '打开');
  await waitFor('.m-root[data-opened="touch-element"]');
  await tap('.editor__scrollmap-tick');
  await waitFor('.comment-tap-preview');
  assert(await evaluate("document.querySelector('.editor-scroll').scrollTop === 0"));
  assert(await evaluate("document.querySelector('.comment-tap-preview').innerText.includes('合成批注正文')"));
  await tap('.comment-tap-preview button', '跳转到关联文字');
  await evaluate(`new Promise((resolve, reject) => {
    const stop = performance.now() + 2000;
    const scroller = document.querySelector('.editor-scroll');
    let previous = -1;
    let stableFrames = 0;
    const check = () => {
      const block = document.querySelector('[data-block-id="touch-block"]').getBoundingClientRect();
      stableFrames = scroller.scrollTop === previous ? stableFrames + 1 : 0;
      previous = scroller.scrollTop;
      if (previous > 0 && stableFrames >= 5 && block.top > 80 && block.bottom < innerHeight - 100) resolve(true);
      else if (performance.now() > stop) reject(new Error('The marker did not locate its text'));
      else requestAnimationFrame(check);
    };
    check();
  })`);
  await waitFor('.comment-sand__line');
  await settle();
  const rangePoint = await evaluate(`(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('[data-block-id="touch-block"]'));
    const rect = range.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  })()`);
  await client.Input.dispatchTouchEvent({ type: 'touchStart', touchPoints: [rangePoint] });
  await client.Input.dispatchTouchEvent({ type: 'touchEnd', touchPoints: [] });
  await settle();
  const inlineResult = await evaluate(`(() => {
    const { x, y } = ${JSON.stringify(rangePoint)};
    const mark = document.querySelector('.comment-sand__line').getBoundingClientRect();
    return { preview: !!document.querySelector('.comment-tap-preview'), x, y,
      target: document.elementFromPoint(x, y).outerHTML.slice(0, 90), mark: mark.toJSON() };
  })()`);
  assert(inlineResult.preview, JSON.stringify(inlineResult));
  samples.push({ screen: 'workspace-touch', width: 360, height: 800,
    drawersSettleFromDrag: true, directoryHoldPreviews: true, directoryTapOpens: true, reviewPreviewsBeforeLocate: true,
    proseLinkPreviewsBeforeOpen: true, commentMarkerPreviewsBeforeLocate: true, inlineCommentTapPreviews: true });

  await open(320, '?workspace-touch&compact-card', '.page__title', 620);
  const titleFits = await evaluate(`(() => {
    const title = document.querySelector('.page__title');
    const computed = getComputedStyle(title);
    return title.offsetHeight <= Math.ceil(parseFloat(computed.lineHeight)) + 1 &&
      parseFloat(computed.fontSize) <= 22;
  })()`);
  assert(titleFits);
  await screenshot('workspace-compact-title');
  await tap('.entity-link');
  await waitFor('.hover-card--interactive');
  const compactCardFits = await evaluate(`(() => {
    const card = document.querySelector('.hover-card--interactive');
    const bounds = card.getBoundingClientRect();
    return parseFloat(getComputedStyle(card).fontSize) <= 13 && bounds.left >= 0 &&
      bounds.top >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight;
  })()`);
  assert(compactCardFits);
  await screenshot('workspace-compact-card');
  const cardActionsReachable = await evaluate(`(() => {
    const card = document.querySelector('.hover-card--interactive');
    card.scrollTop = card.scrollHeight;
    const action = card.querySelector('button').getBoundingClientRect();
    return card.scrollTop > 0 && action.bottom <= card.getBoundingClientRect().bottom;
  })()`);
  assert(cardActionsReachable);
  samples.push({ screen: 'workspace-compact-type', width: 320, height: 620, titleFits, compactCardFits, cardActionsReachable });

  await client.close();
  await browser.close();
  browser = await launchHeadlessBrowser({ executable: browserExecutable, profile: path.join(temporary, 'profile-sea'), softwareWebGL: true });
  client = await CDP({ port: browser.port, target: await CDP.New({ port: browser.port }) });
  await client.Page.enable();
  await client.Runtime.enable();
  client.Runtime.exceptionThrown(({ exceptionDetails }) => errors.push(exceptionDetails.exception?.description ?? exceptionDetails.text));
  await open(320, '?sea-loading', '.app-fullscreen-status--sea', 640);
  const seaCanvas = await evaluate(`(() => {
    const canvas = document.querySelector('.char-sea canvas');
    return { cssWidth: canvas.clientWidth, cssHeight: canvas.clientHeight, pixelWidth: canvas.width, pixelHeight: canvas.height };
  })()`);
  assert.deepEqual(seaCanvas, { cssWidth: 320, cssHeight: 640, pixelWidth: 960, pixelHeight: 1920 });
  await new Promise(resolve => setTimeout(resolve, 1250));
  await screenshot('mobile-char-sea-loading');
  samples.push({ screen: 'mobile-char-sea-loading', ...seaCanvas, softwareWebGL: true });

  assert.deepEqual(errors, []);
  writeFileSync('docs/qa/mobile-interface-browser.json', JSON.stringify({
    kind: 'mobile-interface-browser', status: 'passed', samples,
    limitations: ['Chromium with synthetic books and touch input. Native WebViews, system keyboard and physical devices are outside this run.',
      'Cloud removal uses a synthetic confirmation response. No Hosted account or network deletion is used.'],
  }, null, 2) + '\n');
  console.log(`Passed ${samples.length} mobile and desktop browser samples.`);
} finally {
  await closeHeadlessSession({ client, browser, server });
  await removeTemporaryDirectory(temporary);
}
