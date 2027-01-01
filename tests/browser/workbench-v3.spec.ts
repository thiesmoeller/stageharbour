import { readFile, writeFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { STARTER_PART_IDS } from '../../src/shared/parts/starter/index.js';
import { LOCAL_SEED_IDS as seed } from '../../src/client/local/seed.js';
import { expectInstallManifest } from '../helpers/installManifest.js';
import { editorMenu } from '../helpers/editorShell.js';
import { measureWorkbench } from '../helpers/workbenchMetrics.js';

const build = process.env.WORKBENCH_LOCAL_BUILD;
const baseline = process.env.WORKBENCH_BASELINE === '1';
const v3 = `/next/productions/${seed.production}`;
const scene = `${v3}/layouts/${seed.scene}`;
const prefix = process.env.WORKBENCH_STATIC_PREFIX ?? '';
const localUrl = `http://localhost${prefix}/`;
const canvasSelector = '[data-renderer="stage"] canvas';

test.skip(!build, 'Set WORKBENCH_LOCAL_BUILD to a built local demo directory.');

test.beforeEach(async ({ context }) => {
  const mime: Record<string, string> = { '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
  await context.route('http://localhost/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path === `${prefix}/`) {
      await route.fulfill({ path: resolve(build!, 'index.html'), contentType: mime['.html'] });
    } else if (path.startsWith(`${prefix}/assets/`) || path === `${prefix}/stageharbour.webmanifest` || path.startsWith(`${prefix}/icons/`)) {
      await route.fulfill({ path: resolve(build!, path.slice(prefix.length + 1)), contentType: mime[extname(path)] });
    } else await route.abort();
  });
});

async function planPoint(page: Page, x: number, y: number) {
  return page.getByTestId('plan-canvas').evaluate((svg: SVGSVGElement, point) => {
    const at = new DOMPoint(point.x, -point.y).matrixTransform(svg.getScreenCTM()!);
    return { x: at.x, y: at.y };
  }, { x, y });
}

test('the default launch opens the v3 workspace and navigates to a scoped editor', async ({ page }) => {
  test.skip(baseline, 'Requires the v3 build.');
  const shell = page.locator('main.workspace');
  await page.goto(localUrl);
  await expect(shell).toHaveAttribute('data-workbench', 'v3');
  const workspace = page.getByRole('navigation', { name: 'Arbeitsbereiche' });
  await expect(workspace.getByRole('link', { name: 'Produktionen' })).toHaveAttribute('aria-current', 'page');
  await workspace.getByRole('link', { name: 'Spielstätten' }).click();
  await expect(workspace.getByRole('link', { name: 'Spielstätten' })).toHaveAttribute('aria-current', 'page');
  await page.goto(`${localUrl}#${scene}`);
  await expect(page.getByTestId('plan-canvas')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Offene Dokumente' })).toBeVisible();
});

test.describe('English plan tools', () => {
  test.use({ locale: 'en-GB' });

  test('measurement instructions appear without loading Solidcore', async ({ page, context }) => {
    test.skip(baseline, 'Requires the bilingual workbench.');
    const kernelRequests: string[] = [];
    context.on('request', request => {
      if (request.url().includes('solidcore')) kernelRequests.push(request.url());
    });
    await page.goto(`${localUrl}#${scene}`);
    await expect(page.getByTestId('plan-canvas')).toBeVisible();
    await page.getByRole('button', { name: 'Measure between two points', exact: true }).click();
    await expect(page.locator('.status-hint')).toContainText('Choose the first point');
    expect(kernelRequests).toEqual([]);
  });
});

test('narrow workspaces keep material tables, planning tabs and editor controls reachable', async ({ page }) => {
  test.skip(baseline, 'Requires the v3 build.');
  const workspace = page.locator('main.workspace');
  const fits = async () => expect(await workspace.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  for (const width of [375, 768]) {
    await page.setViewportSize({ width, height: 812 });
    await page.goto(localUrl);
    await page.getByText('Materialbedarf', { exact: true }).click();
    await expect(page.locator('.stock-demand table')).toBeVisible();
    await fits();

    await page.goto(localUrl + '#' + v3 + '/planning');
    const tabs = page.getByRole('tab');
    await expect(tabs).toHaveCount(5);
    for (const tab of await tabs.all()) {
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      await fits();
    }

    await page.goto(localUrl + '#' + scene);
    await expect(page.getByTestId('plan-canvas')).toBeVisible();
    await expect(page.getByRole('combobox', { name: 'Sprache' })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: 'Bedienung', exact: true })).toBeInViewport({ ratio: 1 });
    await editorMenu(page, 'Datei').click();
    await expect(page.getByRole('button', { name: 'Ausgabe erstellen', exact: true })).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
  }
});

