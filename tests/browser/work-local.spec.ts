import { expect, test } from '@playwright/test';
import { LOCAL_SEED_IDS } from '../../src/client/local/seed.js';
import { serveLocalDemo } from '../helpers/localManagement.js';

const build = process.env.WORKBENCH_LOCAL_BUILD;
test.skip(!build, 'Set WORKBENCH_LOCAL_BUILD to a built local demo directory.');
test.use({ locale: 'en-GB', viewport: { width: 390, height: 844 } });

test('phone management opens on the data and keeps the selected section visible', async ({ context, page }) => {
  const root = await serveLocalDemo(context, build!);
  const management = root + '#/next/productions/' + LOCAL_SEED_IDS.production + '/management';
  await page.goto(management);
  await expect(page.locator('.pm-metrics')).toBeInViewport({ ratio: 1 });
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await menu.click();
  await expect(page.getByRole('navigation', { name: 'Workspaces' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await page.goto(management + '/transfer');
  await expect(page.locator('.pm-nav [aria-current]')).toBeInViewport({ ratio: 1 });
  const moreSections = page.getByRole('button', { name: 'All management sections', exact: true });
  await expect(moreSections).toBeVisible();
  await moreSections.click();
  const popover = page.locator('.nav-strip-popover:popover-open');
  await expect(popover).toBeVisible();
  await popover.getByRole('link', { name: 'Procurement', exact: true }).click();
  await expect(page).toHaveURL(/\/management\/procurement$/);
  await expect(popover).toBeHidden();
  await page.goto(management + '/tasks');
  await expect(page.locator('.work-entry').first()).toBeInViewport({ ratio: 1 });
});

test('a volunteer can review a build day, accept a vacancy and find the job and drawings on a phone', async ({ context, page }) => {
  const root = await serveLocalDemo(context, build!);
  const management = root + '#/next/productions/' + LOCAL_SEED_IDS.production + '/management/';
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const crew = ['Jan', 'Lee', 'Kim', 'Chris'];
  await page.goto(management + 'people');
  for (const name of crew) {
    await button('Add person').click();
    await page.getByLabel('Name', { exact: true }).fill(name);
    await button('Save person').click();
    await expect(page.getByRole('strong').filter({ hasText: name })).toBeVisible();
  }
  await page.goto(management + 'tasks');
  await button('New task').click();
  await page.getByLabel('Task title').fill('Build two door walls');
  await page.getByLabel('Owner').selectOption({ label: 'Jan' });
  await page.getByLabel('Deadline').fill('2099-01-30');
  await page.getByText('Drawings, stock & photos').click();
  await page.getByRole('combobox', { name: 'Stage layout', exact: true }).selectOption({ label: 'Bühnenbild 1 · v0' });
  await button('Save task').click();
  await button('Board').click();
  await expect(page.getByRole('article').filter({ hasText: 'Build two door walls' })).toBeVisible();
  await button('Timeline').click();
  await expect(page.getByRole('article').filter({ hasText: 'Build two door walls' })).toContainText('30 Jan 2099');
  await button('New milestone').click();
  await page.getByLabel('Milestone title').fill('Trial assembly');
  await page.getByLabel('Target date').fill('2099-02-06');
  await page.getByRole('checkbox', { name: /Build two door walls/ }).check();
  await button('Save milestone').click();
  await expect(page.getByText('Blocked by Build two door walls')).toBeVisible();

  await page.goto(management + 'sessions');
  await button('New session').click();
  await page.getByLabel('Session title').fill('Saturday workshop');
  await page.getByLabel('Meeting point').fill('Workshop gate');
  await page.getByLabel('Helpers required').fill('4');
  await page.getByRole('checkbox', { name: /Build two door walls/ }).check();
  for (const name of crew) {
    await page.getByRole('combobox', { name }).selectOption(name === 'Jan' ? 'invited' : 'confirmed');
  }
  await button('Preview session').click();
  await expect(page.getByText(/1 vacancy/)).toBeVisible();
  await button('Confirm session').click();
  const workshop = page.getByRole('article').filter({ hasText: 'Saturday workshop' });
  await expect(workshop.getByRole('button', { name: 'Edit session', exact: true })).toBeVisible();
  await page.reload();
  await expect(workshop.getByText(/1 vacancy/)).toBeVisible();

  await page.goto(management + 'mine');
  await page.getByLabel('View for').selectOption({ label: 'Jan' });
  await button('Accept').click();
  await button('Confirm reply').click();
  await expect(page.getByText('4/4 confirmed')).toBeVisible();
  await page.reload();
  await page.getByLabel('View for').selectOption({ label: 'Jan' });
  const call = page.getByRole('article').filter({ hasText: '4/4 confirmed' });
  await expect(call).toContainText('Workshop gate');
  await expect(call).toContainText('Build two door walls · Open');
  await expect(call.getByRole('link', { name: 'Bühnenbild 1 · v0' })).toHaveAttribute('href', /\/crew\//);
  expect(await page.locator('main.workspace').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});
