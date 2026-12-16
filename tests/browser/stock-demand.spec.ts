import { test, expect } from '@playwright/test';
import { createProduction, signInToPlans } from '../helpers/plans.js';
import { placeNamedObjectAt, placeWallAt } from '../helpers/inspector.js';

test('stock pieces are assigned in the inspector and the venue visit reports stock demand', async ({ page }) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1500, height: 1100 });
  await signInToPlans(page);
  const label = `BD-${Date.now().toString(36)}`;
  const navigation = page.getByRole('navigation', { name: 'Arbeitsbereiche' });

  await navigation.getByRole('link', { name: /^Bestand$/ }).click();
  await page.getByLabel('Etikett').fill(label);
  await page.getByLabel('Bauteil').selectOption({ label: 'Wandelement' });
  await page.getByLabel('Variante').selectOption('plain');
  await page.getByRole('button', { name: 'Bestandsstück anlegen' }).click();
  await expect(page.getByRole('row').filter({ hasText: label })).toBeVisible();
  await page.getByTestId('bestand-tab-counts').click();
  const slabs = page.getByLabel('Stückzahl Beton Gehwegplatte 400 × 400 × 50 mm', { exact: true });
  await slabs.fill('1');
  const savedCount = page.waitForResponse(response => response.url().endsWith('/stock/counts') && response.request().method() === 'PUT');
  await page.getByRole('row').filter({ has: slabs }).getByRole('button', { name: 'Speichern' }).click();
  expect((await savedCount).ok()).toBe(true);
  await expect(slabs).toHaveValue('1');

  await navigation.getByRole('link', { name: 'Produktionen', exact: true }).click();
  await createProduction(page, { productionName: 'Bestandsprobe', venueName: 'Bestandssaal', sceneName: 'Bedarf' });
  await placeWallAt(page, 2500, 3000);
  const stock = page.getByLabel('Bestandsstück', { exact: true });
  await stock.selectOption({ label });
  await page.getByRole('button', { name: 'Übernehmen', exact: true }).click();
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');
  await expect(stock).toHaveValue(/.+/);

  await placeWallAt(page, 4500, 3000);
  const taken = page.getByLabel('Bestandsstück', { exact: true }).locator('option', { hasText: label });
  await expect(taken).toHaveText(/schon zugeordnet/);
  await expect(taken).toBeDisabled();

  await placeNamedObjectAt(page, 'Stütze hinzufügen', 2500, 3600);
  await page.getByLabel('Betonplatten', { exact: true }).selectOption('2');
  await page.getByRole('button', { name: 'Übernehmen', exact: true }).click();
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');

  await page.getByRole('button', { name: 'Zur Übersicht', exact: true }).click();
  const production = page.getByRole('region', { name: 'Produktion Bestandsprobe' });
  await production.getByText('Materialbedarf', { exact: true }).click();
  const demand = production.locator('[data-testid^="stock-demand-"]');
  await expect(demand).toBeVisible();
  const walls = demand.getByRole('row').filter({ hasText: 'Wandelement' });
  await expect(walls.getByRole('cell').nth(2)).toHaveText('2');
  await expect(walls.getByRole('cell').nth(3)).toHaveText('1');
  const ballast = demand.getByRole('row').filter({ hasText: 'Beton Gehwegplatte' });
  await expect(ballast.getByRole('cell')).toHaveText(['Beton Gehwegplatte 400 × 400 × 50 mm', '—', '2', '—', '1', '1']);
  await expect(ballast).toHaveClass(/shortage/);
  expect(errors).toEqual([]);
});

test('an unavailable stock check remains visible and can be retried', async ({ page }) => {
  await signInToPlans(page);
  await page.route('**/stock/counts', route => route.abort('failed'), { times: 1 });
  await createProduction(page, { productionName: 'Prüfstatus', venueName: 'Probebühne' });
  const toggle = page.getByRole('button', { name: 'Prüfhinweise (1)', exact: true });
  await toggle.click();
  const panel = page.getByRole('region', { name: 'Prüfhinweise' });
  await panel.getByLabel('Kategorie').selectOption('stock');
  await expect(panel.getByText('Bestandsprüfung konnte nicht geladen werden.')).toBeVisible();
  await panel.getByRole('button', { name: 'Bestandsprüfung wiederholen' }).click();
  await expect(panel.getByText('Keine Hinweise in dieser Kategorie.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Prüfhinweise (0)' })).toBeVisible();
});
