import { expect, test, type Page } from '@playwright/test';
import { LOCAL_SEED_IDS as seed } from '../../src/client/local/seed.js';
import { serveLocalDemo } from '../helpers/localManagement.js';

const build = process.env.WORKBENCH_LOCAL_BUILD;
const prefix = process.env.WORKBENCH_STATIC_PREFIX ?? '';
const localUrl = `http://localhost${prefix}/`;
const management = `${localUrl}#/next/productions/${seed.production}/management`;
const inventory = `${localUrl}#/next/inventory`;
const showDate = '2035-02-18';
const stockName = 'Beton Gehwegplatte 400 × 400 × 50 mm';

test.skip(!build, 'Set WORKBENCH_LOCAL_BUILD to a built local demo directory.');

test.beforeEach(async ({ context }) => {
  await serveLocalDemo(context, build!);
});

async function addBooking(page: Page, title: string, venueName: string) {
  await page.getByRole('button', { name: 'Neues Gastspiel' }).click();
  const form = page.getByRole('group', { name: 'Gastspielanfrage' });
  await form.getByLabel('Name des Gastspiels').fill(title);
  await form.getByLabel('Name der Spielstätte').fill(venueName);
  await form.getByLabel('Terminstatus').selectOption('confirmed');
  await form.getByRole('button', { name: 'Gastspiel anlegen', exact: true }).click();
  await expect(page.getByRole('article', { name: title })).toBeVisible();
  await expect(page).toHaveURL(/\/management\/tour\/[\da-f-]+$/);
}

async function addShow(page: Page, title: string, start: string, end: string) {
  await page.getByRole('button', { name: 'Neue Vorstellung', exact: true }).click();
  const form = page.getByRole('group', { name: 'Daten der neuen Vorstellung' });
  await form.getByLabel('Name der Vorstellung').fill(title);
  await form.getByLabel('Vorstellungsbeginn').fill(`${showDate}T${start}`);
  await form.getByLabel('Vorstellungsende').fill(`${showDate}T${end}`);
  await form.getByLabel('Einsatzbeginn').fill('Seiteneingang');
  await form.getByRole('button', { name: 'Vorstellung speichern' }).click();
  await expect(page.locator('[data-performance-id]').filter({ hasText: title })).toBeVisible();
}

