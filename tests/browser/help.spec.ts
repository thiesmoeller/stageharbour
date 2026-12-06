import { test, expect } from '@playwright/test';
import { signInToPlans } from '../helpers/plans.js';

test('online help page documents tools, shortcuts and wall surfaces', async ({ page }) => {
  await signInToPlans(page);
  await page.getByRole('navigation', { name: 'Arbeitsbereiche' }).getByRole('link', { name: /^Hilfe$/ }).click();
  await expect(page).toHaveURL(/#\/hilfe/);
  await expect(page.getByRole('heading', { name: 'Bedienung von StageHarbour' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tastatur' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Wandoberflächen' })).toBeVisible();
  await expect(page.getByText('Alle Seiten gleich')).toBeVisible();
  await expect(page.getByText('Zwei Streifen')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Wandoberflächen' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Bestand' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Inhalt', exact: true }).getByRole('link', { name: 'Bestand', exact: true })).toBeVisible();
  await expect(page.getByText('Bühnenbild zuerst')).toBeVisible();
  await expect(page.getByText(/keine Live-Synchronisation/)).toBeVisible();
  await expect(page.getByText(/Oberflächen.*Wand-Inspektor/)).toBeVisible();
  await page.getByRole('link', { name: 'Wandoberflächen' }).click();
  await expect(page).toHaveURL(/#\/hilfe\/oberflaechen/);
  await expect(page.getByRole('heading', { name: 'Bedienung von StageHarbour' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Wandoberflächen' })).toBeInViewport();

  await page.getByRole('combobox', { name: 'Sprache' }).selectOption('en');
  await expect(page).toHaveURL(/#\/hilfe\/oberflaechen/);
  await expect(page.getByRole('heading', { name: 'Using StageHarbour' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Wall finishes' })).toBeInViewport();
  await expect(page.getByText('Two bands', { exact: true })).toBeVisible();
});
