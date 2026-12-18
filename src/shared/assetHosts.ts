/**
 * Remote hosts the app loads third-party assets from at runtime. Everything else is served by the
 * app itself. Changing a host means changing it here only.
 */

/** Textures and thumbnails of the Pascal material library (`library:<id>` finishes). */
export const MATERIAL_ASSET_BASE_URL = 'https://editor.pascal.app';

/** Models and thumbnails of the model catalogue. */
export const MODEL_ASSET_BASE_URL = 'https://byrpxoiotywskoojsrzd.supabase.co/storage/v1/object/public/items';

/** Poly Haven 1K JPEG PBR maps. CORS: Access-Control-Allow-Origin *. */
export const POLYHAVEN_TEXTURE_BASE_URL = 'https://dl.polyhaven.org';

/** Poly Haven asset thumbnails. Already used for catalogue previews. */
export const POLYHAVEN_THUMB_BASE_URL = 'https://cdn.polyhaven.com';

/** Origins that may serve library finish textures or thumbnails (CSP img-src and connect-src). */
export const MATERIAL_TEXTURE_ORIGINS = [
  MATERIAL_ASSET_BASE_URL,
  POLYHAVEN_TEXTURE_BASE_URL,
  POLYHAVEN_THUMB_BASE_URL,
] as const;

const ALLOWED_ABSOLUTE_HOSTS = new Set([
  'editor.pascal.app',
  'dl.polyhaven.org',
  'cdn.polyhaven.com',
]);

function join(base: string, path: string) {
  return `${base}/${path.replace(/^\/+/, '')}`;
}

export function materialAssetUrl(path: string) {
  return join(MATERIAL_ASSET_BASE_URL, path);
}

export function modelAssetUrl(path: string) {
  return join(MODEL_ASSET_BASE_URL, path);
}

export function polyHavenTextureUrl(assetId: string, map: string, resolution: '1k' | '2k' = '1k') {
  return `${POLYHAVEN_TEXTURE_BASE_URL}/file/ph-assets/Textures/jpg/${resolution}/${assetId}/${assetId}_${map}_${resolution}.jpg`;
}

export function polyHavenThumbnailUrl(assetId: string) {
  return `${POLYHAVEN_THUMB_BASE_URL}/asset_img/thumbs/${assetId}.png`;
}

/**
 * Resolves a library map or thumbnail. Relative paths stay on the Pascal material host; absolute
 * https URLs are accepted only for the allowlisted public PBR hosts.
 */
export function libraryAssetUrl(path: string) {
  if (/^https:\/\//i.test(path)) {
    try {
      const url = new URL(path);
      return url.protocol === 'https:' && ALLOWED_ABSOLUTE_HOSTS.has(url.hostname) ? url.href : undefined;
    } catch {
      return undefined;
    }
  }
  return materialAssetUrl(path);
}