test('a tour retains two shows, links a venue enquiry, records a reply and reviews a cancelled stop', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(`${management}/people`);
  await page.getByRole('button', { name: 'Person anlegen' }).click();
  await page.getByLabel('Name', { exact: true }).fill('Robin Technik');
  await page.getByRole('button', { name: 'Person speichern' }).click();
  await expect(page.getByRole('strong').filter({ hasText: 'Robin Technik' })).toBeVisible();

  await page.goto(`${management}/tour`);
  await addBooking(page, 'Erste Tourneestation', 'Beispielsaal');
  const firstUrl = page.url();
  const first = page.getByRole('article', { name: 'Erste Tourneestation' });
  await first.getByText('Spielstättenkontakt hinzufügen', { exact: true }).click();
  await first.getByLabel('Name', { exact: true }).fill('Kim Werk');
  await first.getByLabel('Rolle', { exact: true }).fill('Technische Leitung');
  await first.getByLabel('Kontaktdaten und Notizen').fill('kim@example.test');
  await first.getByRole('button', { name: 'Kontakt speichern' }).click();
  const contactDetails = first.getByRole('paragraph').filter({ hasText: 'kim@example.test' });
  await expect(contactDetails).toBeVisible();

  await first.getByText('Telefonat, E-Mail oder Besprechung erfassen', { exact: true }).click();
  const conversation = first.getByRole('group', { name: 'Gesprächsnotiz' });
  await conversation.getByLabel('Spielstättenkontakt').selectOption({ label: 'Kim Werk · Technische Leitung' });
  await conversation.getByLabel('Ergebnis oder Zusammenfassung').fill('Anlieferung an der Seitentür ist noch offen.');
  await conversation.getByLabel('Nachverfolgung').selectOption('question');
  await conversation.getByLabel('Aufgabentitel für das Team').fill('Anlieferung um 14 Uhr klären');
  await conversation.getByLabel('Intern zuständig').selectOption({ label: 'Robin Technik' });
  await conversation.getByLabel('Nachfassen am').fill(showDate);
  await conversation.getByRole('button', { name: 'Gespräch und Aufgabe speichern' }).click();
  await expect(first.getByText('Unbeantwortete Spielstättenfragen')).toBeVisible();
  await expect(first.getByRole('definition').filter({ hasText: /^Bestätigt$/ })).toBeVisible();
  await first.getByText('Termin und Spielstätte bearbeiten', { exact: true }).click();
  await first.getByLabel('Spielstättenplan').selectOption(seed.venue);
  await first.getByRole('button', { name: 'Gastspiel speichern' }).click();
  await expect(first.getByRole('link', { name: 'Spielstättenplan öffnen' })).toBeVisible();
  await expect(contactDetails).toBeVisible();

  await addShow(page, 'Matinée', '15:00', '17:00');
  await addShow(page, 'Abendvorstellung', '19:00', '21:00');
  await expect(first.locator('[data-performance-id]')).toHaveCount(2);
  for (const [title, crew] of [['Matinée', 'Team Matinée'], ['Abendvorstellung', 'Team Abend']] as const) {
    await first.locator('[data-performance-id]').filter({ hasText: title })
      .getByRole('button', { name: 'Vorstellungseinsatz planen' }).click();
    await page.getByLabel('Termintitel').fill(crew);
    await page.getByLabel(/Robin Technik/).selectOption('confirmed');
    await page.getByRole('button', { name: 'Arbeitstermin prüfen' }).click();
    await page.getByRole('button', { name: 'Arbeitstermin bestätigen' }).click();
    await expect(page.getByText(crew, { exact: false }).first()).toBeVisible();
    await page.goto(firstUrl);
    await expect(first.locator('[data-performance-id]').filter({ hasText: title })).toContainText('1/1 zugesagt');
  }
  await first.getByText('Antwort erfassen', { exact: true }).click();
  const reply = first.getByRole('group', { name: 'Antwort und vereinbarte Änderungen' });
  await reply.getByLabel('Antwort', { exact: true }).fill('Seitentür ab 14 Uhr freigegeben.');
  await reply.getByLabel('Zugang und Ladezeiten für das Team aktualisieren').check();
  await reply.getByLabel('Vereinbarter Zugang').fill('Seitentür');
  await reply.getByLabel('Aufbauzeit').fill(`${showDate}T14:00`);
  await reply.getByRole('button', { name: 'Antwort speichern' }).click();
  await expect(first.getByText('Einsatzzeiten zur Prüfung', { exact: true })).toBeVisible();
  await first.getByRole('button', { name: 'Antwort und Zugangsänderung bestätigen' }).click();
  const replyText = first.getByRole('definition').filter({ hasText: 'Seitentür ab 14 Uhr freigegeben.' });
  await expect(replyText).toBeVisible();
  await expect(first.getByText('Unbeantwortete Spielstättenfragen')).toHaveCount(0);

  await first.getByText('Aufgabe für dieses Gastspiel anlegen', { exact: true }).click();
  const bookingTask = first.getByRole('group', { name: 'Neue Gastspielaufgabe' });
  await bookingTask.getByLabel('Aufgabentitel').fill('Bühnenplan vorab senden');
  await bookingTask.getByRole('button', { name: 'Aufgabe speichern' }).click();
  await expect(first.getByRole('button', { name: 'Bühnenplan vorab senden' })).toBeVisible();

  await addBooking(page, 'Zweite Tourneestation', 'Kleines Haus');
  const second = page.getByRole('article', { name: 'Zweite Tourneestation' });
  await expect(second.getByText('kim@example.test')).toHaveCount(0);
  await second.getByText('Termin und Spielstätte bearbeiten', { exact: true }).click();
  await second.getByLabel('Terminstatus').selectOption('cancelled');
  await second.getByRole('button', { name: 'Gastspiel speichern' }).click();
  await second.getByRole('button', { name: 'Absage bestätigen' }).click();
  await expect(second.getByRole('button', { name: /Gastspielabsage prüfen/ })).toBeVisible();
  await page.reload();
  await expect(second.getByRole('button', { name: /Gastspielabsage prüfen/ })).toBeVisible();
  await page.goto(firstUrl);
  await expect(replyText).toBeVisible();
  await expect(first.locator('[data-performance-id]')).toHaveCount(2);
  for (const show of await first.locator('[data-performance-id]').all()) {
    await show.getByText('Vorstellung bearbeiten', { exact: true }).click();
    await show.getByLabel('Vorstellung durchgeführt').check();
    await show.getByRole('button', { name: 'Vorstellung speichern' }).click();
    await expect(show.getByText('Durchgeführt', { exact: true })).toBeVisible();
  }
  await first.getByText('Nachbereitung bearbeiten', { exact: true }).click();
  await first.getByLabel('Vorstellungen durchgeführt', { exact: true }).check();
  await first.getByLabel('Rückgaben erledigt').check();
  await first.getByLabel('Status der Abrechnung').selectOption('complete');
  await first.getByLabel('Erkenntnisse für das nächste Gastspiel').fill('Seitentür bei der nächsten Tour direkt anfragen.');
  await first.getByLabel('Gastspiel abschließen').check();
  await first.getByRole('button', { name: 'Nachbereitung speichern' }).click();
  await expect(first.getByText('Abgeschlossen', { exact: true })).toBeVisible();
});

