import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { surfaceListSchema, surfaceTextureUrl, type SurfaceRecord } from '../../shared/surfaceRegistry.js';
import { getBlob, request } from '../api.js';
import { localCapabilities } from '../local/mode.js';

export type SurfaceRegistryValue = {
  workspaceId: string;
  productionId?: string;
  surfaces: SurfaceRecord[];
  loading: boolean;
  reload: () => void;
};

const SurfaceRegistryContext = createContext<SurfaceRegistryValue>({
  workspaceId: '',
  surfaces: [],
  loading: false,
  reload: () => {},
});

const localBlobUrls = new Map<string, string>();
const localBlobPending = new Map<string, Promise<string | undefined>>();

function resolveLocalTextureUrl(apiUrl: string): Promise<string | undefined> {
  const cached = localBlobUrls.get(apiUrl);
  if (cached) return Promise.resolve(cached);
  let pending = localBlobPending.get(apiUrl);
  if (!pending) {
    pending = getBlob(apiUrl)
      .then(blob => {
        const objectUrl = URL.createObjectURL(blob);
        localBlobUrls.set(apiUrl, objectUrl);
        return objectUrl;
      })
      .catch(() => undefined)
      .finally(() => { localBlobPending.delete(apiUrl); });
    localBlobPending.set(apiUrl, pending);
  }
  return pending;
}

/**
 * Resolves a surface texture URL for `<img src>` / SVG `<image href>`.
 * In hosted mode this is the API route directly; in browser-local mode it resolves the
 * IndexedDB blob via `getBlob()` into a cached `blob:` URL so previews never 404.
 */
export function useSurfaceTextureSrc(workspaceId: string | undefined, fileId: string | undefined): string | undefined {
  const apiUrl = workspaceId && fileId ? surfaceTextureUrl(workspaceId, fileId) : undefined;
  const [src, setSrc] = useState<string | undefined>(() => {
    if (!apiUrl) return undefined;
    return localCapabilities.local ? localBlobUrls.get(apiUrl) : apiUrl;
  });
  useEffect(() => {
    if (!apiUrl) { setSrc(undefined); return; }
    if (!localCapabilities.local) { setSrc(apiUrl); return; }
    const cached = localBlobUrls.get(apiUrl);
    if (cached) { setSrc(cached); return; }
    let active = true;
    setSrc(undefined);
    void resolveLocalTextureUrl(apiUrl).then(resolved => { if (active) setSrc(resolved); });
    return () => { active = false; };
  }, [apiUrl]);
  return src;
}

export function SurfaceTextureImage({
  workspaceId,
  fileId,
  className,
  alt = '',
  loading,
}: {
  workspaceId: string;
  fileId: string;
  className?: string;
  alt?: string;
  loading?: 'lazy' | 'eager';
}) {
  const src = useSurfaceTextureSrc(workspaceId, fileId);
  if (!src) return <span className={className} aria-hidden="true" style={{ display: 'block', background: 'repeating-linear-gradient(45deg, #e5e8e6 0 4px, #ffffff 4px 8px)' }} />;
  return <img className={className} src={src} alt={alt} loading={loading} />;
}

export function SurfaceRegistryProvider({ workspaceId, productionId, children }: {
  workspaceId: string; productionId?: string; children: ReactNode;
}) {
  const [surfaces, setSurfaces] = useState<SurfaceRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    const query = productionId ? `?productionId=${encodeURIComponent(productionId)}` : '';
    request(`/api/workspaces/${workspaceId}/surfaces${query}`)
      .then(data => { if (active) setSurfaces(surfaceListSchema.parse(data)); })
      .catch(() => { if (active) setSurfaces([]); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [workspaceId, productionId, revision]);
  const value = useMemo<SurfaceRegistryValue>(() => ({
    workspaceId, productionId, surfaces, loading, reload: () => setRevision(value => value + 1),
  }), [workspaceId, productionId, surfaces, loading]);
  return <SurfaceRegistryContext value={value}>{children}</SurfaceRegistryContext>;
}

export function useSurfaceRegistry() {
  return useContext(SurfaceRegistryContext);
}

export { surfaceTextureUrl } from '../../shared/surfaceRegistry.js';
