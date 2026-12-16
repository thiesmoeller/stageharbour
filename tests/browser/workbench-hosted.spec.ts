import { expect, test } from '@playwright/test';
import { meSchema } from '../../src/shared/contracts.js';
import { sceneSchema } from '../../src/shared/layout.js';
import { venueRecordSchema } from '../../src/shared/venueLibrary.js';
import { stockItemSchema } from '../../src/shared/parts/catalog.js';
import { STARTER_PART_IDS } from '../../src/shared/parts/starter/index.js';
import { testAdministrator, testEditor, testViewer } from '../helpers/database.js';
import { expectInstallManifest } from '../helpers/installManifest.js';
import { editorMenu } from '../helpers/editorShell.js';
import { createProduction, signInToPlans } from '../helpers/plans.js';
import { measureWorkbench } from '../helpers/workbenchMetrics.js';

test.skip(!!process.env.WORKBENCH_LOCAL_BUILD, 'Requires the hosted test server.');

test('sign-in opens the v3 workspace and the resource navigation stays in v3', async ({ page }) => {
  await signInToPlans(page, testAdministrator);
  const shell = page.locator('main.workspace');
  await expect(shell).toHaveAttribute('data-workbench', 'v3');
  const workspace = page.getByRole('navigation', { name: 'Arbeitsbereiche' });
  await expect(workspace.getByRole('link', { name: 'Produktionen' })).toHaveAttribute('aria-current', 'page');
  await workspace.getByRole('link', { name: 'Bestand' }).click();
  await expect(workspace.getByRole('link', { name: 'Bestand' })).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(workspace.getByRole('link', { name: 'Produktionen' })).toHaveAttribute('aria-current', 'page');
});

test('retries a failed save and protects the draft from a newer saved scene revision', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInToPlans(page);
  await createProduction(page, { productionName: 'Speicherprobe', venueName: 'Probehalle', sceneName: 'Probebühnenbild' });
  const canvas = page.getByTestId('plan-canvas');
  const tool = page.getByRole('toolbar', { name: 'Werkzeuge' }).getByRole('button', { name: 'Wände · Wandelement · Glattwand einsetzen', exact: true });
  const status = page.locator('.save-status');
  await expect(tool).toBeEnabled();
  const me = meSchema.parse(await (await page.request.get('/api/me')).json());
  const sceneId = new URL(page.url()).hash.split('/').at(-1);
  const sceneUrl = `/api/workspaces/${me.workspace.id}/scenes/${sceneId}`;
  const readScene = async () => sceneSchema.parse(await (await page.request.get(sceneUrl)).json());
  const place = async () => {
    await tool.press('Enter');
    await canvas.press('ArrowDown');
    await canvas.press('Enter');
  };
  await page.route(`**${sceneUrl}/layout`, route => route.abort('failed'), { times: 1 });
  await place();
  await expect(status).toHaveText('Speichern fehlgeschlagen');
  await expect(canvas.locator('[data-testid^="object-"]')).toHaveCount(1);
  expect((await readScene()).layout.objects).toHaveLength(0);
  await page.getByRole('button', { name: 'Erneut speichern', exact: true }).click();
  await expect(status).toHaveText('Gespeichert');
  const saved = await readScene();
  expect(saved.layout.objects).toHaveLength(1);

  const remoteLayout = { ...saved.layout, objects: saved.layout.objects.map(object => ({ ...object, label: 'Aktuelle Fassung' })) };
  const advanced = await page.request.put(`${sceneUrl}/layout`, {
    headers: { origin: new URL(page.url()).origin },
    data: { revision: saved.revision, layout: remoteLayout },
  });
  expect(advanced.ok(), await advanced.text()).toBe(true);
  await place();
  await expect(status).toHaveText('Neuere Fassung vorhanden');
  await expect(canvas.locator('[data-testid^="object-"]')).toHaveCount(2);
  await expect(tool).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Lokalen Entwurf herunterladen' })).toBeVisible();
  expect((await readScene()).layout.objects.map(object => object.label)).toEqual(['Aktuelle Fassung']);
  const metrics = await measureWorkbench(page);
  expect(metrics.rootScroll).toEqual({ x: 0, y: 0 });
  await expect(status).toBeInViewport();
  await page.screenshot({ path: info.outputPath('revision-conflict.png') });
});