test('a counted receipt and return stay in sync with Bestand across a reload', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto(inventory);
  await page.getByRole('tab', { name: 'Stückzahlen' }).click();
  const row = page.getByRole('row').filter({ hasText: stockName });
  const quantity = row.getByRole('spinbutton');
  await quantity.fill('10');
  await row.getByRole('button', { name: 'Speichern' }).click();
  await expect(quantity).toBeEnabled();

  await page.goto(`${management}/procurement`);
  await page.getByRole('button', { name: 'Neuer Materialbedarf' }).click();
  await page.getByLabel('Material oder Ausstattung').fill('Leihballast');
  await page.getByLabel('Menge', { exact: true }).fill('4');
  await page.getByLabel('Lieferant').fill('Werkstatt');
  await page.getByLabel('Bestandszuordnung').selectOption({ label: `${stockName} · 10` });
  await page.getByLabel('Rückgabe erforderlich').check();
  await page.getByRole('button', { name: 'Materialbedarf speichern' }).click();
  const request = page.getByRole('article', { name: 'Leihballast' });
  await request.getByRole('button', { name: 'Als bestellt markieren' }).click();
  await request.getByRole('button', { name: 'Statusänderung bestätigen' }).click();
  await expect(request.getByText('Bestellt', { exact: true })).toBeVisible();

  await request.getByRole('button', { name: 'Wareneingang erfassen' }).click();
  await expect(request.getByText(/Bestandsänderung.*\+4/)).toBeVisible();
  await request.getByRole('button', { name: 'Statusänderung bestätigen' }).click();
  await expect(request.getByText('Eingegangen', { exact: true })).toBeVisible();
  await page.reload();
  await expect(request.getByRole('definition').filter({ hasText: `${stockName} · 14` })).toBeVisible();
  await request.getByRole('button', { name: 'Rückgabe erfassen' }).click();
  await request.getByRole('button', { name: 'Statusänderung bestätigen' }).click();
  await expect(request.getByText('Zurückgegeben', { exact: true })).toBeVisible();
  await page.goto(inventory);
  await page.getByRole('tab', { name: 'Stückzahlen' }).click();
  await expect(quantity).toHaveValue('10');
});
