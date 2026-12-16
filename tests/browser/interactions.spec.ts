import { expect, test, type Page } from '@playwright/test';
import { revealEditorCommand } from '../helpers/editorMenus.js';
import { placeNamedObjectAt, placeWallAt, showProperties } from '../helpers/inspector.js';
import { createProduction, signInToPlans } from '../helpers/plans.js';

test.use({ viewport: { width: 1800, height: 1100 } });

async function create(page: Page, name: string) {
  await signInToPlans(page);
  await createProduction(page, { productionName: name, venueName: 'Interaktionssaal', sceneName: name });
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');
}

async function point(page: Page, x: number, y: number) {
  const svg = page.locator('.plan-canvas > svg');
  await svg.scrollIntoViewIfNeeded();
  return svg.evaluate((element, p) => {
    const result = new DOMPoint(p.x, -p.y).matrixTransform((element as SVGSVGElement).getScreenCTM()!);
    return { x: result.x, y: result.y };
  }, { x, y });
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

test('hinge-edge connector snapping creates a joint and Alt bypasses snapping', async ({ page }) => {
  await create(page, 'Verbinder');
  await placeWallAt(page, 2000, 2500);
  await placeWallAt(page, 4000, 2500);
  await drag(page, await point(page, 4000, 2500), await point(page, 3180, 2500));
  await showProperties(page);
  await expect(page.getByLabel('X (mm)')).toHaveValue('3200');
  await page.mouse.click((await point(page, 7000, 5000)).x, (await point(page, 7000, 5000)).y);
  await expect(page.getByText('2 Bauteile · 1 Verbindungen')).toBeVisible();

  await page.locator('[data-testid^="object-"]').nth(1).locator('polygon').click();
  await page.keyboard.down('Alt');
  await drag(page, await point(page, 3200, 2500), await point(page, 3240, 2500));
  await page.keyboard.up('Alt');
  expect(Number(await page.getByLabel('X (mm)').inputValue())).toBeCloseTo(3240, 2);
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');
});

test('rubber-band selection spans every part kind and delete is one undo step', async ({ page }) => {
  await create(page, 'Mehrfachauswahl');
  await placeWallAt(page, 1800, 1800);
  await placeNamedObjectAt(page, 'Stütze hinzufügen', 3000, 2500);
  await placeNamedObjectAt(page, 'Kiste hinzufügen', 4500, 3000);
  await placeNamedObjectAt(page, 'Podest hinzufügen', 6000, 4000);
  await drag(page, await point(page, 500, 500), await point(page, 7500, 5500));
  await expect(page.getByTestId('selection-count')).toHaveText('4 ausgewählt');
  await page.keyboard.press('Delete');
  await expect(page.locator('[data-testid^="object-"]')).toHaveCount(0);
  await revealEditorCommand(page, 'Rückgängig');
  await page.getByRole('button', { name: 'Rückgängig', exact: true }).click();
  await expect(page.locator('[data-testid^="object-"]')).toHaveCount(4);
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');
});

test('placement is exclusive and Escape returns to selection without writing', async ({ page }) => {
  await create(page, 'Werkzeuge');
  const wall = page.getByRole('button', { name: 'Wände · Wandelement · Glattwand einsetzen', exact: true });
  const box = page.getByRole('button', { name: 'Requisite · Kiste einsetzen', exact: true });
  await wall.click();
  await expect(page.locator('.workspace-statusbar [data-placement="true"]')).toContainText('Wandelement');
  await box.click();
  await expect(page.locator('.workspace-statusbar [data-placement="true"]')).toContainText('Kiste');
  await page.keyboard.press('Escape');
  await expect(page.locator('.workspace-statusbar [data-placement="true"]')).toHaveCount(0);
  await expect(page.locator('[data-testid^="object-"]')).toHaveCount(0);
});

test('door wall snaps side-by-side without stacking or hijacking internal door hinge', async ({ page }) => {
  await create(page, 'Tuerwand-Snap');
  await placeWallAt(page, 2000, 2500);
  await page.getByLabel('Variante').selectOption('doorLeft');
  await page.getByRole('button', { name: 'Übernehmen', exact: true }).click();
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');
  await placeWallAt(page, 4200, 2500);
  // Drag from the polygon's hit box — plan-centre screen mapping can miss the thin 33 mm strip.
  const plainWall = page.locator('[data-testid^="object-"]').nth(1).locator('polygon');
  const box = await plainWall.boundingBox();
  expect(box).toBeTruthy();
  await drag(page, { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 }, await point(page, 3170, 2500));
  await showProperties(page);
  await expect(page.getByLabel('X (mm)')).toHaveValue('3200');
  await page.mouse.click((await point(page, 7000, 5000)).x, (await point(page, 7000, 5000)).y);
  await expect(page.getByText('2 Bauteile · 1 Verbindungen')).toBeVisible();
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');
});

test('wall dragged from the audience side does not face-stack onto the birch front', async ({ page }) => {
  await create(page, 'Wand-Front-Snap');
  await placeWallAt(page, 2000, 2500);
  await placeWallAt(page, 2000, 2300);
  // Drag toward the first wall's painted face; must NOT park at y=2467 (back kissing the 4 mm front).
  await drag(page, await point(page, 2000, 2300), await point(page, 2000, 2460));
  await showProperties(page);
  await expect(page.getByLabel('Y (mm)')).toHaveValue('2460');
  await expect(page.getByLabel('X (mm)')).toHaveValue('2000');
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');
});

test('selecting two walls offers RMB context menu to add and remove DIN 56923 hinges', async ({ page }) => {
  await create(page, 'RMB-Scharnier');
  await placeWallAt(page, 2000, 2500);
  await placeWallAt(page, 3600, 2500);
  // Rubber-band select both walls.
  await drag(page, await point(page, 1000, 1500), await point(page, 4600, 3500));
  await expect(page.getByTestId('selection-count')).toHaveText('2 ausgewählt');

  // Right-click on the second selected wall to open the RMB context menu.
  const wallPt = await point(page, 3600, 2500);
  await page.mouse.click(wallPt.x, wallPt.y, { button: 'right' });
  const connectBtn = page.getByRole('menuitem', { name: 'Mit Kulissenscharnier verbinden (DIN 56923)', exact: true });
  await expect(connectBtn).toBeVisible();
  await connectBtn.click();

  // Deselect to check the scene summary shows 1 connection.
  await page.mouse.click((await point(page, 7000, 5000)).x, (await point(page, 7000, 5000)).y);
  await expect(page.getByText('2 Bauteile · 1 Verbindungen')).toBeVisible();

  // Select both walls again and disconnect via RMB context menu.
  await drag(page, await point(page, 1000, 1500), await point(page, 4600, 3500));
  await expect(page.getByTestId('selection-count')).toHaveText('2 ausgewählt');
  await page.mouse.click(wallPt.x, wallPt.y, { button: 'right' });
  const disconnectBtn = page.getByRole('menuitem', { name: 'Scharnier-Verbindung trennen', exact: true });
  await expect(disconnectBtn).toBeVisible();
  await disconnectBtn.click();

  await page.mouse.click((await point(page, 7000, 5000)).x, (await point(page, 7000, 5000)).y);
  await expect(page.getByText('2 Bauteile · 0 Verbindungen')).toBeVisible();
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');
});

test('wall-to-wall and wall-to-Stützdreieck connections render in 3D view and update count live', async ({ page }) => {
  test.setTimeout(120_000);
  await create(page, 'Verbindungen-3D');
  await placeWallAt(page, 2000, 2500);
  await placeWallAt(page, 4000, 2500);
  // Snap second wall onto first wall's right hinge edge.
  await drag(page, await point(page, 4000, 2500), await point(page, 3180, 2500));
  // Place a Stützdreieck behind the first wall and snap it onto the back brace-mount connector.
  await placeNamedObjectAt(page, 'Stütze hinzufügen', 2000, 3200);
  await drag(page, await point(page, 2000, 3200), await point(page, 2000, 2790));

  // Verify the Stützdreieck inspector exposes the DIN 56923 connection with count=2 and update it to 3.
  await showProperties(page);
  const connectionsSection = page.getByTestId('part-connections');
  await expect(connectionsSection).toBeVisible();
  const countInput = connectionsSection.getByLabel('Anzahl Scharniere').first();
  await expect(countInput).toHaveValue('2');
  await countInput.fill('3');
  await expect(page.locator('.save-status')).toHaveText('Gespeichert');

  // Switch to Raumsicht (3D view) and verify both wall↔wall (2 hinges) and wall↔Stützdreieck (3 hinges) are rendered.
  await revealEditorCommand(page, 'Raumsicht');
  await page.getByRole('button', { name: 'Raumsicht', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Raumsicht der Spielstätte' })).toBeVisible();

  const hingeEdgeJoint = page.locator('[data-testid="stage-joint"][data-kind="hinge-edge"]');
  const braceJoint = page.locator('[data-testid="stage-joint"][data-kind="brace-mount"]');
  await expect(hingeEdgeJoint).toHaveCount(1);
  await expect(hingeEdgeJoint).toHaveAttribute('data-count', '2');
  await expect(braceJoint).toHaveCount(1);
  await expect(braceJoint).toHaveAttribute('data-count', '3');
});
