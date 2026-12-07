import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { hashPassword } from 'better-auth/crypto';
import { testAdministrator, testDatabase, testEditor, testViewer } from './database.js';
import { mailboxPath } from './mailbox.js';
import { bootstrapAdministrator } from '../../src/server/identity/bootstrap.js';
import { createAuth } from '../../src/server/identity/auth.js';
import { createApp } from '../../src/server/app.js';
import { account, membership, user } from '../../src/server/db/schema.js';
import { createFakeMailTransport } from '../../src/server/mail/transport.js';
import type { ModelCatalogClient } from '../../src/server/assets/polyHavenModels.js';
import type { SurfaceCatalogClient } from '../../src/server/surfaces/polyHaven.js';
import { cubeGlb } from './model.js';

const onePixelPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
const catalogItem = {
  id: 'theatre_wood',
  name: 'Theatre Wood',
  description: 'CC0 theatre wood fixture',
  thumbnailUrl: 'https://cdn.polyhaven.com/asset_img/thumbs/theatre_wood.png',
  categories: ['wood'],
  tileWidthMm: 2000,
  tileHeightMm: 1000,
};
const surfaceCatalog: SurfaceCatalogClient = {
  async search(query) { return query && !'theatre wood'.includes(query.toLowerCase()) ? [] : [catalogItem]; },
  async download() {
    return {
      item: catalogItem,
      maps: {
        baseColor: { bytes: onePixelPng, mediaType: 'image/png', pixelWidth: 1, pixelHeight: 1 },
        orm: { bytes: onePixelPng, mediaType: 'image/png', pixelWidth: 1, pixelHeight: 1 },
      },
    };
  },
};

const crate = {
  id: 'crate',
  name: 'Kiste',
  thumbnailUrl: 'https://cdn.polyhaven.com/asset_img/thumbs/crate.png',
  categories: ['prop'],
};
const crateGlb = cubeGlb();
const modelCatalog: ModelCatalogClient = {
  async search(query) { return query && !'kiste crate'.includes(query.toLowerCase()) ? [] : [crate]; },
  async download() { return { item: crate, bytes: crateGlb, width: 800, height: 600, depth: 500 }; },
};

const mail = createFakeMailTransport();
const port = Number(process.env.PLAYWRIGHT_PORT ?? 4173);
const origin = `http://127.0.0.1:${port}`;
const fixture = await testDatabase(origin, { FEEDBACK_TO_EMAIL: 'maintainer@example.test' });
await bootstrapAdministrator(fixture.db, fixture.config, testAdministrator);
for (const [member, role] of [[testEditor, 'editor'], [testViewer, 'viewer']] as const) {
  const id = randomUUID();
  await fixture.db.insert(user).values({ id, name: member.name, email: member.email });
  await fixture.db.insert(account).values({
    id: randomUUID(), userId: id, accountId: id, providerId: 'credential', password: await hashPassword(member.password),
  });
  await fixture.db.insert(membership).values({ workspaceId: fixture.config.WORKSPACE_ID, userId: id, role });
}
const app = await createApp(fixture.db, fixture.config, {
  // Browser journeys share an IP. Rate-limit enforcement has its own integration tests.
  staticRoot: resolve(process.env.PLAYWRIGHT_STATIC_ROOT ?? 'dist/web'),
  surfaceCatalog,
  modelCatalog,
  mail: {
    async send(message) {
      await mail.send(message);
      await mkdir('test-results', { recursive: true });
      await writeFile(mailboxPath, JSON.stringify(mail.messages));
    },
  },
  auth: createAuth(fixture.db, fixture.config, {
    rateLimit: false,
    mail: {
      async send(message) {
        await mail.send(message);
        await mkdir('test-results', { recursive: true });
        await writeFile(mailboxPath, JSON.stringify(mail.messages));
      },
    },
  }),
});
app.addHook('onClose', fixture.dispose);
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void app.close(); });
await app.listen({ host: '127.0.0.1', port });