test('measures the real editor with a selected wall and its inspector', async ({ page }, info) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${localUrl}#${baseline ? `/szenen/${seed.scene}` : scene}`);
  const wall = page.getByTestId(`object-${seed.wall1}`);
  const metrics: Record<string, Awaited<ReturnType<typeof measureWorkbench>>> = {};
  await expect(wall).toBeVisible();
  metrics['default-1440x900'] = await measureWorkbench(page);
  expect(metrics['default-1440x900'].rootScroll).toEqual({ x: 0, y: 0 });
  await wall.locator('polygon').first().click();
  const properties = page.getByRole('button', { name: 'Details · Eigenschaften', exact: true });
  if (await properties.getAttribute('aria-expanded') === 'false') await properties.click();
  await expect(page.locator('#part-x')).toHaveValue('2000');
  if (!baseline) {
    await page.getByRole('button', { name: 'Objekte', exact: true }).click();
    const search = page.getByRole('searchbox', { name: 'Objekte suchen' });
    await expect(search).toBeFocused();
    await search.fill('Wand');
    const objectList = page.getByRole('region', { name: 'Objekte' });
    await objectList.getByRole('button', { name: 'Wand', exact: true }).nth(1).click();
    await expect(page.locator('#part-x')).toHaveValue('3200');
    await objectList.getByRole('button', { name: 'Wand', exact: true }).first().click();
    await expect(page.locator('#part-x')).toHaveValue('2000');
    await search.press('Escape');
    await expect(page.getByRole('button', { name: 'Objekte', exact: true })).toBeFocused();
  }

  async function capture(mode: string, width: number, height: number, minimum: number, chrome: number) {
    await page.setViewportSize({ width, height });
    const key = `${mode}-${width}x${height}`;
    if (mode === 'split') {
      await expect.poll(() => page.locator(canvasSelector).evaluate(canvas => {
        const bounds = canvas.getBoundingClientRect();
        const host = canvas.closest('[data-renderer="stage"]')!.getBoundingClientRect();
        return Math.abs(bounds.width - host.width) < 1 && Math.abs(bounds.height - host.height) < 1;
      })).toBe(true);
    }
    const result = await measureWorkbench(page);
    metrics[key] = result;
    expect(result.rootScroll).toEqual({ x: 0, y: 0 });
    if (!baseline) {
      expect(result.share).toBeGreaterThanOrEqual(minimum);
      expect(result.chromePx).toBeLessThanOrEqual(chrome);
    }
    if (width === 1440) {
      await page.screenshot({ path: info.outputPath(`${key}.png`) });
    }
  }

  for (const [w, h, minimum] of [[1920, 1080, .65], [1440, 900, .55], [1280, 800, .50], [1024, 768, .50]] as const) {
    await capture('normal', w, h, minimum, 112);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Geteilt', exact: true }).click();
  await expect(page.locator(canvasSelector)).toBeVisible();
  for (const [w, h] of [[1440, 900], [1920, 1080]] as const) {
    await capture('split', w, h, w === 1440 ? .52 : .62, 112);
    expect(metrics[`split-${w}x${h}`]!.panes).toHaveLength(2);
    if (!baseline) for (const pane of metrics[`split-${w}x${h}`]!.panes) {
      expect(pane.width).toBeGreaterThanOrEqual(320);
      expect(pane.height).toBeGreaterThanOrEqual(240);
    }
  }
  if (!baseline) {
    const canvas = await page.locator(canvasSelector).elementHandle();
    const plan = page.getByTestId('plan-canvas');
    const svg = await plan.elementHandle();
    const x = page.locator('#part-x');
    await x.fill('2050');
    const maximizeStage = page.getByRole('button', { name: 'Raumsicht maximieren' });
    await maximizeStage.press('Enter');
    const restoreSplit = page.getByRole('button', { name: 'Geteilte Ansicht wiederherstellen' });
    await expect(restoreSplit).toBeFocused();
    await expect(plan).toBeHidden();
    expect(await plan.evaluate((element, before) => element === before, svg)).toBe(true);
    await expect(x).toHaveValue('2050');
    await expect(page.locator('.save-status')).toHaveText('Nicht übernommene Eingaben');
    await page.screenshot({ path: info.outputPath('maximized-stage.png') });
    await restoreSplit.press('Enter');
    await expect(maximizeStage).toBeFocused();
    await expect(plan).toBeVisible();
    const pendingField = await x.elementHandle();
    await editorMenu(page, 'Ansicht').click();
    const dockOnLeft = page.getByRole('checkbox', { name: 'Seitenleiste links andocken' });
    await dockOnLeft.press('Space');
    await expect(dockOnLeft).toBeChecked();
    await expect(dockOnLeft).toBeFocused();
    await dockOnLeft.press('Escape');
    const dock = page.getByRole('region', { name: 'Eigenschaften', exact: true });
    expect(await dock.boundingBox().then(box => box!.x)).toBeLessThan((await plan.boundingBox())!.x);
    expect(await x.evaluate((element, before) => element === before, pendingField)).toBe(true);
    await expect(x).toHaveValue('2050');
    await page.screenshot({ path: info.outputPath('left-dock.png') });
    await editorMenu(page, 'Ansicht').click();
    await dockOnLeft.press('Space');
    await expect(dockOnLeft).not.toBeChecked();
    await dockOnLeft.press('Escape');
    expect(await dock.boundingBox().then(box => box!.x)).toBeGreaterThan((await plan.boundingBox())!.x);
    await editorMenu(page, 'Ansicht').click();
    const sideLibrary = page.getByRole('checkbox', { name: 'Bibliothek links anzeigen' });
    await sideLibrary.press('Space');
    await expect(sideLibrary).toBeChecked();
    await sideLibrary.press('Escape');
    const library = page.getByRole('region', { name: 'Bibliothek', exact: true });
    await expect(library).toBeVisible();
    expect((await library.boundingBox())!.x).toBeLessThan((await plan.boundingBox())!.x);
    expect((await plan.boundingBox())!.x).toBeLessThan((await dock.boundingBox())!.x);
    await page.getByRole('button', { name: 'Objekte', exact: true }).click();
    const tree = page.locator('#workbench-object-list');
    await expect(tree).toBeVisible();
    const libraryBox = (await library.boundingBox())!;
    expect((await tree.boundingBox())!.y).toBeGreaterThanOrEqual(libraryBox.y + libraryBox.height - 1);
    await expect(x).toHaveValue('2050');
    await page.screenshot({ path: info.outputPath('library-tree-inspector.png') });
    await page.getByRole('button', { name: 'Objekte', exact: true }).click();
    await page.getByRole('button', { name: 'Bibliothek schließen' }).press('Enter');
    await expect(library).toBeHidden();
    await expect(dock).toBeVisible();
    expect(await x.evaluate((element, before) => element === before, pendingField)).toBe(true);
    await page.getByRole('button', { name: 'Grundriss maximieren' }).press('Enter');
    await expect(page.locator(canvasSelector)).toBeHidden();
    await page.getByRole('button', { name: 'Geteilte Ansicht wiederherstellen' }).press('Enter');
    expect(await canvas!.evaluate(element => element === document.querySelector('[data-renderer="stage"] canvas'))).toBe(true);
    await page.getByRole('button', { name: 'Verwerfen', exact: true }).click();
    await expect(x).toHaveValue('2000');
    await page.getByRole('button', { name: 'Grundriss', exact: true }).click();
    await expect(page.locator(canvasSelector)).toBeHidden();
    await page.getByRole('button', { name: 'Geteilt', exact: true }).click();
    expect(await canvas!.evaluate(element => element === document.querySelector('[data-renderer="stage"] canvas'))).toBe(true);
    await page.getByRole('button', { name: 'Grundriss', exact: true }).click();
    await editorMenu(page, 'Ansicht').click();
    const focusShortcut = page.getByLabel('Fokusmodus-Tastenkürzel');
    await focusShortcut.selectOption('J');
    await expect(page.getByRole('button', { name: 'Fokusmodus', exact: true })).toHaveAttribute('aria-keyshortcuts', 'Alt+Shift+J');
    await focusShortcut.press('Escape');
    await plan.press('Alt+Shift+F');
    const restoreFocus = page.getByRole('button', { name: 'Fokus beenden' });
    await expect(restoreFocus).toBeHidden();
    await plan.press('Alt+Shift+J');
    await expect(restoreFocus).toBeFocused();
    for (const [w, h, minimum] of [[1920, 1080, .85], [1440, 900, .85], [1280, 800, .82], [1024, 768, .80]] as const) {
      await capture('focus', w, h, minimum, 64);
    }
    await restoreFocus.press('Alt+Shift+J');
    await expect(plan).toBeFocused();
    await expect(page.locator('#part-x')).toHaveValue('2000');

    await page.getByRole('button', { name: 'Umbenennen', exact: true }).click();
    const rename = page.getByRole('dialog', { name: 'Bühnenbild umbenennen' });
    const longName = 'Abendvorstellung mit Bühnenbildumbau für die Wiederaufnahme in der großen Spielstättenhalle';
    await rename.getByLabel('Name des Bühnenbilds').fill(longName);
    await rename.getByRole('button', { name: 'Umbenennen', exact: true }).click();
    await expect(page.getByRole('heading', { name: longName })).toBeVisible();
    const issues = page.getByRole('button', { name: /^Prüfhinweise \(/ });
    await issues.click();
    await expect(page.getByRole('region', { name: 'Prüfhinweise' }).getByRole('combobox', { name: 'Kategorie' })).toBeVisible();
    await page.setViewportSize({ width: 1024, height: 600 });
    await page.evaluate(() => { document.documentElement.style.fontSize = '150%'; });
    await expect(page.locator('.save-status')).toBeInViewport({ ratio: 1 });
    await expect(editorMenu(page, 'Ansicht')).toBeInViewport({ ratio: 1 });
    await expect(plan).toBeInViewport();
    const enlarged = await measureWorkbench(page);
    expect(enlarged.rootScroll).toEqual({ x: 0, y: 0 });
    metrics['long-label-warnings-1024x600-text-150'] = enlarged;
    await page.screenshot({ path: info.outputPath('long-label-warnings.png') });
    await issues.click();
    await page.evaluate(() => document.documentElement.style.removeProperty('font-size'));
    await page.setViewportSize({ width: 390, height: 650 });
    await expect(page.getByTestId('plan-canvas')).toBeInViewport();
    expect((await measureWorkbench(page)).rootScroll).toEqual({ x: 0, y: 0 });
  }
  await writeFile(info.outputPath('metrics.json'), JSON.stringify(metrics, null, 2) + '\n');
});

test('persists the keyboard-adjusted split and resets an invalid layout to the default', async ({ page }) => {
  test.skip(baseline, 'Experimental workflow.');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${localUrl}#${scene}`);
  const views = page.getByRole('toolbar', { name: 'Ansichten' });
  await views.getByRole('button', { name: 'Geteilt' }).click();
  await editorMenu(page, 'Ansicht').click();
  const share = page.getByRole('slider', { name: 'Ansichten aufteilen' });
  const direction = page.getByRole('combobox', { name: 'Anordnung' });
  const dockOnLeft = page.getByRole('checkbox', { name: 'Seitenleiste links andocken' });
  await direction.selectOption('stacked');
  await share.press('End');
  await dockOnLeft.press('Space');
  await expect(share).toHaveValue('70');
  await page.reload();
  await views.getByRole('button', { name: 'Geteilt' }).click();
  await editorMenu(page, 'Ansicht').click();
  await expect(share).toHaveValue('70');
  await expect(direction).toHaveValue('stacked');
  await expect(dockOnLeft).toBeChecked();

  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(key => key.includes('.scene.split'));
    if (!key) throw new Error('No persisted scene split');
    localStorage.setItem(key, JSON.stringify({ version: 1, share: 310, stacked: true }));
  });
  await page.reload();
  await views.getByRole('button', { name: 'Geteilt' }).click();
  await editorMenu(page, 'Ansicht').click();
  await expect(share).toHaveValue('55');
  await expect(direction).toHaveValue('beside');
  await page.getByRole('button', { name: 'Arbeitsbereich zurücksetzen' }).click();
  await expect(views.getByRole('button', { name: 'Grundriss' })).toHaveAttribute('aria-pressed', 'true');
  await editorMenu(page, 'Ansicht').click();
  await expect(dockOnLeft).not.toBeChecked();
});

