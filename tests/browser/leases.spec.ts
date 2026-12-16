import { test, expect, type Page } from '@playwright/test';
import { testAdministrator, testEditor } from '../helpers/database.js';
import { openLibrary, placeWallAt } from '../helpers/inspector.js';
import { createProduction, signInToPlans } from '../helpers/plans.js';

async function signIn(page: Page, account: { email: string; password: string }) {
  await signInToPlans(page, account);
}

test('a second session sees who is editing and cannot modify the plan', async ({ browser }) => {
  const adminContext = await browser.newContext();
  const editorContext = await browser.newContext();
  const adminPage = await adminContext.newPage();
  const editorPage = await editorContext.newPage();
  await signIn(adminPage, testAdministrator);
  await createProduction(adminPage, {
    productionName: 'Pachtprobe',
    venueName: 'Probesaal',
  });
  await expect(adminPage.getByRole('heading', { name: 'Bühnenbild 1' })).toBeVisible();
  const adminWall = adminPage.getByRole('button', { name: 'Wände · Wandelement · Glattwand einsetzen', exact: true });
  await expect(adminWall).toBeEnabled();
  await expect(adminPage.locator('.save-status')).toHaveText('Gespeichert', { timeout: 10_000 });

  await signIn(editorPage, testEditor);
  const card = editorPage.getByRole('button', { name: /Pachtprobe · Bühnenbild 1/ });
  await expect(card).toContainText('Bearbeitung durch Test Administration');
  await card.click();
  await expect(editorPage.getByRole('heading', { name: 'Bühnenbild 1' })).toBeVisible();
  await expect(editorPage.getByRole('button', { name: 'Bearbeitung anfordern', exact: true })).toBeVisible();
  const editorWall = editorPage.getByRole('button', { name: 'Wände · Wandelement · Glattwand einsetzen', exact: true });
  await expect(editorWall).toBeDisabled();

  await adminPage.getByRole('button', { name: 'Zur Übersicht', exact: true }).click();
  await expect(adminPage.getByRole('heading', { name: 'Beispiel-Theatergruppe' })).toBeVisible();
  await editorPage.getByRole('button', { name: 'Bearbeitung anfordern', exact: true }).click();
  await expect(editorWall).toBeEnabled({ timeout: 15_000 });
  await expect(editorPage.locator('.save-status')).toHaveText('Gespeichert', { timeout: 15_000 });

  await adminContext.close();
  await editorContext.close();
});

test('venue editing shows the holder and becomes writable after release', async ({ browser }) => {
  const admin = await browser.newContext(), editor = await browser.newContext();
  const first = await admin.newPage(), second = await editor.newPage();
  try {
    await signIn(first, testAdministrator);
    await first.getByRole('link', { name: /^Spielstätten$/ }).click();
    await first.getByRole('button', { name: 'Neue Spielstätte', exact: true }).click();
    await first.getByLabel('Name der Spielstätte').fill('Gemeinsamer Saal');
    await first.getByRole('button', { name: 'Spielstätte anlegen', exact: true }).click();
    await expect(first.getByRole('button', { name: 'Feste Wand setzen', exact: true })).toBeEnabled();
    await signIn(second, testEditor);
    await second.getByRole('link', { name: /^Spielstätten$/ }).click();
    await second.getByRole('button', { name: /Gemeinsamer Saal.*gestalten/ }).click();
    await expect(second.getByText('Wird bereits von Test Administration bearbeitet.')).toBeVisible();
    await expect(second.getByRole('button', { name: 'Feste Wand setzen' })).toHaveCount(0);
    const released = first.waitForResponse('**/venues/*/lease/release');
    await first.getByRole('button', { name: 'Zur Spielstättenübersicht' }).click();
    expect((await released).ok()).toBe(true);
    await second.getByRole('button', { name: 'Bearbeitung erneut anfordern' }).click();
    await expect(second.getByRole('button', { name: 'Feste Wand setzen' })).toBeVisible();
  } finally { await admin.close(); await editor.close(); }
});

