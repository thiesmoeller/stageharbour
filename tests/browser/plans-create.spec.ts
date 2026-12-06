import { test, expect } from '@playwright/test';
import { createProduction, signInToPlans } from '../helpers/plans.js';

test('Neues Bühnenbild adds a second empty scene on an existing production', async ({ page }) => {
  await signInToPlans(page);
  await createProduction(page, {
    productionName: 'Szenenfolge',
    venueName: 'Hauptsaal',
    sceneName: 'Akt 1',
  });
  await expect(page.getByRole('heading', { name: 'Akt 1' })).toBeVisible();
  await page.getByRole('button', { name: 'Zur Übersicht', exact: true }).click();
  const production = page.getByRole('region', { name: 'Produktion Szenenfolge' });
  await expect(production.getByRole('button', { name: /Szenenfolge · Akt 1/ })).toBeVisible();
  await production.getByRole('button', { name: 'Neues Bühnenbild', exact: true }).click();
  await page.getByRole('textbox', { name: 'Bühnenbild' }).fill('Akt 2');
  await page.getByRole('button', { name: 'Bühnenbild anlegen' }).click();
  await expect(production.getByRole('button', { name: /Szenenfolge · Akt 1/ })).toBeVisible();
  await expect(production.getByRole('button', { name: /Szenenfolge · Akt 2/ })).toBeVisible();
  await production.getByRole('button', { name: /Szenenfolge · Akt 2/ }).click();
  await expect(page.getByRole('heading', { name: 'Akt 2' })).toBeVisible();
  await expect(page.locator('[data-testid^="wall-"]')).toHaveCount(0);
});


test('production gallery filters multiple plays and scene searches on desktop and mobile', async ({ page }) => {
  await signInToPlans(page);
  await createProduction(page, { productionName: 'Sommerstück', venueName: 'Garten', sceneName: 'Abend' });
  await page.getByRole('button', { name: 'Zur Übersicht', exact: true }).click();
  await createProduction(page, { productionName: 'Winterstück', venueName: 'Saal', sceneName: 'Schnee' });
  await page.getByRole('button', { name: 'Zur Übersicht', exact: true }).click();
  await page.getByRole('navigation', { name: 'Arbeitsbereiche' }).getByRole('link', { name: 'Produktionen', exact: true }).click();
  await page.locator('.production-gallery').getByRole('button', { name: /Sommerstück/ }).click();
  await expect(page.getByRole('region', { name: 'Produktion Sommerstück' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Produktion Winterstück' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Alle Produktionen', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Produktionen', exact: true })).toBeVisible();
  await page.getByLabel('Produktionen & Bühnenbilder suchen').fill('Schnee');
  await expect(page.getByRole('region', { name: 'Produktion Winterstück' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Produktion Sommerstück' })).toHaveCount(0);
  await page.getByLabel('Produktionen & Bühnenbilder suchen').fill('');
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: 'test-results/productions-polish-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('body')).toHaveJSProperty('scrollWidth', 390);
  await page.screenshot({ path: 'test-results/productions-polish-mobile.png', fullPage: true });
});

test('production navigation guards edited forms and scopes template insertion to the selected production', async ({ page }) => {
  await signInToPlans(page);
  await createProduction(page, { productionName: 'Austausch Quelle', venueName: 'Probensaal', sceneName: 'Vorlagenquelle' });
  await page.getByRole('button', { name: 'Zur Übersicht', exact: true }).click();
  const source = page.getByRole('region', { name: 'Produktion Austausch Quelle' });
  await source.getByText('Weitere Aktionen', { exact: true }).click();
  await source.getByRole('button', { name: 'Als Bühnenbildvorlage speichern' }).click();
  await page.getByLabel('Name der Bühnenbildvorlage').fill('Tourneefassung');
  await page.getByRole('button', { name: 'Bühnenbildvorlage speichern', exact: true }).click();
  await expect(page.getByText('Tourneefassung', { exact: true })).toBeVisible();

  await createProduction(page, { productionName: 'Ziel Gastspiel', venueName: 'Gastspielsaal', sceneName: 'Auftakt' });
  await page.getByRole('button', { name: 'Zur Übersicht', exact: true }).click();
  const target = page.getByRole('region', { name: 'Produktion Ziel Gastspiel' });
  await target.getByRole('button', { name: 'Neues Bühnenbild', exact: true }).click();
  const name = page.getByRole('textbox', { name: 'Bühnenbild', exact: true });
  await name.fill('Unfertiger Entwurf');
  const sourceTile = page.locator('.production-gallery').getByRole('button', { name: /Austausch Quelle/ });
  await sourceTile.click();
  const guard = page.getByRole('dialog', { name: 'Ort wechseln?' });
  await guard.getByRole('button', { name: 'Hier bleiben' }).click();
  await expect(name).toHaveValue('Unfertiger Entwurf');
  await sourceTile.click();
  await guard.getByRole('button', { name: 'Verwerfen und wechseln' }).click();
  await expect(source).toBeVisible();
  await expect(name).toHaveCount(0);
  await page.locator('.production-gallery').getByRole('button', { name: /Ziel Gastspiel/ }).click();
  await expect(target).toBeVisible();

  const venueRequest = '**/venues/*/versions/*';
  await page.route(venueRequest, route => route.abort());
  await page.locator('.scene-card').filter({ hasText: 'Tourneefassung' }).getByRole('button', { name: 'In Produktion einfügen' }).click();
  await expect(page.getByLabel('Zielproduktion').locator('option:checked')).toHaveText('Ziel Gastspiel');
  const venue = page.getByLabel('Zielspielstätte');
  await venue.selectOption({ label: 'Gastspielsaal' });
  const failure = page.getByRole('alert').filter({ hasText: 'Die Zielspielstätte konnte nicht geladen werden.' });
  await expect(failure).toBeVisible();
  const insert = page.getByRole('button', { name: 'Bühnenbildvorlage einfügen', exact: true });
  await expect(insert).toBeDisabled();
  await page.unroute(venueRequest);
  await failure.getByRole('button', { name: 'Erneut versuchen' }).click();
  await expect(insert).toBeEnabled();
  await insert.click();
  await expect(target.getByRole('button', { name: /Ziel Gastspiel · Tourneefassung Gastspielsaal/ })).toBeVisible();
});

test('switches production forms between English and German without losing a draft', async ({ page }) => {
  await signInToPlans(page);
  await page.getByRole('combobox', { name: 'Sprache', exact: true }).selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.getByRole('button', { name: 'New production', exact: true }).click();
  const production = page.getByRole('textbox', { name: 'Production', exact: true });
  await production.fill('Der Name bleibt');
  const route = page.url();
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('de');
  await expect(page.getByRole('textbox', { name: 'Produktion', exact: true })).toHaveValue('Der Name bleibt');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await expect(page).toHaveURL(route);
  await page.getByRole('combobox', { name: 'Sprache', exact: true }).selectOption('en');
  await expect(production).toHaveValue('Der Name bleibt');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'New production', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});