test('scopes the production URL and saves a wall placement through the local adapter', async ({ page }) => {
  test.skip(baseline, 'Experimental workflow.');
  await page.addInitScript(() => {
    Object.defineProperties(window, {
      showSaveFilePicker: { value: undefined },
      showOpenFilePicker: { value: undefined },
    });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${localUrl}#/next/produktionen`);
  await page.getByRole('button', { name: /^Bühnenbild Beispielproduktion/ }).click();
  await expect(page).toHaveURL(new RegExp(`#${v3}$`));
  await page.getByRole('button', { name: /Bühnenbild 1 Beispielsaal/ }).click();
  await expect(page).toHaveURL(new RegExp(`#${scene}$`));
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`#${v3}$`));
  await expect(page.getByRole('button', { name: /Bühnenbild 1 Beispielsaal/ })).toBeVisible();
  await page.goForward();
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');
  const objects = page.locator('[data-testid^="object-"]');
  await expect(objects).toHaveCount(3);
  const wallTool = page.getByRole('toolbar', { name: 'Werkzeuge' }).locator('.wall-tool-primary').filter({ hasText: 'Wände' });
  const point = await planPoint(page, 5200, 2000);
  await wallTool.click();
  await page.mouse.move(point.x, point.y);
  await expect(page.getByTestId('placement-preview')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('placement-preview')).toHaveCount(0);
  await expect(objects).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Rückgängig', exact: true })).toBeDisabled();

  await page.getByRole('button', { name: 'Bibliothek', exact: true }).click();
  const library = page.getByRole('region', { name: 'Bibliothek', exact: true });
  await library.getByRole('searchbox', { name: 'Bauteile suchen' }).fill('Glattwand');
  await library.getByRole('button', { name: 'Wandelement · Glattwand einsetzen', exact: true }).click();
  const nearConnector = await planPoint(page, 830, 2000);
  await page.mouse.move(nearConnector.x, nearConnector.y);
  await expect(page.getByTestId('placement-preview')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(objects).toHaveCount(4);
  await expect(page.locator('#part-x')).toHaveValue('800');
  const palette = page.getByRole('dialog', { name: 'Befehle' });
  const commandSearch = palette.getByRole('searchbox', { name: 'Befehl suchen' });
  const canvas = page.getByTestId('plan-canvas');
  await canvas.press('Alt+Shift+P');
  await expect(commandSearch).toBeFocused();
  await commandSearch.fill('rückgängig');
  await commandSearch.press('ArrowDown');
  await expect(palette.getByRole('button', { name: /Rückgängig/ })).toBeFocused();
  await page.keyboard.press('Control+z');
  await expect(objects).toHaveCount(4);
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  await expect(canvas).toBeFocused();
  await page.getByRole('button', { name: 'Befehle', exact: true }).click();
  await commandSearch.fill('rückgängig');
  await commandSearch.press('Enter');
  await expect(objects).toHaveCount(3);

  await wallTool.click();
  await page.mouse.move(point.x, point.y);
  await page.keyboard.press('r');
  await expect(page.getByTestId('placement-preview')).toBeVisible();
  await page.mouse.click(point.x, point.y);
  await expect(objects).toHaveCount(4);
  await expect(page.locator('#part-rotation')).toHaveValue('15');
  await page.locator('#part-x').fill('6100');
  await page.locator('#part-x').press('Alt+Shift+P');
  await expect(palette).toBeHidden();
  await page.getByRole('button', { name: 'Befehle', exact: true }).click();
  await commandSearch.fill('speichern');
  await expect(palette.getByRole('button', { name: /Laufende Eingabe zuerst abschließen/ })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  await page.getByRole('button', { name: 'Befehle', exact: true }).click();
  await commandSearch.fill('Bestand öffnen');
  await commandSearch.press('Enter');
  const routeGuard = page.getByRole('dialog', { name: 'Ort wechseln?' });
  await routeGuard.getByRole('button', { name: 'Hier bleiben' }).click();
  await expect(page).toHaveURL(new RegExp(`#${scene}$`));
  await expect(page.locator('#part-x')).toHaveValue('6100');
  await editorMenu(page, 'Ansicht').click();
  await page.getByRole('button', { name: 'Fokusmodus', exact: true }).click();
  await expect(page.locator('.save-status')).toHaveText('Nicht übernommene Eingaben');
  const restoreFocus = page.getByRole('button', { name: 'Fokus beenden' });
  await restoreFocus.press('Alt+Shift+P');
  await expect(commandSearch).toBeFocused();
  await commandSearch.fill('best');
  await page.keyboard.press('Escape');
  await expect(restoreFocus).toBeFocused();
  await restoreFocus.press('Enter');
  await expect(page.locator('#part-x')).toHaveValue('6100');
  await page.getByRole('button', { name: 'Übernehmen', exact: true }).click();
  await expect(page.locator('#part-x')).toHaveValue('6100');
  await page.getByRole('combobox', { name: 'Arbeitsplatz' }).selectOption('Prüfung');
  const issueList = page.getByRole('region', { name: 'Prüfhinweise' });
  await expect(issueList).toBeVisible();
  await expect(page.getByTestId('selection-count')).toHaveText('1 ausgewählt');
  const issueCategory = issueList.getByRole('combobox', { name: 'Kategorie' });
  const stockWarning = issueList.getByRole('button', { name: /noch kein Bestandsstück/ }).first();
  await issueCategory.selectOption('overhead');
  await expect(stockWarning).toBeHidden();
  await issueCategory.selectOption('stock');
  await expect(stockWarning).toBeVisible();
  await page.getByRole('toolbar', { name: 'Ansichten' }).getByRole('button', { name: 'Raumsicht' }).click();
  await stockWarning.click();
  const stage = page.locator('[data-renderer="stage"]');
  await expect(stage).toHaveAttribute('data-frame-selection', 'true');
  await expect(page.getByTestId('plan-canvas')).toBeHidden();
  await page.getByRole('toolbar', { name: 'Ansichten' }).getByRole('button', { name: 'Grundriss' }).click();
  await page.locator('[data-testid^="object-"]').last().locator('polygon').first().click();
  await editorMenu(page, 'Bearbeiten').click();
  await page.getByRole('button', { name: 'Rückgängig', exact: true }).last().click();
  await expect(page.locator('#part-x')).not.toHaveValue('6100');
  await page.getByRole('button', { name: 'Wiederholen', exact: true }).click();
  await expect(page.locator('#part-x')).toHaveValue('6100');
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');
  await page.reload();
  await expect(objects).toHaveCount(4);
  await objects.last().locator('polygon').first().click();
  await expect(page.locator('#part-x')).toHaveValue('6100');
  await expect(page.locator('#part-rotation')).toHaveValue('15');

  await page.getByRole('button', { name: 'Zur Übersicht' }).click();
  const recent = page.getByRole('region', { name: 'Zuletzt bearbeitet' });
  await expect(recent.getByRole('link', { name: 'Bühnenbild 1 · Beispielsaal' })).toHaveAttribute('href', `#${scene}`);
  await page.reload();
  await expect(recent.getByRole('link', { name: 'Bühnenbild 1 · Beispielsaal' })).toBeVisible();
  const localTools = page.getByText('Lokaler Arbeitsbereich', { exact: true });
  await localTools.focus();
  await localTools.press('Enter');
  const saved = page.waitForEvent('download');
  await page.getByRole('button', { name: /Arbeitsbereich speichern/ }).click();
  const backup = await (await saved).path();
  expect(backup).toBeTruthy();
  await page.getByRole('button', { name: 'Auf Beispiel zurücksetzen' }).click();
  await Promise.all([
    page.waitForEvent('load'),
    page.getByRole('dialog').getByRole('button', { name: 'Zurücksetzen' }).click(),
  ]);
  await expect(page.getByRole('button', { name: /Bühnenbild 1 Beispielsaal/ })).toBeVisible();
  await localTools.click();
  await page.getByRole('button', { name: /Arbeitsbereich laden/ }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('dialog').getByRole('button', { name: 'Datei laden' }).click();
  await (await chooser).setFiles(backup!);
  await page.getByRole('button', { name: /Bühnenbild 1 Beispielsaal/ }).click();
  await expect(objects).toHaveCount(4);

  await page.goto(`${localUrl}#${scene.replace(seed.production, seed.venue)}`);
  await expect(page.getByRole('alert')).toContainText('Das Bühnenbild konnte nicht geladen werden.');
  await expect(page.getByTestId('plan-canvas')).toHaveCount(0);
});

test('downloads a vector construction PDF from the static production workspace', async ({ page }) => {
  test.skip(baseline, 'Experimental workflow.');
  await page.setViewportSize({ width: 390, height: 740 });
  await page.goto(`${localUrl}#${v3}/pruefung`);
  await expectInstallManifest(page, prefix);
  await expect(page.getByRole('img', { name: 'Grundriss Bühnenbild 1 · Beispielsaal' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Bestandsbedarf' })).toBeVisible();
  await page.getByRole('link', { name: 'Dokumente', exact: true }).click();
  await page.getByLabel('Papierformat').selectOption('A4');
  await page.getByLabel('Maßstab').selectOption('25');
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 10_000 }),
    page.getByRole('button', { name: 'PDF herunterladen' }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.pdf$/);
  const bytes = await readFile((await download.path())!);
  const pdf = await PDFDocument.load(bytes);
  expect(pdf.getPageCount()).toBeGreaterThan(1);
  expect(pdf.getTitle()).toContain('Bühnenbild 1');
  const { width, height } = pdf.getPage(0).getSize();
  expect(Math.min(width, height)).toBeCloseTo(210 * 72 / 25.4);
  expect(Math.max(width, height)).toBeCloseTo(297 * 72 / 25.4);
  const parsing = getDocument({ data: new Uint8Array(bytes) });
  try {
    const parsed = await parsing.promise;
    const plan = await parsed.getPage(1);
    const content = await plan.getTextContent();
    expect(content.items.map(item => 'str' in item ? item.str : '').join(' ')).toContain('1:25');
    expect((await plan.getOperatorList()).fnArray).toContain(OPS.constructPath);
  } finally {
    await parsing.destroy();
  }
  await expect(page.getByRole('button', { name: 'Konstruktionspaket gestalten' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Spielstättenanpassungen', exact: true }).click();
  await expect(page.getByText(/Für den Vergleich sind zwei Bühnenbilder erforderlich/)).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('link', { name: 'Dokumente', exact: true })).toHaveAttribute('aria-current', 'page');
});

test('previews and downloads a custom construction PDF from the local document studio', async ({ page }) => {
  test.skip(baseline, 'Requires the v3 build.');
  const apiRequests: string[] = [];
  page.on('request', request => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith('/api/')) apiRequests.push(pathname);
  });
  await page.goto(`${localUrl}#${scene}`);
  await editorMenu(page, 'Datei').click();
  await page.getByRole('button', { name: 'Ausgabe erstellen', exact: true }).click();
  const studio = page.getByRole('dialog', { name: 'Dokument erstellen' });
  await studio.getByLabel('Bezeichnung der Fassung').fill('Browserprobe');
  await studio.getByRole('button', { name: 'Druckvorschau', exact: true }).click();
  await expect(studio.getByTitle('PDF-Vorschau')).toHaveAttribute('src', /^blob:/);
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 10_000 }),
    studio.getByRole('button', { name: 'PDF herunterladen', exact: true }).click(),
  ]);
  const pdf = await PDFDocument.load(await readFile((await download.path())!));
  expect(pdf.getTitle()).toBe('Browserprobe');
  expect(apiRequests).toEqual([]);
});