test('lease loss preserves the local scene and offers separate template recovery', async ({ page }) => {
  await signIn(page, testAdministrator);
  await createProduction(page, {
    productionName: 'Entwurfsrettung',
    venueName: 'Probebühne',
  });
  const wall = page.getByRole('button', { name: 'Wände · Wandelement · Glattwand einsetzen', exact: true });
  await expect(wall).toBeEnabled();
  await page.route('**/scenes/*/layout', route => route.fulfill({ status: 423, contentType: 'application/json', body: JSON.stringify({ message: 'Bearbeitung abgelaufen' }) }));
  await placeWallAt(page);
  await expect(page.locator('.save-status')).toHaveText('Bearbeitung abgelaufen');
  await expect(wall).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Lokalen Entwurf herunterladen' })).toBeVisible();
  const saved = page.waitForResponse(response => response.url().endsWith('/recover') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Entwurf als Bühnenbildvorlage sichern' }).click();
  const prompt = page.getByRole('dialog', { name: 'Entwurf als Bühnenbildvorlage sichern' });
  await expect(prompt).toBeVisible();
  await prompt.getByLabel('Name der Bühnenbildvorlage').fill('Gerettete Probebühne');
  await prompt.getByRole('button', { name: 'Sichern' }).click();
  const response = await saved;
  expect(response.status()).toBe(201);
  expect((await response.json()).layout.objects).toHaveLength(1);
  await expect(page.getByText('Entwurf als Bühnenbildvorlage gesichert. Sie finden ihn in der Übersicht.')).toBeVisible();
  await expect(page.locator('.save-status')).toHaveText('Bearbeitung abgelaufen');
});

test('leaving during inventory lease acquisition cancels the pending import', async ({ page }) => {
  await signInToPlans(page);
  await createProduction(page, { productionName: 'Ausstehender Import', venueName: 'Probesaal' });
  const library = await openLibrary(page);
  await library.getByRole('button', { name: 'Suchen', exact: true }).click();
  let resumeRequest!: () => void;
  const pending = new Promise<void>(resolve => { resumeRequest = resolve; });
  await page.route('**/inventory/lease', async route => {
    await pending;
    await route.continue();
  });
  const imports: string[] = [];
  page.on('request', request => {
    if (request.url().endsWith('/assets/import/poly-haven')) imports.push(request.url());
  });
  const acquiring = page.waitForRequest('**/inventory/lease');
  await library.getByRole('button', { name: 'Importieren', exact: true }).click();
  await acquiring;
  await page.getByRole('button', { name: 'Zur Übersicht', exact: true }).click();
  await expect(library).toHaveCount(0);
  const released = page.waitForResponse('**/inventory/lease/release');
  resumeRequest();
  expect((await released).ok()).toBe(true);
  expect(imports).toEqual([]);
});

test('two windows of the same login share a single writable scene', async ({ context, page }) => {
  await signInToPlans(page);
  await createProduction(page, { productionName: 'Fensterprobe', venueName: 'Saal' });
  const wallIn = (window: Page) => window.getByRole('toolbar', { name: 'Werkzeuge' })
    .getByRole('button', { name: 'Wände · Wandelement · Glattwand einsetzen', exact: true });
  await expect(wallIn(page)).toBeEnabled();
  const url = page.url();
  const second = await context.newPage();
  const requests: string[] = [];
  second.on('request', request => {
    if (/\/scenes\/[^/]+\/lease(?:\/release)?$/.test(request.url())) requests.push(request.url());
  });
  await second.goto(url);
  const retry = second.getByRole('button', { name: 'Bearbeitung anfordern', exact: true });
  await expect(retry).toBeVisible();
  await expect(wallIn(second)).toBeDisabled();
  await second.getByRole('button', { name: 'Zur Übersicht' }).click();
  await expect(retry).toHaveCount(0);
  expect(requests).toEqual([]);

  await second.goto(url);
  await expect(retry).toBeVisible();
  const released = page.waitForResponse('**/scenes/*/lease/release');
  await page.getByRole('button', { name: 'Zur Übersicht' }).click();
  expect((await released).ok()).toBe(true);
  await retry.click();
  await expect(wallIn(second)).toBeEnabled();
  expect(requests).toHaveLength(1);
});

test('venue tools stay read-only in a second window of the same login', async ({ context, page }) => {
  await signInToPlans(page);
  await page.getByRole('link', { name: 'Spielstätten', exact: true }).click();
  await page.getByRole('button', { name: 'Neue Spielstätte', exact: true }).click();
  await page.getByLabel('Name der Spielstätte').fill('Zwei Fenster');
  await page.getByRole('button', { name: 'Spielstätte anlegen', exact: true }).click();
  const wall = { name: 'Feste Wand setzen', exact: true };
  await expect(page.getByRole('button', wall)).toBeEnabled();
  const second = await context.newPage();
  await second.goto(page.url());
  await expect(second.getByText('Dieser Bereich wird in einem anderen Fenster bearbeitet.')).toBeVisible();
  await expect(second.getByRole('button', wall)).toHaveCount(0);
  const released = page.waitForResponse('**/venues/*/lease/release');
  await page.getByRole('button', { name: 'Zur Spielstättenübersicht' }).click();
  expect((await released).ok()).toBe(true);
  await second.getByRole('button', { name: 'Bearbeitung erneut anfordern' }).click();
  await expect(second.getByRole('button', wall)).toBeEnabled();
});