test('opens a hosted production, saves a wall and retains the draft when the lease is lost', async ({ browser, page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInToPlans(page);
  await expectInstallManifest(page, '');
  const me = meSchema.parse(await (await page.request.get('/api/me')).json());
  const base = `/api/workspaces/${me.workspace.id}/scenes`;
  const headers = { origin: new URL(page.url()).origin };
  const created = await page.request.post(base, { headers, data: {
    productionName: 'Werkbank-Probe', venueName: 'Probebühne', sceneName: 'Erster Akt', width: 8000, depth: 6000,
  } });
  expect(created.ok(), await created.text()).toBe(true);
  const scene = sceneSchema.parse(await created.json());
  const route = `/#/next/produktionen/${scene.productionId}/buehnenbilder/${scene.id}`;
  await page.goto(route);
  const tool = page.getByRole('toolbar', { name: 'Werkzeuge' }).getByRole('button', { name: 'Wände · Wandelement · Glattwand einsetzen', exact: true });
  const canvas = page.getByTestId('plan-canvas');
  await expect(tool).toBeEnabled();
  await page.getByRole('button', { name: 'Raumsicht', exact: true }).click();
  const stageCanvas = page.locator('.scene-editor[data-v3] [data-renderer="stage"] canvas');
  await expect(stageCanvas).toBeVisible();
  const original = await stageCanvas.elementHandle();
  await editorMenu(page, 'Datei').click();
  await page.getByRole('button', { name: 'Ausgabe erstellen', exact: true }).click();
  await expect(stageCanvas).toBeHidden();
  await page.getByRole('button', { name: 'Zurück zum Editor' }).click();
  await expect(stageCanvas).toBeVisible();
  expect(await stageCanvas.evaluate((element, before) => element === before, original)).toBe(true);
  await page.getByRole('button', { name: 'Grundriss', exact: true }).click();

  const second = await browser.newContext();
  const viewer = await browser.newContext();
  try {
    const viewerPage = await viewer.newPage();
    await signInToPlans(viewerPage, testViewer);
    await viewerPage.goto(route);
    await expect(viewerPage.locator('.save-status')).toHaveText('Nur Ansicht');
    await expect(viewerPage.getByRole('button', { name: 'Bearbeitung anfordern' })).toHaveCount(0);
    await viewerPage.getByRole('button', { name: 'Befehle', exact: true }).click();
    const commands = viewerPage.getByRole('dialog', { name: 'Befehle' });
    await expect(commands.getByRole('button', { name: 'Speichern Nur Ansicht' })).toBeDisabled();
    await expect(commands.getByRole('button', { name: 'Rückgängig Nur Ansicht' })).toBeDisabled();
    await expect(commands.getByRole('button', { name: 'Eigenschaften anzeigen' })).toBeEnabled();
    await commands.getByRole('button', { name: 'Eigenschaften anzeigen' }).click();
    await expect(commands).toBeHidden();
    await expect(viewerPage.getByRole('region', { name: 'Eigenschaften', exact: true })).toBeVisible();

    const other = await second.newPage();
    await other.setViewportSize({ width: 1440, height: 900 });
    await signInToPlans(other, testEditor);
    await other.goto(route);
    await expect(other.locator('.save-status')).toHaveText('Nur Ansicht');
    await expect(other.getByRole('button', { name: 'Wände · Wandelement · Glattwand einsetzen', exact: true })).toBeDisabled();

    const place = async (x: number) => {
      await tool.click();
      const position = await canvas.evaluate((svg: SVGSVGElement, x) => {
        const point = new DOMPoint(x, -2000).matrixTransform(svg.getScreenCTM()!);
        return { x: point.x, y: point.y };
      }, x);
      await page.mouse.click(position.x, position.y);
    };
    let releaseSave!: () => void;
    const saveGate = new Promise<void>(resolve => { releaseSave = resolve; });
    await page.route(`**/scenes/${scene.id}/layout`, async route => {
      await saveGate;
      await route.continue();
    }, { times: 1 });
    const saved = page.waitForResponse(response => response.url().endsWith('/layout') && response.request().method() === 'PUT');
    try {
      await place(2000);
      const tabs = page.getByRole('navigation', { name: 'Offene Dokumente' });
      await expect(tabs.getByRole('button', { name: /Erster Akt Bühnenbild/ })).toContainText('Speichert');
      await expect(tabs.getByRole('button', { name: 'Erster Akt schließen' })).toBeDisabled();
    } finally { releaseSave(); }
    expect((await saved).ok()).toBe(true);
    await expect(page.locator('.save-status')).toHaveText('Gespeichert');
    await page.reload();
    await expect(canvas.locator('[data-testid^="object-"]')).toHaveCount(1);

    // Empty the current lease using the normal server endpoint before the next write.
    expect((await page.request.post(`${base}/${scene.id}/lease/release`, { headers, data: {} })).ok()).toBe(true);
    await place(4200);
    await expect(page.locator('.save-status')).toHaveText('Bearbeitung abgelaufen');
    await expect(canvas.locator('[data-testid^="object-"]')).toHaveCount(2);
    await expect(tool).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Lokalen Entwurf herunterladen' })).toBeVisible();
    await page.getByRole('button', { name: 'Zur Übersicht' }).click();
    await expect(page.getByRole('dialog', { name: 'Ort wechseln?' })).toBeVisible();
    await page.getByRole('button', { name: 'Hier bleiben' }).click();
    await expect(canvas.locator('[data-testid^="object-"]')).toHaveCount(2);

    await other.getByRole('button', { name: 'Bearbeitung anfordern' }).click();
    await expect(other.getByRole('button', { name: 'Wände · Wandelement · Glattwand einsetzen', exact: true })).toBeEnabled();
    await expect(other.getByTestId('plan-canvas').locator('[data-testid^="object-"]')).toHaveCount(1);
  } finally { await Promise.all([second.close(), viewer.close()]); }
});

test('compares independent venue adaptations and issues a document from production navigation', async ({ browser, page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInToPlans(page);
  const me = meSchema.parse(await (await page.request.get('/api/me')).json());
  const base = `/api/workspaces/${me.workspace.id}`;
  const headers = { origin: new URL(page.url()).origin };
  const create = await page.request.post(`${base}/scenes`, { headers, data: {
    productionName: 'Tournee-Probe', sceneName: 'Original', venueName: 'Großer Saal', width: 8000, depth: 6000,
  } });
  expect(create.ok(), await create.text()).toBe(true);
  const source = sceneSchema.parse(await create.json());
  const venueResult = await page.request.post(`${base}/venues`, { headers, data: { name: 'Kleiner Saal', width: 5000, depth: 4000 } });
  expect(venueResult.ok(), await venueResult.text()).toBe(true);
  const venue = venueRecordSchema.parse(await venueResult.json());
  const copied = await page.request.post(`${base}/scenes/${source.id}/copy`, { headers, data: {
    productionId: source.productionId, venueVersionId: venue.venueVersionId, sceneName: 'Tourfassung',
  } });
  expect(copied.ok(), await copied.text()).toBe(true);
  const target = sceneSchema.parse(await copied.json());
  const sharedWall = { id: '98b119b4-a641-4957-b623-5aa2159eae88', label: 'Portal Original',
    part: { id: STARTER_PART_IDS.wall, revision: 3 }, variant: 'plain', x: 200, y: 200, rotation: 0 };
  const sourceBase = `${base}/scenes/${source.id}`;
  expect((await page.request.post(`${sourceBase}/lease`, { headers, data: {} })).ok()).toBe(true);
  const updatedSource = await page.request.put(`${sourceBase}/layout`, { headers, data: {
    revision: source.revision, layout: { ...source.layout, objects: [sharedWall] },
  } });
  expect(updatedSource.ok(), await updatedSource.text()).toBe(true);
  expect((await page.request.post(`${sourceBase}/lease/release`, { headers, data: {} })).ok()).toBe(true);
  const targetBase = `${base}/scenes/${target.id}`;
  const stockResult = await page.request.post(`${base}/stock/items`, { headers, data: {
    partId: STARTER_PART_IDS.wall, label: 'TOUR-W01', variantKey: 'plain',
  } });
  expect(stockResult.ok(), await stockResult.text()).toBe(true);
  const stock = stockItemSchema.parse(await stockResult.json());
  expect((await page.request.post(`${targetBase}/lease`, { headers, data: {} })).ok()).toBe(true);
  const updated = await page.request.put(`${targetBase}/layout`, { headers, data: {
    revision: target.revision,
    layout: { ...target.layout, objects: [{ ...sharedWall, label: 'Portal Gastspiel' }, { id: '98b119b4-a641-4957-b623-5aa2159eae89', label: 'Tourwand',
      part: { id: STARTER_PART_IDS.wall, revision: 3 }, variant: 'plain', x: 2000, y: 1200, rotation: 90,
      stockItemId: stock.id, finishes: { front: { kind: 'paint', ral: '3000' } } }] },
  } });
  expect(updated.ok(), await updated.text()).toBe(true);
  expect((await page.request.post(`${targetBase}/lease/release`, { headers, data: {} })).ok()).toBe(true);

  const production = `/#/next/produktionen/${source.productionId}`;
  await page.goto(`${production}/anpassungen`);
  await page.getByRole('combobox', { name: 'Quelle', exact: true }).selectOption(source.id);
  const sourcePlan = page.getByRole('img', { name: 'Grundriss Original · Großer Saal' });
  const targetPlan = page.getByRole('img', { name: 'Grundriss Tourfassung · Kleiner Saal' });
  await expect(sourcePlan).toBeVisible();
  const tabs = page.getByRole('navigation', { name: 'Offene Dokumente' });
  const comparisonTab = tabs.getByRole('button', { name: /Tournee-Probe Spielstätten vergleichen · Nur Ansicht/ });
  await expect(comparisonTab).toHaveAttribute('aria-current', 'page');
  expect(await sourcePlan.getAttribute('viewBox')).toBe(await targetPlan.getAttribute('viewBox'));
  const added = page.getByRole('row', { name: /Tourwand/ });
  const renamed = page.getByRole('row', { name: /Gleiche Objekt-ID/ });
  await expect(renamed.getByRole('cell').nth(1)).toContainText('Bezeichnung · Portal Original');
  await expect(renamed.getByRole('cell').nth(2)).toContainText('Bezeichnung · Portal Gastspiel');
  await expect(added).toContainText('Nur im Ziel');
  await expect(added).toContainText('2.000 / 1.200 / 90');
  await expect(page.getByRole('article', { name: 'Original' })).toContainText(source.venueVersionId);
  await expect(page.getByRole('article', { name: 'Tourfassung' })).toContainText(target.venueVersionId);
  await page.getByRole('combobox', { name: 'Quelle', exact: true }).selectOption(target.id);
  await page.getByRole('combobox', { name: 'Ziel', exact: true }).selectOption(source.id);
  await page.setViewportSize({ width: 390, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByRole('link', { name: 'Aufbau & Prüfung', exact: true }).click();
  await page.getByRole('combobox', { name: 'Bühnenbild', exact: true }).selectOption(target.id);
  await expect(targetPlan).toBeVisible();

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('link', { name: 'Dokumente', exact: true }).click();
  await page.getByRole('button', { name: 'Konstruktionspaket gestalten' }).click();
  const studio = page.getByRole('dialog', { name: 'Dokument erstellen' });
  await expect(studio.getByTestId('document-sheet')).toBeVisible();
  await studio.getByLabel('Bezeichnung der Fassung').fill('Tourneeplan geprüft');
  await studio.getByRole('button', { name: 'PDF exportieren', exact: true }).click();
  const download = page.waitForEvent('download');
  await studio.getByRole('button', { name: 'PDF herunterladen', exact: true }).click({ timeout: 30_000 });
  await download;
  await studio.getByRole('button', { name: 'Zurück zum Editor' }).click();
  await expect(page).toHaveURL(/\/documents$/);
  const issued = page.getByRole('link', { name: 'Tourneeplan geprüft · PDF' });
  await expect(issued).toBeVisible();
  const persisted = await page.request.get((await issued.getAttribute('href'))!);
  expect(persisted.ok()).toBe(true);
  expect(persisted.headers()['content-type']).toContain('application/pdf');

  const sceneHash = (id: string) => `#/next/produktionen/${source.productionId}/buehnenbilder/${id}`;
  function currentLease(id: string) {
    return page.request.get(`${base}/scenes/${id}`).then(async response => sceneSchema.parse(await response.json()).lease);
  }
  await page.evaluate(hash => { window.location.hash = hash; }, sceneHash(source.id));
  const sourceTab = tabs.getByRole('button', { name: /^Original Bühnenbild/ });
  await expect(sourceTab).toHaveAttribute('aria-current', 'page');
  expect(await currentLease(source.id)).not.toBeNull();

  await page.evaluate(hash => { window.location.hash = hash; }, sceneHash(target.id));
  const targetTab = tabs.getByRole('button', { name: /^Tourfassung Bühnenbild/ });
  await expect(targetTab).toHaveAttribute('aria-current', 'page');
  expect(await currentLease(source.id)).toBeNull();
  expect(await currentLease(target.id)).not.toBeNull();
  await sourceTab.click();
  await expect(sourceTab).toHaveAttribute('aria-current', 'page');
  await expect.poll(() => currentLease(target.id)).toBeNull();
  await expect.poll(() => currentLease(source.id)).not.toBeNull();
  await expect(sourceTab).toHaveCount(1);

  await comparisonTab.click();
  await expect(comparisonTab).toHaveAttribute('aria-current', 'page');
  await expect(sourcePlan).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Quelle', exact: true })).toHaveValue(target.id);
  await expect(page.getByRole('combobox', { name: 'Ziel', exact: true })).toHaveValue(source.id);
  await expect.poll(() => currentLease(source.id)).toBeNull();


  const viewer = await browser.newContext({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 740 } });
  try {
    const mobile = await viewer.newPage();
    await signInToPlans(mobile, testViewer);
    const mutations: string[] = [];
    mobile.on('request', request => {
      if (request.url().includes(base) && request.method() !== 'GET' && request.url().includes('/scenes/')) mutations.push(request.url());
    });
    await mobile.goto(`${production}/crew/${target.id}`);
    const crew = mobile.getByRole('region', { name: 'Crew-Ansicht' });
    await expect(crew.getByRole('img', { name: 'Grundriss Tourfassung · Kleiner Saal' })).toBeVisible();
    await crew.getByRole('button', { name: 'Bestand', exact: true }).tap();
    await crew.getByRole('searchbox').fill('tour-w01');
    await crew.getByRole('button', { name: /TOUR-W01/ }).tap();
    const details = crew.getByRole('region', { name: 'Bauteildetails' });
    await expect(details).toContainText('2.000 / 1.200 mm');
    await expect(details).toContainText('90°');
    await expect(details).toContainText(/3000|Feuerrot/);
    await crew.getByRole('button', { name: 'Dokumente', exact: true }).tap();
    await crew.getByRole('link', { name: 'Alle Produktionsdokumente' }).tap();
    await expect(mobile.getByRole('link', { name: 'Tourneeplan geprüft · PDF' })).toBeVisible();
    await expect(mobile.getByRole('button', { name: 'Konstruktionspaket gestalten' })).toHaveCount(0);
    expect(mutations).toEqual([]);

    await mobile.goto(`${production}/crew/${venue.id}`);
    await expect(mobile.getByRole('alert')).toContainText('Dieses Bühnenbild ist in der Produktion nicht verfügbar.');
  } finally { await viewer.close(); }

});

test('batch stock assignment persists one leased edit and stays read-only for a viewer', async ({ browser, page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInToPlans(page);
  const me = meSchema.parse(await (await page.request.get('/api/me')).json());
  const base = `/api/workspaces/${me.workspace.id}`;
  const headers = { origin: new URL(page.url()).origin };
  const created = await page.request.post(`${base}/scenes`, { headers, data: {
    productionName: 'Bestand-Stapelprobe', venueName: 'Halle', sceneName: 'Aufbau', width: 8000, depth: 6000,
  } });
  expect(created.ok(), await created.text()).toBe(true);
  const scene = sceneSchema.parse(await created.json());
  const sceneBase = `${base}/scenes/${scene.id}`;
  const stock = await page.request.post(`${base}/stock/items`, { headers, data: {
    partId: STARTER_PART_IDS.wall, label: 'STAPEL-T01', variantKey: 'doorLeft',
  } });
  expect(stock.ok(), await stock.text()).toBe(true);
  const item = stockItemSchema.parse(await stock.json());
  expect((await page.request.post(`${sceneBase}/lease`, { headers, data: {} })).ok()).toBe(true);
  const save = await page.request.put(`${sceneBase}/layout`, { headers, data: {
    revision: scene.revision,
    layout: { ...scene.layout, objects: [0, 1].map(index => ({
      id: `91b119b4-a641-4957-b623-5aa2159eae8${index}`, label: `Türwand ${index + 1}`,
      part: { id: STARTER_PART_IDS.wall, revision: 3 }, variant: 'doorLeft',
      x: 2000 + index * 2000, y: 2000, rotation: 0,
    })) },
  } });
  expect(save.ok(), await save.text()).toBe(true);
  expect((await page.request.post(`${sceneBase}/lease/release`, { headers, data: {} })).ok()).toBe(true);

  const route = `/#/next/produktionen/${scene.productionId}/buehnenbilder/${scene.id}`;
  await page.goto(route);
  const library = page.getByRole('region', { name: 'Bibliothek' });
  const door = library.locator('.catalogue-card').filter({ hasText: 'Tür · Scharnier links' });
  async function openDoorCatalogue() {
    await page.getByRole('button', { name: 'Bibliothek', exact: true }).click();
    await library.getByRole('searchbox', { name: 'Bauteile suchen' }).fill('scharnier links');
    await expect(door.locator('canvas')).toHaveAttribute('data-drawn', 'true');
  }
  await openDoorCatalogue();
  await expect(door).toContainText('1 passendes Bestandsstück frei');
  await page.getByRole('combobox', { name: 'Arbeitsplatz' }).selectOption('Bestand');
  await page.getByRole('button', { name: 'Objekte', exact: true }).click();
  const objects = page.getByRole('region', { name: 'Objekte' });
  await objects.getByRole('checkbox', { name: 'Mehrfachauswahl' }).check();
  await objects.getByRole('button', { name: 'Türwand 1' }).click();
  await objects.getByRole('button', { name: 'Türwand 2' }).click();
  const batch = page.getByRole('region', { name: 'Bestand zuordnen' });
  await batch.getByRole('button', { name: 'Zuordnungen prüfen' }).click();
  await expect(batch).toContainText('STAPEL-T01 zuordnen');
  await expect(batch).toContainText('1 von 2 Bauteilen werden geändert');
  await batch.getByRole('button', { name: 'Änderungen übernehmen' }).click();
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');
  const persisted = sceneSchema.parse(await (await page.request.get(sceneBase)).json());
  expect(persisted.layout.objects.map(object => object.stockItemId ?? null)).toEqual([item.id, null]);
  expect(persisted.revision).toBe(scene.revision + 2);
  await openDoorCatalogue();
  await expect(door).toContainText('0 passende Bestandsstücke frei');

  const viewer = await browser.newContext();
  try {
    const view = await viewer.newPage();
    await signInToPlans(view, testViewer);
    await view.goto(route);
    await view.getByRole('combobox', { name: 'Arbeitsplatz' }).selectOption('Bestand');
    const readOnlyBatch = view.getByRole('region', { name: 'Bestand zuordnen' });
    await expect(readOnlyBatch.getByRole('button', { name: 'Zuordnungen prüfen' })).toBeDisabled();
    await expect(readOnlyBatch.getByRole('status')).toHaveText('Nur Ansicht');
    const object = view.getByTestId('object-91b119b4-a641-4957-b623-5aa2159eae80');
    await object.locator('polygon').first().click({ button: 'right' });
    const selection = view.getByRole('menu', { name: 'Bühnenbild-Aktionen' });
    await expect(selection.getByRole('menuitem', { name: 'Bauteil umbenennen' })).toBeDisabled();
    await expect(selection.getByRole('menuitem', { name: 'Löschen' })).toBeDisabled();
    await expect(selection.getByRole('menuitem', { name: 'Kopieren' })).toBeEnabled();
    await view.keyboard.press('Escape');
    await view.getByTestId('plan-canvas').press('Delete');
    await expect(object).toHaveCount(1);
  } finally { await viewer.close(); }
});

test('reloads a newer scene revision when returning to an open Bühnenbild', async ({ browser, page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInToPlans(page);
  const me = meSchema.parse(await (await page.request.get('/api/me')).json());
  const base = `/api/workspaces/${me.workspace.id}/scenes`;
  const headers = { origin: new URL(page.url()).origin };
  const created = await page.request.post(base, { headers, data: {
    productionName: 'Revisionswechsel', venueName: 'Probebühne', sceneName: 'Szene A', width: 8000, depth: 6000,
  } });
  expect(created.ok(), await created.text()).toBe(true);
  const scene = sceneSchema.parse(await created.json());
  const path = `${base}/${scene.id}`;
  await page.goto(`/#/next/produktionen/${scene.productionId}/buehnenbilder/${scene.id}`);
  const tool = page.getByRole('toolbar', { name: 'Werkzeuge' }).getByRole('button', { name: 'Wände · Wandelement · Glattwand einsetzen', exact: true });
  await tool.click();
  const canvas = page.getByTestId('plan-canvas');
  await canvas.press('Enter');
  await expect(canvas.locator('[data-testid^="object-"]')).toHaveCount(1);
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');
  const undo = page.getByRole('button', { name: 'Rückgängig', exact: true });
  await expect(undo).toBeEnabled();
  await page.getByRole('button', { name: 'Zur Übersicht' }).click();
  await expect.poll(async () => sceneSchema.parse(await (await page.request.get(path)).json()).lease).toBeNull();

  const writer = await browser.newContext();
  try {
    const other = await writer.newPage();
    await signInToPlans(other, testEditor);
    expect((await other.request.post(`${path}/lease`, { headers, data: {} })).ok()).toBe(true);
    const latest = sceneSchema.parse(await (await other.request.get(path)).json());
    const changed = await other.request.put(`${path}/layout`, { headers, data: {
      revision: latest.revision,
      layout: { ...latest.layout, objects: latest.layout.objects.map(object => ({ ...object, x: 3450 })) },
    } });
    expect(changed.ok(), await changed.text()).toBe(true);
    expect((await other.request.post(`${path}/lease/release`, { headers, data: {} })).ok()).toBe(true);
  } finally { await writer.close(); }

  const tabs = page.getByRole('navigation', { name: 'Offene Dokumente' });
  await tabs.getByRole('button', { name: /^Szene A Bühnenbild/ }).click();
  await expect(page.locator('#part-x')).toHaveValue('3450');
  await expect(undo).toBeDisabled();
});
