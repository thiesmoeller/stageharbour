import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { blankTerms, emptyProductionPlan, MAX_VENUE_TEMPLATES } from '../../src/shared/productionPlanning.js';
import { serveLocalDemo } from '../helpers/localManagement.js';

const build = process.env.PRIVATE_PLANNING_BUILD;
test.skip(!build, 'Requires the private production planning build.');
test.use({ locale: 'en-GB' });

test('private drafts survive verification but a new account never sees the previous production list', async ({ context, page }) => {
  const root = await serveLocalDemo(context, build!);
  // Exercise the real sign-in flow with a synthetic browser credential and an in-memory API.
  await page.addInitScript(() => {
    navigator.credentials.get = async () => {
      const bytes = new ArrayBuffer(16);
      return {
        id: 'test', type: 'public-key', rawId: bytes, getClientExtensionResults: () => ({}),
        response: { authenticatorData: bytes, clientDataJSON: bytes, signature: bytes },
      };
    };
  });
  const first = randomUUID();
  const second = randomUUID();
  let actorId = 'original';
  await page.route('**/api/finance/**', async route => {
    const path = new URL(route.request().url()).pathname.slice('/api/finance/'.length);
    if (path === 'passkey') return route.fulfill({ json: { challenge: 'dGVzdA' } });
    if (path === 'passkey/verify') return route.fulfill({ status: 204 });
    if (path === 'planning-session') return route.fulfill({ json: { actorId, workspaceId: 'company' } });
    if (path === 'productions') {
      if (actorId !== 'original') return route.fulfill({ status: 503 });
      return route.fulfill({ json: { productions: [
        { id: first, revision: 1, name: 'First show' }, { id: second, revision: 1, name: 'Other show' },
      ] } });
    }
    const plan = emptyProductionPlan('First show');
    plan.venues = Array.from({ length: path.endsWith(first) ? MAX_VENUE_TEMPLATES : 1 },
      (_, i) => ({ id: randomUUID(), name: path + i, terms: blankTerms() }));
    return route.fulfill({ json: { revision: 1, plan } });
  });

  await page.goto(root);
  await page.getByText('Sign in with passkey').click();
  const productions = page.getByLabel('Open a production');
  await productions.selectOption(first);
  const copy = page.getByLabel('Copy venue templates from another production');
  await copy.selectOption(second);
  await expect(page.getByRole('alert')).toContainText('Free slots: 0');
  await expect(page.getByText('Save production')).toBeDisabled();
  await page.getByLabel('Language').selectOption('de');
  await page.getByLabel('Spielstättenvorlagen aus anderer Produktion kopieren').selectOption(second);
  await expect(page.getByRole('alert')).toContainText('Freie Plätze: 0');
  await page.getByLabel('Sprache').selectOption('en');

  const name = page.getByLabel('Production name', { exact: true });
  await name.fill('Unsaved edit');
  const verify = page.getByText('Verify again with passkey');
  await verify.click();
  await expect(verify).toBeEnabled();
  await expect(name).toHaveValue('Unsaved edit');
  await expect(page.getByText('Save production')).toBeEnabled();
  await page.getByText('New production', { exact: true }).click();
  actorId = 'replacement';
  await verify.click();
  await expect(page.getByRole('alert')).toContainText('Check the connection');
  await expect(productions.locator('option')).toHaveCount(1);
  await expect(name).toHaveCount(0);
});
