import { expect, test, type Page } from '@playwright/test';
import { meSchema } from '../../src/shared/contracts.js';
import { sceneSchema } from '../../src/shared/layout.js';
import { testEditor, testViewer } from '../helpers/database.js';
import { signInToPlans } from '../helpers/plans.js';

test.skip(!!process.env.WORKBENCH_LOCAL_BUILD, 'Requires the hosted test server.');

async function booking(page: Page, title: string, venue: string) {
  await page.getByRole('button', { name: 'Neues Gastspiel' }).click();
  const form = page.getByRole('group', { name: 'Gastspielanfrage' });
  await form.getByLabel('Name des Gastspiels').fill(title);
  await form.getByLabel('Name der Spielstätte').fill(venue);
  await form.getByLabel('Terminstatus').selectOption('confirmed');
  await form.getByRole('button', { name: 'Gastspiel anlegen' }).click();
  await expect(page.getByRole('article', { name: title })).toBeVisible();
}

test('two tour stops share a set, a coordinator records a call and a member can update just their follow-up', async ({ browser, page }) => {
  test.setTimeout(60_000);
  await signInToPlans(page);
  const me = meSchema.parse(await (await page.request.get('/api/me')).json());
  const base = '/api/workspaces/' + me.workspace.id;
  const create = await page.request.post(base + '/scenes', { headers: { origin: new URL(page.url()).origin }, data: {
    productionName: 'Hafentour', venueName: 'Probenraum', sceneName: 'Kaimauer', width: 8000, depth: 6000,
  } });
  expect(create.ok(), await create.text()).toBe(true);
  const { productionId } = sceneSchema.parse(await create.json());
  const path = '/#/next/productions/' + productionId + '/management/';
  await page.goto(path + 'people');
  await page.getByRole('button', { name: 'Person anlegen' }).click();
  await page.getByRole('textbox', { name: 'Name', exact: true }).fill('Anna Hafen');
  await page.getByRole('button', { name: 'Person speichern' }).click();
  const account = page.locator('form').filter({ hasText: testViewer.name });
  await account.getByLabel('Teammitglied').selectOption({ label: 'Anna Hafen' });
  await account.getByLabel('Teilnahme').check();
  await account.getByRole('button', {name: 'Zugriff speichern'}).click();
  await expect(account.getByText('Freigabe aufheben')).toBeVisible();

  await page.getByRole('link', {name: 'Aufgaben', exact: true}).click();
  await page.getByRole('button', {name: 'Neue Aufgabe'}).click();
  await page.getByLabel('Aufgabentitel').fill('Gemeinsame Kaimauer bauen');
  await page.getByText('Zeichnungen, Bestand und Fotos', {exact: true}).click();
  await page.getByRole('combobox', {name: 'Bühnenbild', exact: true}).selectOption({label: 'Kaimauer · v0'});
  await page.getByRole('button', {name: 'Aufgabe speichern'}).click();
  await expect(page.getByText('Gemeinsame Kaimauer bauen', { exact: true })).toBeVisible();
  await page.getByRole('link', {name: 'Gastspiele & Vorstellungen'}).click();
  await booking(page, 'Nordhafen', 'Nordhalle');
  await booking(page, 'Südhafen', 'Südhalle');
  for (const [title, start, end] of [['Matinée', '14:00', '16:00'], ['Abend', '19:00', '21:00']] as const) {
    await page.getByRole('button', { name: 'Neue Vorstellung' }).click();
    const form = page.getByRole('group', { name: 'Daten der neuen Vorstellung' });
    await form.getByLabel('Name der Vorstellung').fill(title);
    await form.getByLabel('Vorstellungsbeginn').fill('2031-02-20T' + start);
    await form.getByLabel('Vorstellungsende').fill('2031-02-20T' + end);
    await form.getByRole('button', { name: 'Vorstellung speichern' }).click();
    await expect(page.getByText(title, { exact: true })).toBeVisible();
  }
  await page.getByText('Telefonat, E-Mail oder Besprechung erfassen').click();
  const call = page.getByRole('group', {name: 'Gesprächsnotiz'});
  await call.getByLabel('Ergebnis oder Zusammenfassung').fill('Rückruf privat bei Frau West');
  await call.getByLabel('Nachverfolgung').selectOption('question');
  await call.getByLabel('Aufgabentitel für das Team').fill('Zufahrt am Kai klären');
  await call.getByLabel('Intern zuständig').selectOption({ label: 'Anna Hafen' });
  await call.getByLabel('Nachfassen am').fill('2099-01-03');
  await call.getByRole('button', { name: 'Gespräch und Aufgabe speichern' }).click();
  await expect(page.getByText('Antwort erfassen')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('definition').filter({hasText: 'Rückruf privat bei Frau West'})).toBeVisible();

  const editor = await browser.newPage({locale: 'de-DE'});
  const member = await browser.newPage({locale: 'de-DE', viewport: {width: 390, height: 800}});
  try {
    await signInToPlans(editor, testEditor);
    await signInToPlans(member, testViewer);
    for (const other of [editor, member]) {
      await other.goto(path + 'tour');
      await other.getByRole('button', {name: 'Südhafen'}).click();
      await expect(other.getByText('Matinée', {exact: true})).toBeVisible();
      await expect(other.getByText('Abend', {exact: true})).toBeVisible();
      await expect(other.getByText('Spielstättenkontakte und Schriftverkehr')).toHaveCount(0);
      expect(await (await other.request.get(base + '/management')).text()).not.toContain('Frau West');
      await other.getByRole('link', { name: 'Aufgaben', exact: true }).click();
      await expect(other.getByText('Gemeinsame Kaimauer bauen', {exact: true})).toHaveCount(1);
      const followUp = other.getByRole('article').filter({ hasText: 'Zufahrt am Kai klären' });
      await expect(followUp).toContainText('Anna Hafen');
      await followUp.getByRole('button', {name: 'Aufgabe öffnen'}).click();
    }
    await expect(member.getByLabel('Aufgabentitel')).toBeDisabled();
    await expect(editor.getByLabel('Aufgabentitel')).toBeEnabled();
    await member.getByLabel('Aufgabenstatus').selectOption('active');
    await member.getByRole('button', {name: 'Aufgabe speichern'}).click();
    await expect(member.getByText('In Arbeit', { exact: true })).toBeVisible();
    await editor.getByLabel('Notizen für das Team').fill('Veraltete Bearbeitung');
    await editor.getByRole('button', {name: 'Aufgabe speichern'}).click();
    await expect(editor.getByRole('alert')).toContainText('inzwischen geändert');
    await page.reload();
    await page.getByText('Antwort erfassen').click();
    const reply = page.getByRole('group', {name: 'Antwort und vereinbarte Änderungen'});
    await reply.getByLabel('Antwort', {exact: true}).fill('Rückruf erledigt');
    await reply.getByRole('button', {name: 'Antwort speichern'}).click();
    await expect(page.getByRole('definition').filter({hasText: 'Rückruf erledigt'})).toBeVisible();
    await editor.reload();
    await expect(editor.getByRole('article').filter({hasText: 'Zufahrt am Kai klären'})).toContainText('Erledigt');
    await page.goto(path + 'people');
    await account.getByRole('button', {name: 'Freigabe aufheben'}).click();
    await page.getByTestId('confirm-accept').click();
    await expect(account.getByText('Freigabe aufheben')).toHaveCount(0);
    await member.reload();
    await member.getByRole('article').filter({hasText: 'Zufahrt am Kai klären'}).getByRole('button', {name: 'Aufgabe öffnen'}).click();
    await expect(member.getByLabel('Aufgabenstatus')).toBeDisabled();
  } finally {
    await Promise.all([editor.close(), member.close()]);
  }
});
