/** One-off visual check: render the tool pie and write a PNG. */
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(join(root, 'src/client/designer/designer.css'), 'utf8');
const PIE_INNER = 48;
const PIE_RING = 158;
const PIE_EXTENT = 52;
const tools = [
  ['↖', 'Auswählen'], ['✥', 'Verschieben'], ['⟳', 'Drehen'], ['⇳', 'Drücken'],
  ['✂', 'Teilen'], ['▭', 'Rechteck'], ['╱', 'Linie'], ['○', 'Kreis'],
  ['⬠', 'Vieleck'], ['⟷', 'Maßband'], ['☝', 'Probe'],
];
const size = (PIE_RING + PIE_EXTENT) * 2;
const items = tools.map(([icon, label], index) => {
  const mid = ((index + 0.5) / tools.length) * Math.PI * 2;
  const x = Math.sin(mid) * PIE_RING;
  const y = -Math.cos(mid) * PIE_RING;
  return `<button type="button" class="model-tool-pie-item" style="transform: translate(${x}px, ${y}px) translate(-50%, -50%)">
    <span class="model-tool-pie-icon">${icon}</span>
    <span class="model-tool-pie-name">${label}</span>
  </button>`;
}).join('');

const html = `<!doctype html>
<html lang="de"><head><meta charset="utf-8"><style>
:root { --ui-line: #c5d0d6; --ui-ink: #1c2a31; --ui-accent: #2f6b5c; }
body { margin: 0; background: #dfe6ea; font-family: system-ui, sans-serif; }
#stage { position: relative; width: 520px; height: 520px; margin: 24px auto; background: #f3f6f7; border: 1px solid #b8c4ca; }
${css}
</style></head><body>
<div id="stage">
  <div class="model-tool-pie" data-testid="designer-tool-pie"
    style="left:50%;top:50%;width:${size}px;height:${size}px;margin-left:-${size / 2}px;margin-top:-${size / 2}px">
    <div class="model-tool-pie-hub" style="width:${PIE_INNER * 2}px;height:${PIE_INNER * 2}px">
      <span class="model-tool-pie-hub-label">Esc</span>
    </div>
    ${items}
  </div>
</div>
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 560, height: 560 } });
await page.setContent(html);
const out = join(root, 'docs/measurements/tool-pie-menu.png');
await page.locator('#stage').screenshot({ path: out });
await browser.close();
console.log(`wrote ${out}`);