test.describe('crew review with touch input', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 740 } });

  test('phone users can cancel, place, undo and redo with taps alone', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 860 });
    await page.goto(localUrl + '#' + scene);
    const status = page.locator('.workspace-statusbar');
    const history = page.locator('.document-history');
    const undo = history.getByRole('button', { name: 'Rückgängig' });
    const redo = history.getByRole('button', { name: 'Wiederholen' });
    const objects = page.locator('[data-layout-object]');
    const wall = page.locator('.wall-tool-primary').filter({ hasText: 'Wände' });
    await expect(objects).toHaveCount(3);
    await expect(status).not.toContainText(/Strg|Entf|Escape|Enter/);
    await expect(undo).toBeDisabled();
    await wall.tap();
    await expect(status).not.toContainText(/Strg|Entf|Escape|Enter/);
    await status.getByRole('button', { name: '15° drehen' }).tap();
    await expect(status).toContainText('15°');
    await status.getByRole('button', { name: 'Abbrechen' }).tap();
    await expect(undo).toBeDisabled();
    await wall.tap();
    const point = await planPoint(page, 5200, 2000);
    await page.touchscreen.tap(point.x, point.y);
    await expect(objects).toHaveCount(4);
    await undo.tap();
    await expect(objects).toHaveCount(3);
    await redo.tap();
    await expect(objects).toHaveCount(4);
    await page.getByRole('button', { name: 'Befehle', exact: true }).tap();
    await expect(page.getByRole('dialog', { name: 'Befehle' })).toBeVisible();
    await expect(page.locator('.command-results kbd:visible')).toHaveCount(0);
  });

  test('Finish commits a cable or a keep-clear zone as one undoable touch edit', async ({ page }) => {
    for (const [route, tool, selector, count] of [
      [scene, 'Kabel zeichnen', '[data-print-layer="cables"]', 2],
      ['/next/venues/' + seed.venue, 'Freihaltezone zeichnen', '[data-testid^="keep-clear-zone-"]', 3],
    ] as const) {
      await page.goto(localUrl + '#' + route);
      const drawing = page.locator('.dock-grid .plan-canvas > svg');
      await expect(drawing).toBeVisible();
      const items = drawing.locator(selector);
      const before = await items.count();
      await page.getByRole('button', { name: tool, exact: true }).tap();
      const finish = page.locator('.workspace-statusbar').getByRole('button', { name: 'Fertig', exact: true });
      const rect = (await drawing.boundingBox())!;
      for (const [dx, dy] of ([[0, -50], [70, -50], [70, 10]] as const).slice(0, count)) {
        await expect(finish).toBeHidden();
        await page.touchscreen.tap(rect.x + rect.width / 2 + dx, rect.y + rect.height / 2 + dy);
      }
      await finish.tap({ timeout: 5000 });
      await expect(items).toHaveCount(before + 1);
      if (route === scene) {
        const details = page.locator('.panel-rail [data-panel="properties"]');
        await expect(page.locator('.cable-runs-panel')).toBeHidden();
        await details.tap();
        await expect(page.locator('.editor-dock .cable-runs-panel')).toBeVisible();
        await details.tap();
      }
      await page.locator('.document-history').getByRole('button', { name: /rückgängig/i }).tap();
      await expect(items).toHaveCount(before);
    }
  });

  test('all four editable workspaces expose labeled touch history controls', async ({ page }) => {
    const part = '/next/designer/' + STARTER_PART_IDS.table;
    for (const route of [scene, '/next/venues/' + seed.venue, part, 'studio']) {
      const studio = route === 'studio';
      await page.goto(localUrl + '#' + (studio ? scene : route));
      if (route === part) {
        await expect(page.getByTestId('designer-model-status')).toHaveText('Zum Auswählen antippen.');
      }
      if (studio) {
        await editorMenu(page, 'Datei').tap();
        await page.getByRole('button', { name: 'Ausgabe erstellen', exact: true }).tap();
      }
      const buttons = page.locator(studio ? '.studio-history button' : '.document-history button');
      await expect(buttons).toHaveText(['Rückgängig', 'Wiederholen']);
      for (const button of await buttons.all()) {
        await expect(button.locator('span')).toBeVisible();
        await expect(button).toBeInViewport({ ratio: 1 });
        const bounds = (await button.boundingBox())!;
        expect(Math.min(bounds.height, bounds.width)).toBeGreaterThanOrEqual(44);
      }
    }
  });

  test('phone plans open unobstructed even after using the inspector', async ({ page }) => {
    for (const route of [scene, '/next/venues/' + seed.venue]) {
      await page.goto(localUrl + '#' + route);
      const drawing = page.locator('.dock-grid .plan-canvas > svg');
      await expect(drawing).toBeVisible();
      const details = page.locator('.panel-rail [data-panel="properties"]');
      await expect(details).toHaveAttribute('aria-expanded', 'false');
      const toolbar = await page.locator('.plan-zoom').boundingBox();
      expect(toolbar!.height).toBeLessThan(60);
      await details.tap();
      await expect(page.locator('.editor-dock')).toBeVisible();
      await page.reload();
      await expect(details).toHaveAttribute('aria-expanded', 'false');
      await page.setViewportSize({ width: 860, height: 412 });
      await expect(page.locator('.editor-dock')).toBeHidden();
      await page.setViewportSize({ width: 390, height: 740 });
    }
  });

  test('phone 3D view collapses stage toolbar and hides 2D tool rail until opened', async ({ page }) => {
    await page.setViewportSize({ width: 412, height: 915 });
    await page.goto(localUrl + '#' + scene);
    await page.getByRole('button', { name: 'Raumsicht', exact: true }).tap();
    const stageView = page.getByTestId('stage-view');
    await expect(stageView.locator('canvas')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('.scene-editor > .tool-rail')).toBeHidden();
    const toggle = stageView.getByRole('button', { name: '3D-Werkzeuge', exact: true });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const collapsed = await stageView.locator('.stage-toolbar').boundingBox();
    expect(collapsed!.height).toBeLessThan(60);
    await expect(stageView.getByRole('button', { name: 'Publikumssicht', exact: true })).toBeHidden();
    await toggle.tap();
    await expect(stageView.getByRole('button', { name: 'Schließen', exact: true })).toHaveAttribute('aria-expanded', 'true');
    await expect(stageView.getByRole('button', { name: 'Publikumssicht', exact: true })).toBeVisible();
    await expect(stageView.getByRole('button', { name: 'Hohe Renderqualität', exact: true })).toBeVisible();
    await stageView.getByRole('button', { name: 'Schließen', exact: true }).tap();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(stageView.getByRole('button', { name: 'Publikumssicht', exact: true })).toBeHidden();
  });

  test('pinch zooms both editors and crew review without changing the drawing', async ({ page }) => {
    const input = await page.context().newCDPSession(page);
    for (const route of [scene, '/next/venues/' + seed.venue, v3 + '/crew']) {
      await page.goto(localUrl + '#' + route);
      const drawing = page.locator('.dock-grid .plan-canvas > svg, .crew-plan > svg');
      await expect(drawing).toBeInViewport({ ratio: 1 });
      const fitted = await drawing.getAttribute('viewBox');
      const width = () => drawing.evaluate(el => (el as SVGSVGElement).viewBox.baseVal.width);
      const initial = await width();
      const bounds = (await drawing.boundingBox())!;
      const x = Math.round(bounds.x + bounds.width / 2);
      const y = Math.round(bounds.y + bounds.height / 2);
      const fingers = (span: number) => [{ x: x - span, y, id: 1 }, { x: x + span, y, id: 2 }];
      await input.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(35) });
      await input.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(70) });
      await input.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect.poll(width).toBeCloseTo(initial / 2, 0);
      // Check the rendered translation, including the SVG's unused vertical space.
      const offset = () => drawing.evaluate(el => (el as SVGSVGElement).getScreenCTM()!.f);
      const before = await offset();
      await page.mouse.move(x, y - 45);
      await page.mouse.down({ button: 'middle' });
      await page.mouse.move(x, y - 15);
      await page.mouse.up({ button: 'middle' });
      await expect.poll(offset).toBeCloseTo(before + 30, 0);
      await page.getByRole('button', { name: /^(Passend|Spielstätte einpassen)$/ }).tap();
      await expect(drawing).toHaveAttribute('viewBox', fitted!);
      if (route === scene) await expect(page.locator('.save-status')).toHaveText('Gespeichert');
    }
    await page.setViewportSize({ width: 860, height: 412 });
    await expect(page.locator('.crew-plan svg')).toBeInViewport({ ratio: 1 });
  });

  test('opens the crew route by default and offers one viewport with touch-sized review controls', async ({ page }) => {
    test.skip(baseline, 'Experimental workflow.');
    await page.goto(`${localUrl}#/next/produktionen`);
    await page.getByRole('button', { name: /Bühnenbild Beispielproduktion/ }).tap();
    await expect(page).toHaveURL(new RegExp(`#${v3}/crew$`));

    const crew = page.getByRole('region', { name: 'Crew-Ansicht' });
    const plan = crew.getByRole('img', { name: 'Grundriss Bühnenbild 1 · Beispielsaal' });
    const planMode = crew.getByRole('button', { name: 'Grundriss', exact: true });
    const stageMode = crew.getByRole('button', { name: 'Raumsicht', exact: true });
    await expect(plan).toBeVisible();
    const fitted = await plan.getAttribute('viewBox');
    await expect(planMode).toHaveAttribute('aria-pressed', 'true');
    const target = await stageMode.boundingBox();
    expect(target?.height).toBeGreaterThanOrEqual(44);
    await stageMode.tap();
    await expect(crew.locator(canvasSelector)).toBeVisible();
    await expect(plan).toBeHidden();
    await planMode.tap();
    await expect(plan).toBeVisible();
    await expect(crew.locator(canvasSelector)).toBeHidden();

    await crew.getByRole('button', { name: 'Bestand', exact: true }).tap();
    await crew.getByRole('searchbox', { name: 'Etikett oder Bauteil suchen' }).fill('Glattwand');
    await crew.getByRole('button', { name: 'Wand Glattwand' }).first().tap();
    await expect(crew.getByRole('region', { name: 'Bauteildetails' })).toContainText('2.000 / 2.000 mm');
    await crew.getByRole('button', { name: 'Im Grundriss zeigen' }).tap();
    await expect(plan).toBeVisible();
    await expect(plan).not.toHaveAttribute('viewBox', fitted!);
    await crew.getByRole('button', { name: /^Prüfung/ }).tap();
    await expect(crew.getByRole('heading', { name: 'Prüfung', exact: true })).toBeVisible();
    await crew.getByRole('button', { name: 'Dokumente', exact: true }).tap();
    await expect(crew.getByRole('button', { name: 'PDF herunterladen' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await crew.getByRole('link', { name: 'Bühnenbild bearbeiten' }).tap();
    await expect(page).toHaveURL(new RegExp(`#${scene}$`));
    await expect(page.locator('.save-status')).toHaveText('Gespeichert');
    const inspectorToggle = page.getByRole('button', { name: 'Details · Eigenschaften', exact: true });
    if (await inspectorToggle.getAttribute('aria-expanded') === 'false') await inspectorToggle.tap();
    const inspector = page.getByRole('region', { name: 'Eigenschaften', exact: true });
    const pane = await inspector.boundingBox();
    expect(pane?.y).toBeGreaterThan(300);
    await page.getByRole('button', { name: 'Zur Übersicht' }).tap();
    await expect(page).toHaveURL(new RegExp(`#${v3}/crew/${seed.scene}$`));
    await expect(plan).toBeVisible();
  });
});


test('local resource links open the same spatial workbench from the preview deployment', async ({ page }) => {
  test.skip(baseline, 'Experimental workflow.');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${localUrl}#/next/spielstaetten/${seed.venue}`);
  const venue = page.locator('[data-spatial="venue"]');
  await expect(venue.getByRole('heading', { name: 'Beispielsaal', exact: true })).toBeVisible();
  await editorMenu(page, 'Ansicht').click();
  await page.getByRole('button', { name: 'Fokusmodus', exact: true }).click();
  await expect(venue.getByRole('button', { name: 'Fokus beenden' })).toBeFocused();
  await venue.getByRole('button', { name: 'Fokus beenden' }).press('Enter');
  await expect(venue.locator('.save-status')).toHaveText('Spielstättenfassung gespeichert');

  await page.goto(`${localUrl}#/next/bestand/bauteile/${STARTER_PART_IDS.table}`);
  const part = page.locator('[data-spatial="part"]');
  await expect(part.getByTestId('designer-title')).toHaveText('Tisch');
  await expect(part.locator('.designer-canvas canvas')).toBeVisible();
  await part.getByTestId('designer-back').click();
  await expect(page).toHaveURL(/#\/next\/inventory\/parts$/);
  await expect(page.getByTestId('bestand-tab-parts')).toHaveAttribute('aria-selected', 'true');
});

test('switches and closes document tabs through the dirty guard', async ({ page }) => {
  test.skip(baseline, 'Experimental workflow.');
  await page.setViewportSize({ width: 1440, height: 900 });
  const sceneHash = `#${scene}`;
  const venueHash = `#/next/spielstaetten/${seed.venue}`;
  await page.goto(`${localUrl}${sceneHash}`);
  const tabs = page.getByRole('navigation', { name: 'Offene Dokumente' });
  const stageTab = tabs.getByRole('button', { name: /^Bühnenbild 1 Bühnenbild/ });
  const venueTab = tabs.getByRole('button', { name: /^Beispielsaal Spielstätte/ });
  await expect(stageTab).toHaveAttribute('aria-current', 'page');
  await page.evaluate(hash => { window.location.hash = hash; }, venueHash);
  await expect(venueTab).toHaveAttribute('aria-current', 'page');
  await expect(page.getByTestId('plan-canvas')).toHaveCount(0);

  await stageTab.press('Enter');
  await expect(page).toHaveURL(new RegExp(`${sceneHash}$`));
  await expect(page.getByTestId('plan-canvas')).toBeVisible();
  await expect(stageTab).toHaveCount(1);

  await page.getByTestId(`object-${seed.wall1}`).locator('polygon').first().click();
  const x = page.locator('#part-x');
  await x.fill('2100');
  await expect(stageTab).toContainText('Ungespeichert');
  const pendingClose = page.waitForEvent('dialog', { timeout: 5000 });
  await page.close({ runBeforeUnload: true });
  const closeWarning = await pendingClose;
  expect(closeWarning.type()).toBe('beforeunload');
  await closeWarning.dismiss();
  await expect(x).toHaveValue('2100');
  const confirm = page.getByRole('dialog', { name: 'Ort wechseln?' });
  await page.goBack();
  await confirm.getByRole('button', { name: 'Hier bleiben' }).click();
  await expect(page).toHaveURL(new RegExp(`${sceneHash}$`));
  await expect(x).toHaveValue('2100');
  await venueTab.press('Enter');
  await confirm.getByRole('button', { name: 'Hier bleiben' }).click();
  await expect(x).toHaveValue('2100');
  await expect(page).toHaveURL(new RegExp(`${sceneHash}$`));

  const closeStage = tabs.getByRole('button', { name: 'Bühnenbild 1 schließen' });
  await closeStage.click();
  await confirm.getByRole('button', { name: 'Hier bleiben' }).click();
  await expect(closeStage).toBeVisible();
  await closeStage.click();
  await confirm.getByRole('button', { name: 'Verwerfen und wechseln' }).click();
  await expect(venueTab).toHaveAttribute('aria-current', 'page');
  await expect(venueTab).toBeFocused();
  await expect(stageTab).toHaveCount(0);

  await page.goBack();
  await expect(stageTab).toHaveAttribute('aria-current', 'page');
  await page.getByTestId(`object-${seed.wall1}`).locator('polygon').first().click();
  await expect(x).toHaveValue('2000');
  await page.goForward();
  await expect(venueTab).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(stageTab).toHaveAttribute('aria-current', 'page');

  await page.evaluate(hash => { window.location.hash = hash; }, `#/next/designer/${STARTER_PART_IDS.table}`);
  await expect(tabs.getByRole('button', { name: 'Tisch Bauteil' })).toHaveAttribute('aria-current', 'page');
  const modelCanvas = page.locator('.designer-canvas canvas');
  const firstModelCanvas = await modelCanvas.elementHandle();
  await page.evaluate(hash => { window.location.hash = hash; }, `#/next/bestand/bauteile/${STARTER_PART_IDS.table}`);
  await expect(tabs.getByRole('button', { name: 'Tisch Bauteil' })).toHaveCount(1);
  await expect(tabs.getByRole('button', { name: 'Tisch Bauteil' })).toHaveAttribute('aria-current', 'page');
  expect(await modelCanvas.evaluate((canvas, first) => canvas === first, firstModelCanvas)).toBe(true);

  const commandButton = page.getByRole('button', { name: 'Befehle', exact: true });
  const palette = page.getByRole('dialog', { name: 'Befehle' });
  const search = palette.getByRole('searchbox', { name: 'Befehl suchen' });
  await commandButton.click();
  await search.fill('Vorheriges Dokument');
  await search.press('Enter');
  await expect(stageTab).toHaveAttribute('aria-current', 'page');
  await commandButton.click();
  await search.fill('Dokument schließen · Tisch');
  await search.press('Enter');
  await expect(tabs.getByRole('button', { name: 'Tisch Bauteil' })).toHaveCount(0);
  await expect(stageTab).toHaveAttribute('aria-current', 'page');
});

test('previews partial stock fit, applies once, and can clear the selected assignments', async ({ page }) => {
  test.skip(baseline, 'Experimental workflow.');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${localUrl}#/next/bestand`);
  for (const [label, variant] of [['G-11', 'plain'], ['G-12', 'plain'], ['T-11', 'doorLeft']] as const) {
    const form = page.locator('form').filter({ has: page.getByLabel('Etikett') });
    await form.getByLabel('Etikett').fill(label);
    await form.getByLabel('Bauteil', { exact: true }).selectOption({ label: 'Wandelement' });
    await form.getByLabel('Variante', { exact: true }).selectOption(variant);
    await form.getByRole('button', { name: 'Bestandsstück anlegen' }).click();
    await expect(page.getByRole('row').filter({ hasText: label })).toBeVisible();
  }
  await page.evaluate(hash => { window.location.hash = hash; }, `#${scene}`);
  const workspace = page.getByRole('combobox', { name: 'Arbeitsplatz' });
  await workspace.selectOption('Bestand');
  await page.getByRole('button', { name: 'Objekte', exact: true }).click();
  const objects = page.getByRole('region', { name: 'Objekte' });
  await objects.getByRole('checkbox', { name: 'Mehrfachauswahl' }).press('Space');
  for (const wall of await objects.getByRole('button', { name: 'Wand', exact: true }).all()) {
    await wall.press('Enter');
  }
  await expect(page.getByTestId('selection-count')).toHaveText('3 ausgewählt');
  const batch = page.getByRole('region', { name: 'Bestand zuordnen' });
  const review = batch.getByRole('button', { name: 'Zuordnungen prüfen' });
  const apply = batch.getByRole('button', { name: 'Änderungen übernehmen' });
  const status = page.locator('.save-status');
  const undo = page.getByRole('button', { name: 'Rückgängig', exact: true });
  await review.press('Enter');
  await expect(batch).toContainText('G-11 zuordnen');
  await expect(batch).toContainText('G-12 zuordnen');
  await expect(batch).toContainText('Nicht genug freie, passende Bestandsstücke');
  await expect(batch).not.toContainText('T-11');
  await expect(status).toHaveText('Gespeichert');
  await expect(undo).toBeDisabled();
  await apply.press('Escape');
  await expect(apply).toHaveCount(0);
  await expect(review).toBeFocused();

  await review.press('Enter');
  await apply.press('Enter');
  const demand = batch.locator('details');
  await demand.locator('summary').click();
  await expect(demand).toContainText('3 benötigt · 2 zugeordnet · 2 verfügbar');
  await undo.click();
  await expect(demand).toContainText('3 benötigt · 0 zugeordnet · 2 verfügbar');
  await expect(undo).toBeDisabled();
  await page.getByRole('button', { name: 'Wiederholen', exact: true }).click();
  await expect(demand).toContainText('3 benötigt · 2 zugeordnet · 2 verfügbar');
  await expect(status).toHaveText('Gespeichert');

  await batch.getByRole('radio', { name: 'Zuordnungen lösen' }).check();
  await review.press('Enter');
  await expect(batch).toContainText('2 von 3 Bauteilen werden geändert');
  await apply.press('Enter');
  await expect(demand).toContainText('3 benötigt · 0 zugeordnet · 2 verfügbar');
  await expect(status).toHaveText('Gespeichert');
  await page.reload();
  await workspace.selectOption('Bestand');
  await demand.locator('summary').click();
  await expect(demand).toContainText('3 benötigt · 0 zugeordnet · 2 verfügbar');
});

test('shows exact Variante geometry and uses the same preview for dropping a catalogue choice', async ({ page }, info) => {
  test.skip(baseline, 'Experimental workflow.');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${localUrl}#${scene}`);
  const library = page.getByRole('region', { name: 'Bibliothek', exact: true });
  const canvas = page.getByTestId('plan-canvas');
  const catalogueThumbnails = page.locator('.catalogue-thumbnail');
  await expect(canvas).toBeVisible();
  await expect(catalogueThumbnails).toHaveCount(0);
  await page.getByRole('button', { name: 'Bibliothek', exact: true }).click();
  await expect.poll(() => catalogueThumbnails.count()).toBeGreaterThan(0);
  expect(await catalogueThumbnails.count()).toBeLessThan(await library.locator('.catalogue-card').count());
  await expect(page.locator(canvasSelector)).toHaveCount(0);

  const search = library.getByRole('searchbox', { name: 'Bauteile suchen' });
  await search.fill('wände glattwand');
  const wall = library.getByRole('listitem').filter({ hasText: 'Glattwand' });
  await expect(wall).toContainText('1.200 × 33 × 2.400 mm');
  await expect(wall).toContainText('0 passende Bestandsstücke frei');
  await expect(wall).toContainText('Revision 3');
  await expect(wall.locator('canvas')).toHaveAttribute('data-drawn', 'true');
  await search.fill('bühnenelement');
  const wide = library.getByRole('listitem').filter({ hasText: 'Bühnenelement · 2 × 1 m' });
  const square = library.getByRole('listitem').filter({ hasText: 'Bühnenelement · 1 × 1 m' });
  await expect(wide).toContainText('2.000 × 1.000 × 600 mm');
  await expect(square).toContainText('1.000 × 1.000 × 600 mm');
  await expect(wide.locator('canvas')).toHaveAttribute('data-drawn', 'true');
  await expect(square.locator('canvas')).toHaveAttribute('data-drawn', 'true');
  const wideImage = await wide.locator('canvas').evaluate((element: HTMLCanvasElement) => element.toDataURL());
  expect(await square.locator('canvas').evaluate((element: HTMLCanvasElement) => element.toDataURL())).not.toBe(wideImage);
  await page.screenshot({ path: info.outputPath('catalogue.png') });

  const insert = wide.getByRole('button', { name: 'Bühnenelement · 2 × 1 m einsetzen' });
  const objects = page.locator('[data-testid^="object-"]');
  const preview = page.getByTestId('placement-preview');
  async function dragToPlan() {
    await insert.scrollIntoViewIfNeeded();
    const source = (await insert.boundingBox())!;
    const to = await planPoint(page, 6000, 3600);
    await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 12 });
    await page.mouse.move(to.x + 1, to.y);
    await expect(preview).toBeVisible();
  }
  await dragToPlan();
  await page.mouse.move(160, 12);
  await page.mouse.up();
  await expect(preview).toHaveCount(0);
  await expect(objects).toHaveCount(3);

  await dragToPlan();
  await page.mouse.up();
  await expect(preview).toHaveCount(0);
  await expect(objects).toHaveCount(4);
  await expect(page.locator('#part-variant')).toHaveValue('2x1');
  await page.getByRole('button', { name: 'Rückgängig', exact: true }).click();
  await expect(objects).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Rückgängig', exact: true })).toBeDisabled();
});

