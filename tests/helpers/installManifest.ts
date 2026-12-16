import { expect, type Page } from '@playwright/test';

export async function expectInstallManifest(page: Page, prefix: string) {
  const origin = new URL(page.url()).origin;
  const deployment = `${origin}${prefix}/`;
  const cdp = await page.context().newCDPSession(page);
  try {
    // The browser checks the expected, processed application identity.
    const response = await cdp.send('Page.getAppManifest', { manifestId: deployment });
    expect(response.errors).toEqual([]);
    expect(response.url).toBe(`${deployment}stageharbour.webmanifest`);
    expect(response.manifest.display).toMatch(/^(k)?standalone$/i);
    expect(response.manifest.scope).toBe(deployment);
    expect(response.manifest.startUrl).toBe(`${deployment}#/next/produktionen`);
    const icons = await page.evaluate(async () => {
      const manifestUrl = document.querySelector<HTMLLinkElement>('link[rel=manifest]')!.href;
      const manifest = await (await fetch(manifestUrl)).json();
      return Promise.all(manifest.icons.map(async (icon: { src: string }) => {
        const response = await fetch(new URL(icon.src, manifestUrl));
        const image = await createImageBitmap(await response.blob());
        const size = [image.width, image.height];
        image.close();
        return size;
      }));
    });
    expect(icons).toEqual([[192, 192], [512, 512]]);
  } finally { await cdp.detach(); }
}
