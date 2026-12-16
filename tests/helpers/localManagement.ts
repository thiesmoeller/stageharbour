import { extname, resolve } from 'node:path';
import type { BrowserContext } from '@playwright/test';

export async function serveLocalDemo(context: BrowserContext, build: string) {
  const prefix = process.env.WORKBENCH_STATIC_PREFIX ?? '';
  const mime: Record<string, string> = {
    '.js': 'application/javascript', '.css': 'text/css', '.html': 'text/html',
    '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.wasm': 'application/wasm',
  };
  await context.route('http://localhost/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const file = path === prefix + '/' ? 'index.html' : path.slice(prefix.length + 1);
    if (!path.startsWith(prefix + '/') || !/^(index\.html|assets\/|stageharbour\.webmanifest|icons\/)/.test(file)) {
      return route.abort();
    }
    await route.fulfill({ path: resolve(build, file), contentType: mime[extname(file)] });
  });
  return 'http://localhost' + prefix + '/';
}