test('restores acknowledged undo history, selection and both viewport views after a tab switch', async ({ page }) => {
  test.skip(baseline, 'Experimental workflow.');
  await page.addInitScript(() => {
    const contexts: (WebGLRenderingContext | WebGL2RenderingContext)[] = [];
    window.__webglContexts = contexts;
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
      const context = (getContext as (type: string, ...args: unknown[]) => RenderingContext | null).call(this, type, ...args);
      if ((context instanceof WebGLRenderingContext || context instanceof WebGL2RenderingContext) && !contexts.includes(context)) {
        contexts.push(context);
      }
      return context;
    } as typeof HTMLCanvasElement.prototype.getContext;
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${localUrl}#${scene}`);
  const tabs = page.getByRole('navigation', { name: 'Offene Dokumente' });
  const sceneTab = tabs.getByRole('button', { name: /^Bühnenbild 1 Bühnenbild/ });
  const venueTab = tabs.getByRole('button', { name: /^Beispielsaal Spielstätte/ });
  await page.getByTestId(`object-${seed.wall1}`).locator('polygon').first().click();
  const x = page.locator('#part-x');
  await x.fill('2100');
  await page.getByRole('button', { name: 'Übernehmen', exact: true }).click();
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');
  await page.getByRole('button', { name: 'Geteilt', exact: true }).click();
  await page.getByRole('button', { name: 'Vergrößern', exact: true }).click();
  const plan = page.getByTestId('plan-canvas');
  const viewBox = await plan.getAttribute('viewBox');
  await page.getByRole('button', { name: 'Von oben', exact: true }).click();
  const stageCanvas = page.locator(canvasSelector);
  await expect(stageCanvas).toBeVisible();
  async function stablePicture() {
    let last: Buffer | undefined;
    await expect.poll(async () => {
      const current = await stageCanvas.screenshot({ animations: 'disabled' });
      const stable = last?.equals(current) ?? false;
      last = current;
      return stable;
    }).toBe(true);
    return last!;
  }
  const before = await stablePicture();
  await stageCanvas.hover();
  await page.mouse.wheel(0, -350);
  await expect.poll(async () => (await stageCanvas.screenshot({ animations: 'disabled' })).equals(before)).toBe(false);
  await page.mouse.move(900, 12);
  const zoomed = await stablePicture();

  await page.evaluate(hash => { window.location.hash = hash; }, `#/next/spielstaetten/${seed.venue}`);
  await expect(venueTab).toHaveAttribute('aria-current', 'page');
  await expect.poll(() => page.evaluate(() => (window.__webglContexts ?? []).filter(context => !context.isContextLost()).length)).toBe(0);
  const venue = page.locator('[data-spatial="venue"]');
  await venue.getByRole('button', { name: 'Vergrößern', exact: true }).click();
  const venuePlan = venue.getByRole('img', { name: 'Umriss der Spielstätte' });
  const venueBox = await venuePlan.getAttribute('viewBox');
  await sceneTab.click();
  await expect(sceneTab).toHaveAttribute('aria-current', 'page');
  await expect(plan).toHaveAttribute('viewBox', viewBox!);
  await expect(x).toHaveValue('2100');
  await expect(page.getByRole('button', { name: 'Von oben', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await stageCanvas.screenshot({ animations: 'disabled' })).equals(zoomed)).toBe(true);
  await page.getByRole('button', { name: 'Rückgängig', exact: true }).click();
  await expect(x).toHaveValue('2000');
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');
  await venueTab.click();
  await expect(venuePlan).toHaveAttribute('viewBox', venueBox!);

  await tabs.getByRole('button', { name: 'Bühnenbild 1 schließen' }).click();
  await page.evaluate(hash => { window.location.hash = hash; }, `#${scene}`);
  await expect(sceneTab).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('button', { name: 'Grundriss', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Wiederholen', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Raumsicht', exact: true }).click();
  await expect(stageCanvas).toBeVisible();
  const liveContextCount = () => page.evaluate(() => (window.__webglContexts ?? []).filter(context => !context.isContextLost()).length);
  await expect.poll(liveContextCount).toBeGreaterThan(0);
  await tabs.getByRole('button', { name: 'Bühnenbild 1 schließen' }).click();
  await expect(venueTab).toHaveAttribute('aria-current', 'page');
  await expect(stageCanvas).toHaveCount(0);
  await expect.poll(liveContextCount).toBe(0);
});

test('shares selection commands across the context menu, keyboard and palette', async ({ page }, info) => {
  test.skip(baseline, 'Experimental workflow.');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${localUrl}#${scene}`);
  const canvas = page.getByTestId('plan-canvas');
  const first = page.getByTestId(`object-${seed.wall1}`);
  const second = page.getByTestId(`object-${seed.wall2}`);
  const context = page.getByRole('menu', { name: 'Bühnenbild-Aktionen' });
  await first.locator('polygon').first().click({ button: 'right' });
  await expect(context.getByRole('menuitem', { name: 'Eigenschaften anzeigen' })).toBeFocused();
  await page.screenshot({ path: info.outputPath('scene-context-menu.png') });
  await expect(page.locator('#part-x')).toHaveValue('2000');
  await page.keyboard.press('Escape');
  await expect(context).toBeHidden();
  await expect(canvas).toBeFocused();
  await expect(page.getByTestId('selection-count')).toHaveText('1 ausgewählt');

  await canvas.press('F2');
  const rename = page.getByRole('dialog', { name: 'Bauteil umbenennen' });
  await rename.getByRole('textbox', { name: 'Bezeichnung' }).fill('Seitliche Wand');
  await rename.getByRole('button', { name: 'Umbenennen' }).click();
  await expect(first).toHaveAttribute('aria-label', 'Seitliche Wand');
  await expect(page.locator('#part-label')).toHaveValue('Seitliche Wand');

  const x = page.locator('#part-x');
  await x.fill('2100');
  await expect(page.locator('.save-status')).toHaveText('Nicht übernommene Eingaben');
  await x.press('F2');
  await expect(rename).toHaveCount(0);
  await second.locator('polygon').first().click();
  await expect(x).toHaveValue('2100');
  await expect(page.getByRole('button', { name: 'Aktionen', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Verwerfen', exact: true }).click();

  await canvas.press('Shift+F10');
  await expect(context).toBeVisible();
  await page.keyboard.press('End');
  await expect(context.getByRole('menuitem', { name: 'Löschen', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(context).toBeHidden();
  await expect(first).toHaveCount(0);
  await canvas.press('Control+z');
  await expect(first).toHaveAttribute('aria-label', 'Seitliche Wand');

  await page.getByRole('button', { name: 'Befehle', exact: true }).click();
  const palette = page.getByRole('dialog', { name: 'Befehle' });
  await palette.getByRole('searchbox', { name: 'Befehl suchen' }).fill('rückgängig');
  await palette.getByRole('button', { name: /Rückgängig/ }).click();
  await expect(first).toHaveAttribute('aria-label', 'Wand');
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');
});

test('places, inspects, undoes and saves a wall using the keyboard', async ({ page }) => {
  test.skip(baseline, 'Requires the v3 build.');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${localUrl}#${scene}`);
  const tool = page.getByRole('button', { name: 'Wände · Wandelement · Glattwand einsetzen', exact: true });
  const plan = page.getByTestId('plan-canvas');
  const preview = page.getByTestId('placement-preview');
  const objects = page.locator('[data-testid^="object-"]');
  await page.getByRole('checkbox', { name: 'Einrasten' }).press('Space');
  await tool.press('Enter');
  await expect(plan).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Shift+ArrowUp');
  await page.keyboard.press('r');
  await expect(preview).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(objects).toHaveCount(4);
  const x = page.getByLabel('X (mm)', { exact: true });
  await expect(x).toHaveValue('4100');
  await expect(page.getByLabel('Y (mm)', { exact: true })).toHaveValue('3500');
  await expect(page.locator('#part-rotation')).toHaveValue('15');
  await x.press('Control+a');
  await page.keyboard.type('4250');
  await page.getByRole('button', { name: 'Übernehmen', exact: true }).press('Enter');
  await expect(x).toHaveValue('4250');
  await plan.press('Control+z');
  await expect(x).toHaveValue('4100');
  await plan.press('Control+Shift+z');
  await expect(x).toHaveValue('4250');
  await plan.press('Control+s');
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');
});


test('local edits from two open windows preserve both scenes in IndexedDB', async ({ context, page }) => {
  test.skip(baseline, 'Requires the v3 build.');
  const other = await context.newPage();
  await Promise.all([page.goto(`${localUrl}#${scene}`), other.goto(`${localUrl}#${v3}`)]);
  const objects = page.locator('[data-testid^="object-"]');
  await expect(objects).toHaveCount(3);
  const production = other.getByRole('region', { name: 'Produktion Beispielproduktion' });
  await production.getByRole('button', { name: 'Neues Bühnenbild', exact: true }).click();
  await other.getByLabel('Bühnenbild', { exact: true }).fill('Parallelprobe');
  await other.getByRole('button', { name: 'Bühnenbild anlegen', exact: true }).click();
  const addedScene = production.getByRole('button', { name: /Parallelprobe/ });
  await expect(addedScene).toBeVisible();

  const point = await planPoint(page, 5200, 2000);
  await page.getByRole('toolbar', { name: 'Werkzeuge' }).locator('.wall-tool-primary').filter({ hasText: 'Wände' }).click();
  await page.mouse.click(point.x, point.y);
  await expect(objects).toHaveCount(4);
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');
  await other.reload();
  await expect(addedScene).toBeVisible();
  await page.reload();
  await expect(objects).toHaveCount(4);
});

test('palette task and viewport commands share toolbar state without losing inspector edits', async ({ page }) => {
  test.skip(baseline, 'Requires the v3 build.');
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${localUrl}#${scene}`);
  const wall = page.getByTestId(`object-${seed.wall1}`);
  await wall.locator('polygon').first().click();
  const x = page.locator('#part-x');
  await x.fill('2100');
  const palette = page.getByRole('dialog', { name: 'Befehle' });
  const search = palette.getByRole('searchbox');
  async function find(command: string) {
    await page.getByRole('button', { name: 'Befehle', exact: true }).click();
    await search.fill(command);
  }
  await find('Bestand zuordnen');
  await expect(palette.getByRole('button', { name: /Bestand zuordnen.*Offene Eigenschaften/ })).toBeDisabled();
  await search.fill('Arbeitsplatz Licht');
  await search.press('Enter');
  await expect(page.getByRole('combobox', { name: 'Arbeitsplatz' })).toHaveValue('Licht');
  await expect(page.locator('.save-status')).toHaveText('Nicht übernommene Eingaben');
  await find('Arbeitsplatz Bühnenbild');
  await search.press('Enter');
  await expect(x).toBeVisible();
  await expect(x).toHaveValue('2100');
  await find('Ansicht Geteilt');
  await search.press('Enter');
  const split = page.getByRole('toolbar', { name: 'Ansichten' }).getByRole('button', { name: 'Geteilt' });
  await expect(split).toHaveAttribute('aria-pressed', 'true');
  await expect(x).toHaveValue('2100');
  await page.setViewportSize({ width: 670, height: 740 });
  await find('Ansicht Geteilt');
  await expect(palette.getByRole('button', { name: /Geteilt.*Nicht genug Platz/ })).toBeDisabled();
});

test.describe('English fallback and German preference', () => {
  test.use({ locale: 'fr-FR' });

  test('localizes Designer starter names and gives copies names in the chosen language', async ({ page }) => {
    test.skip(baseline, 'Requires the bilingual workbench.');
    await page.goto(`${localUrl}#/next/designer`);
    const starters = page.getByTestId('designer-starters');
    await expect(starters.getByRole('button', { name: 'Create a copy of Table', exact: true })).toBeVisible();
    const library = page.getByTestId('designer-part-list');
    await page.getByRole('searchbox', { name: 'Search parts' }).fill('Table');
    await expect(library.getByRole('button', { name: /^Table Furniture/ })).toHaveCount(1);
    await library.getByRole('button', { name: /^Table Furniture/ }).click();
    await expect(page.getByTestId('designer-title')).toHaveText('Table');
    await expect(page.getByTestId('part-category')).toHaveValue('Furniture');
    await page.getByRole('combobox', { name: 'Language' }).selectOption('de');
    await expect(page.getByTestId('designer-title')).toHaveText('Tisch');
    await page.getByRole('combobox', { name: 'Sprache' }).selectOption('en');
    await page.getByTestId('designer-back').click();
    await starters.getByRole('button', { name: 'Create a copy of Table', exact: true }).click();
    await expect(page.getByTestId('designer-title')).toHaveText('Table Copy');
    await page.reload();
    await expect(page.getByTestId('designer-title')).toHaveText('Table Copy');
    await page.getByRole('combobox', { name: 'Language' }).selectOption('de');
    await expect(page.getByTestId('designer-title')).toHaveText('Table Copy');
  });

  test('changes the UI language without changing document identity or losing input', async ({ page }) => {
    test.skip(baseline, 'Requires the bilingual workbench.');
    await page.goto(localUrl);
    const language = page.getByRole('combobox', { name: 'Language' });
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.getByRole('navigation', { name: 'Workspaces' }).getByRole('link', { name: 'Productions' })).toBeVisible();

    await page.goto(`${localUrl}#${scene}`);
    const url = page.url();
    const views = page.getByRole('toolbar', { name: 'Views' });
    await views.getByRole('button', { name: '3D view', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Audience view', exact: true })).toBeVisible();
    await views.getByRole('button', { name: 'Floor plan', exact: true }).click();
    await page.getByTestId(`object-${seed.wall1}`).locator('polygon').first().click();
    const x = page.locator('#part-x');
    await x.fill('2100');
    await expect(page.locator('.save-status')).toHaveText('Unapplied input');
    await language.selectOption('de');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.locator('.save-status')).toHaveText('Nicht übernommene Eingaben');
    await expect(x).toHaveValue('2100');
    await expect(page).toHaveURL(url);
    await page.getByRole('button', { name: 'Verwerfen', exact: true }).click();
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.getByRole('combobox', { name: 'Sprache' })).toHaveValue('de');
  });
});

test('Theaterkasse demo tracks contributions, independent review and reimbursement without storage', async ({ page }) => {
  const calls: string[] = [];
  page.on('request', request => { if (request.url().includes('/api/finance')) calls.push(request.url()); });
  await page.goto(localUrl);
  await page.getByRole('link', { name: 'Theaterkasse' }).click();
  const panel = page.locator('.treasury');
  const totals = panel.locator('.treasury-totals strong');
  await expect(totals.first()).toHaveText('247,50 €');
  await expect(panel.getByRole('progressbar')).toHaveAttribute('max', '90000');
  await page.getByLabel('Betrag (€)').fill('22,50');
  await panel.getByRole('button', { name: 'Zahlung erfassen' }).click();
  await expect(totals.first()).toHaveText('270,00 €');
  await expect(panel.getByRole('button', { name: /Cleo · Apr.*15,00.*15,00/ })).toHaveAttribute('data-state', 'paid');
  await panel.getByRole('button', { name: 'Auslagen' }).click();
  await page.getByLabel('Prüfperson simulieren').selectOption('ben');
  await expect(panel.getByText('Andere Prüfperson wählen')).toBeVisible();
  await page.getByLabel('Prüfperson simulieren').selectOption('ada');
  await panel.getByRole('button', { name: 'Freigeben' }).click();
  await expect(totals.last()).toHaveText('84,32 €');
  await expect(totals.first()).toHaveText('270,00 €');
  await panel.getByRole('button', { name: 'Erstattung erfassen' }).click();
  await expect(totals.first()).toHaveText('185,68 €');
  await expect(totals.nth(2)).toHaveText('84,32 €');
  await expect(totals.last()).toHaveText('0,00 €');
  await page.reload();
  await expect(totals.first()).toHaveText('247,50 €');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await panel.getByRole('button', { name: 'Leer starten' }).click();
  await expect(totals.first()).toHaveText('0,00 €');
  await panel.getByRole('button', { name: 'Mitglieder' }).click();
  const ada = panel.locator('form').first();
  await ada.getByLabel('Von').selectOption('2027-03');
  await ada.getByRole('button', { name: 'Übernehmen' }).click();
  await panel.getByRole('button', { name: 'Depotbeiträge' }).click();
  await expect(panel.getByRole('progressbar')).toHaveAttribute('max', '87000');
  await panel.getByRole('combobox', { name: 'Mitglied' }).selectOption('ada');
  await expect(panel.getByRole('button', { name: 'Zahlung erfassen' })).toBeDisabled();
  await panel.getByLabel('Ab Monat').selectOption('2027-03');
  await panel.getByLabel('Betrag (€)').fill('151');
  await panel.getByRole('button', { name: 'Zahlung erfassen' }).click();
  await expect(panel.getByRole('alert')).toBeVisible();
  await expect(totals.first()).toHaveText('0,00 €');
  expect(calls).toEqual([]);
});

test('production planning forecasts February and June, and snapshots venue terms', async ({ page }) => {
  await page.goto(localUrl + '#' + v3);
  await page.getByRole('link', { name: 'Produktionsplanung' }).click();
  const sticky = page.locator('.production-plan-summary-kpis');
  await expect(sticky).toContainText('499,00');
  await page.getByLabel('Gastspieloptionen einrechnen').check();
  await expect(sticky).toContainText('1.114,00');

  await page.getByRole('tab', { name: /Konditions-Vorlagen/ }).click();
  const template = page.locator('details').filter({ has: page.locator('summary', { hasText: 'Saal A · Miete und Kartenanteil' }) });
  await template.locator('summary').click();
  await template.getByLabel('Spielstättenmiete (€)').fill('600');
  await template.getByLabel('Spielstättenmiete (€)').press('Tab');
  await expect(sticky).toContainText('1.114,00');

  await page.getByRole('tab', { name: /Spielstätten & Transport/ }).click();
  const booking = page.locator('.production-plan-venue-card', { hasText: 'Februar · Saal A' });
  await booking.getByRole('button', { name: 'Bearbeiten' }).click();
  await booking.getByRole('combobox', { name: 'Vorlage für Spielstättenkonditionen' }).selectOption({ label: 'Saal A · Miete und Kartenanteil' });
  await booking.getByRole('button', { name: 'Konditionen ins Gastspiel übernehmen' }).click();
  await expect(sticky).toContainText('834,00');
  await booking.getByLabel('Miettage', { exact: true }).fill('2');
  await booking.getByLabel('Gebühr pro verkaufter Karte (€)').fill('0,50');
  await expect(sticky).toContainText('164,00');

  await page.getByRole('tab', { name: /Checkliste/ }).click();
  await expect(page.getByRole('tabpanel')).toContainText('Kostümwechsel proben');
  await expect(page.getByRole('tabpanel').getByRole('checkbox')).toHaveCount(0);
  await expect(page.getByRole('progressbar', { name: 'Künstlerische Vorbereitung' })).toHaveAttribute('value', '1');
  await expect(page.getByRole('link', { name: 'Übernahme prüfen' })).toBeVisible();
});

test('production planning supports multi-tier ticket pricing and Theaterkasse actuals reconciliation', async ({ page }) => {
  await page.goto(localUrl + '#' + v3);
  await page.getByRole('link', { name: 'Produktionsplanung' }).click();
  const sticky = page.locator('.production-plan-summary-kpis');
  await expect(sticky).toContainText('499,00');

  const booking = page.locator('.production-plan-venue-card', { hasText: 'Februar · Saal A' });
  await booking.getByRole('button', { name: 'Bearbeiten' }).click();
  const perf1 = booking.locator('fieldset', { hasText: 'Vorstellung 1' });
  await perf1.getByRole('button', { name: 'Preiskategorie hinzufügen' }).click();
  // First tier keeps 65 @ 16 €; add 20 reduced tickets @ 10 € -> +200 € gross, -15% venue share (30 €) -> +170 € -> 669,00 €
  await perf1.getByLabel('Verkaufte Karten').nth(1).fill('20');
  await perf1.getByLabel('Preis (€)').nth(1).fill('10');
  await expect(sticky).toContainText('669,00');

  // Record Theaterkasse actuals: +2.100 € income for Februar · Saal A and -800 € shared expense -> Actual result 1.300,00 €, Variance +631,00 €
  await page.getByRole('tab', { name: /Finanzen & Ist/ }).click();
  const forecast = page.locator('.production-plan-totals');
  await expect(forecast).toContainText('669,00');
  const actuals = page.locator('section.production-plan-card').filter({ hasText: 'Abgleich Theaterkasse (Ist-Buchungen)' });
  await actuals.getByRole('button', { name: 'Ist-Buchung hinzufügen' }).click();
  await actuals.getByLabel('Art').first().selectOption('income');
  await actuals.getByLabel('Zuordnung').first().selectOption({ label: 'Februar · Saal A' });
  await actuals.getByLabel('Beschreibung').first().fill('Abendkasse Februar');
  await actuals.getByLabel('Betrag (€)').first().fill('2100');
  await actuals.getByLabel('Journal-Ref.').first().fill('J-2027-014');

  await actuals.getByRole('button', { name: 'Ist-Buchung hinzufügen' }).click();
  await actuals.getByLabel('Beschreibung').nth(1).fill('Bühnenbau Ist');
  await actuals.getByLabel('Betrag (€)').nth(1).fill('800');

  await expect(forecast).toContainText('1.300,00');
  await expect(forecast).toContainText('+631,00');
  await expect(sticky).toContainText('1.300,00');
  await expect(sticky).toContainText('+631,00');
});

test('booked venues overview summarizes conditions, truck rentals and transport costs', async ({ page }) => {
  await page.goto(localUrl + '#' + v3);
  await page.getByRole('link', { name: 'Produktionsplanung' }).click();
  const overview = page.getByRole('article', { name: 'Gebuchte Spielstätten, Konditionen & Transport' });
  await expect(overview).toBeVisible();
  const kpis = overview.locator('.production-plan-logistics-kpis');
  await expect(kpis).toContainText('1');
  await expect(kpis).toContainText('2 Fahrzeugtage');
  await expect(kpis).toContainText('145,00');
  await expect(overview).toContainText('Gruppe behält Karten');
  await expect(overview).toContainText('Mindestgage 700,00');
  await expect(overview).toContainText('1× Transporter 3,5t');
  await expect(overview).toContainText('1 Vorstellung');

  await page.getByLabel('Gastspieloptionen einrechnen').check();
  await expect(kpis).toContainText('3 Fahrzeugtage');
  await expect(kpis).toContainText('230,00');

  const booking = page.locator('.production-plan-venue-card', { hasText: 'Februar · Saal A' });
  await booking.getByRole('button', { name: 'Bearbeiten' }).click();
  await booking.getByRole('button', { name: 'Fahrzeug hinzufügen' }).click();
  await booking.getByLabel('Fahrzeug / LKW').nth(1).fill('7,5t LKW');
  await booking.getByLabel('Anzahl', { exact: true }).nth(1).fill('2');
  await booking.getByLabel('Tage', { exact: true }).nth(1).fill('2');
  await booking.getByLabel('Tagespreis (€)').nth(1).fill('150');
  await expect(overview).toContainText('2× 7,5t LKW');
  await expect(kpis).toContainText('7 Fahrzeugtage');
  await expect(kpis).toContainText('830,00');
});

test('team schedule syncs production bookings and flags member unavailability conflicts live', async ({ page }) => {
  await page.goto(localUrl + '#' + v3);
  await page.getByRole('link', { name: 'Termine' }).click();
  await expect(page.getByRole('heading', { name: 'Termine & Verfügbarkeit' })).toBeVisible();
  // Seeded bookings and Ada's conflict on June option are visible immediately
  await expect(page.locator('.schedule-timeline')).toContainText('Februar · Saal A');
  await expect(page.locator('.schedule-timeline')).toContainText('Juni · Saal B');
  await expect(page.locator('.schedule-timeline')).toContainText('1 nicht da: Ada');

  // Mark Dani unavailable on 2027-02-20
  await page.getByLabel('Termintyp').selectOption('nicht_da');
  await page.getByLabel('Mitglied').selectOption('dani');
  await page.getByLabel('Von').fill('2027-02-20');
  await page.getByLabel('Bis (einschl.)').fill('2027-02-20');
  await page.getByRole('button', { name: 'In Kalender eintragen' }).click();
  await expect(page.locator('.schedule-timeline')).toContainText('1 nicht da: Dani');

  // Navigate to Production Planning and verify the conflict appears directly on the Februar · Saal A venue card
  await page.goto(localUrl + '#' + v3);
  await page.getByRole('link', { name: 'Produktionsplanung' }).click();
  const febCard = page.locator('.production-plan-venue-card', { hasText: 'Februar · Saal A' });
  await expect(febCard).toContainText('1 nicht da: Dani');

  // Check the Schedule sub-tab inside Production Planning
  await page.getByRole('tab', { name: /Termine/ }).click();
  await expect(page.locator('.production-plan-schedule-list')).toContainText('Generalprobe mit Licht & Ton');
  await expect(page.locator('.production-plan-schedule-list')).toContainText('Aufbau Bühne & Transporter 3,5t');
});

test('team schedule survives incomplete dates, reload and absence correction', async ({ page }) => {
  await page.goto(localUrl + '#/next/schedule');
  const submit = page.getByRole('button', { name: 'In Kalender eintragen' });
  await expect(submit).toBeEnabled();
  await page.getByLabel('Von', { exact: true }).fill('');
  await page.getByLabel('Bis (einschl.)').fill('');
  await expect(submit).toBeDisabled();
  await page.getByLabel('Von', { exact: true }).fill('2027-02-20');
  await page.getByLabel('Bis (einschl.)').fill('2027-02-20');
  await page.getByLabel('Termintyp').selectOption('nicht_da');
  await page.getByLabel('Mitglied').selectOption('dani');
  await page.getByLabel('Titel', { exact: true }).fill('Korrekturtest');
  await submit.click();
  const timeline = page.locator('.schedule-timeline');
  await expect(timeline).toContainText('1 nicht da: Dani');
  await page.reload();
  await expect(timeline).toContainText('1 nicht da: Dani');
  await page.locator('summary', { hasText: 'Abwesenheiten' }).click();
  await page.locator('.schedule-timeline-row', { hasText: 'Korrekturtest' }).getByRole('button').click();
  await expect(timeline).not.toContainText('1 nicht da: Dani');
  await page.reload();
  await expect(timeline).toContainText('Februar · Saal A');
  await expect(timeline).not.toContainText('1 nicht da: Dani');
});

test('regional holiday calendars persist in planning, can be replaced and stay out of team exports', async ({ page }) => {
  await page.goto(localUrl + '#/next/schedule');
  const panel = page.locator('.holiday-calendars');
  const open = () => panel.locator('summary').click();
  const upload = async (label: string) => {
    await panel.getByLabel('Kalenderart').selectOption('school');
    await panel.locator('input').setInputFiles({
      name: 'Schulferien.ics', mimeType: 'text/calendar',
      buffer: Buffer.from(['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'SUMMARY:' + label,
        'DTSTART;VALUE=DATE:20270219', 'DTEND;VALUE=DATE:20270221', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')),
    });
  };
  await open();
  await upload('Regionale Winterferien');
  await panel.getByRole('button', { name: 'Kalender hinzufügen' }).click();
  await expect(page.locator('.schedule-grid .schedule-holiday-pill')).toHaveCount(2);
  await expect(page.locator('.schedule-form')).toContainText('Regionale Winterferien');
  await page.goto(localUrl + '#' + v3);
  await page.getByRole('link', { name: 'Produktionsplanung' }).click();
  await page.reload();
  await page.getByRole('tab', { name: /Termine/ }).click();
  await expect(page.locator('.production-plan-schedule-list')).toContainText('Regionale Winterferien');
  await page.goto(localUrl + '#/next/schedule');
  await open();
  await upload('Winterpause');
  await panel.getByRole('button', { name: 'Kalender ersetzen' }).click();
  await expect(page.locator('.schedule-form')).toContainText('Winterpause');
  await expect(page.locator('.schedule-form')).not.toContainText('Regionale Winterferien');
  const exportFile = page.waitForEvent('download');
  await page.getByRole('button', { name: '.ics Kalender exportieren' }).click();
  const text = await readFile(await (await exportFile).path(), 'utf8');
  expect(text).toContain('Februar · Saal A');
  expect(text).not.toContain('Winterpause');
  await panel.getByRole('button', { name: 'Kalender entfernen' }).click();
  await expect(page.locator('.schedule-grid .schedule-holiday-pill')).toHaveCount(0);
});

test('booking changes and calendar IDs stay consistent across planning visits', async ({ page }) => {
  async function visitPlan() {
    await page.goto(localUrl + '#' + v3);
    await page.getByRole('link', { name: 'Produktionsplanung' }).click();
    const card = page.locator('.production-plan-venue-card', { hasText: 'Februar · Saal A' });
    await card.getByRole('button', { name: 'Bearbeiten' }).click();
    return card.locator('input[type=date]').first();
  }
  async function exportDates() {
    await page.goto(localUrl + '#/next/schedule');
    const file = page.waitForEvent('download');
    await page.getByRole('button', { name: '.ics Kalender exportieren' }).click();
    const ics = await readFile(await (await file).path(), 'utf8');
    expect(ics).toContain('DTSTART;VALUE=DATE:20270226');
    return ics.match(/^UID:booking-.*$/gm);
  }
  await (await visitPlan()).fill('2027-02-26');
  const ids = await exportDates();
  expect(ids).toHaveLength(3);
  await expect(await visitPlan()).toHaveValue('2027-02-26');
  expect(await exportDates()).toEqual(ids);
});
