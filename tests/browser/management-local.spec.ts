import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { LOCAL_SEED_IDS } from '../../src/client/local/seed.js';
import { serveLocalDemo } from '../helpers/localManagement.js';

const build = process.env.WORKBENCH_LOCAL_BUILD;
test.skip(!build, 'Requires a browser-local build');
test.use({ locale: 'en-GB' });

test('reviewing a handoff keeps the two shows distinct after a workspace restore and carries no budget', async ({ context, page }) => {
  await page.addInitScript(() => {
    Object.defineProperties(window, { showSaveFilePicker: { value: undefined }, showOpenFilePicker: { value: undefined } });
  });
  const root = await serveLocalDemo(context, build!);
  const production = root + '#/next/productions/' + LOCAL_SEED_IDS.production;
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto(production + '/planning');
  await page.getByRole('tab', {name: /Checklist/}).click();
  const handoff = page.waitForEvent('download');
  await button('Download operational file').click();
  const source = await (await handoff).path();
  expect(await readFile(source,'utf8')).not.toMatch(/Saal A|Cents|capacity|actuals/);
  await page.getByRole('link', {name: 'Review transfer'}).click();
  await page.getByLabel('Operational file').setInputFiles(source);
  await page.getByLabel(/Booking · 1/).check();
  await page.getByLabel('Public title').fill('Opening weekend');
  await page.getByLabel('Venue name').fill('Community theatre');
  await button('Confirm selected records').click();
  await expect(page.getByText('3 records transferred.')).toBeVisible();
  await expect(page.getByLabel(/Booking · 1/)).toBeDisabled();

  const tools = page.getByText('Local workspace',{exact:true});
  await tools.click();
  const download = page.waitForEvent('download');
  await button('Save workspace…').click();
  const backup = await (await download).path();
  const json = await readFile(backup, 'utf8');
  expect(JSON.parse(json).management.filter((row: { sourceId?: string }) => row.sourceId)).toHaveLength(3);
  expect(json).not.toMatch(/rentCents|priceCents|guaranteeCents|Saal A · Miete/);
  await button('Reset sample workspace').click();
  await page.getByRole('dialog').getByRole('button', {name:'Reset', exact:true}).click();
  await expect(page.getByText('3 records transferred.')).toHaveCount(0);
  await tools.click();
  await button('Load workspace…').click();
  const picker = page.waitForEvent('filechooser');
  await button('Load file').click();
  await Promise.all([page.waitForEvent('load'), picker.then(c => c.setFiles(backup))]);

  await page.goto(root + '#/next/schedule');
  const timeline = page.locator('.schedule-timeline');
  await expect(timeline.getByRole('link',{ name: /Opening weekend/ })).toHaveCount(2);
  await expect(timeline).not.toContainText('Februar · Saal A');
  const file = page.waitForEvent('download');
  await button('Export .ics calendar').click();
  const ics = await readFile(await (await file).path(), 'utf8');
  const showEvents = ics.split('BEGIN:VEVENT').filter(block => block.includes('Opening weekend'));
  expect(new Set(showEvents.flatMap(block => block.match(/^UID:managed-.*$/gm) ?? [])).size).toBe(2);
  expect(ics).not.toContain('Februar · Saal A');
  await timeline.getByRole('link',{name:'Opening weekend · 2'}).click();
  await expect(page.getByRole('heading', { name:'Opening weekend' })).toBeVisible();
  await expect(page.getByRole('article', { name:'Opening weekend' })).toBeVisible();
  await expect(page.getByRole('button', { name:'All bookings' })).toBeVisible();
});

test('preview a milestone template, apply once and open its deadline from the calendar', async ({ context, page }) => {
  const root = await serveLocalDemo(context, build!);
  const management = root + '#/next/productions/' + LOCAL_SEED_IDS.production + '/management/';
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.goto(management + 'tasks');
  await button('New milestone').click();
  await page.getByLabel('Milestone title').fill('Trial build');
  await page.getByLabel('Target date').fill('2027-02-20');
  await button('Save milestone').click();
  await expect(button('Open milestone')).toBeVisible();
  await page.goto(management + 'templates');
  await button('New template').click();
  await page.getByLabel('Template name').fill('Build prep');
  await page.getByLabel('Reference milestone').fill('Trial build');
  await page.getByLabel('Title',{exact:true}).fill('Prepare panels');
  await page.getByLabel('Days before').fill('-3');
  await button('Save template').click();
  await expect(page.locator('.pm-row')).toContainText('2027-02-17');
  await expect(button('Apply 1 changes')).toBeDisabled();
  await page.getByLabel('I reviewed').check();
  await button('Apply 1 changes').click();
  await expect(page.locator('.pm-row')).toContainText('Keep');
  await page.reload();
  await expect(page.locator('.pm-row')).toContainText('Keep');
  await page.goto(root + '#/next/schedule');
  await page.getByLabel('Task deadlines').check();
  await page.getByRole('link',{name:'Prepare panels'}).click();
  await expect(page.getByLabel('Task title')).toHaveValue('Prepare panels');
});

test('local demo starts with populated My tasks and working Administration member management', async ({ context, page }) => {
  const root = await serveLocalDemo(context, build!);
  await page.goto(root + '#/next/my-work');
  await expect(page.getByText('Bühnenwände für Probeaufbau prüfen').first()).toBeVisible();
  await expect(page.getByText('Bautag · Bühnenwände').first()).toBeVisible();

  await page.getByRole('link', { name: 'Administration', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'Demo-Nutzer' })).toBeVisible();
  await expect(page.getByRole('cell', { name: 'Alex Technik' })).toBeVisible();
  await page.getByLabel('Name', { exact: true }).fill('Robin Regie');
  await page.getByLabel('Email address', { exact: true }).fill('robin@local.test');
  await page.getByRole('button', { name: /Invite/ }).click();
  await expect(page.getByText('Invitation sent to robin@local.test.')).toBeVisible();

  await page.goto(root + '#/next/productions/' + LOCAL_SEED_IDS.production + '/management/people');
  await expect(page.locator('form').filter({ hasText: 'Robin Regie' })).toBeVisible();
});
