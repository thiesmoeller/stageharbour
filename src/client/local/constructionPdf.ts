import regularUrl from '../../../assets/fonts/SourceSans3-Regular.ttf?url';
import boldUrl from '../../../assets/fonts/SourceSans3-Bold.ttf?url';
import { createFontMeasure, renderDocumentPdf } from '../../shared/documentPdf.js';
import { studioLayout, studioSpec } from '../../shared/documentStudio.js';
import { layoutManifest, type DocumentDraft } from '../../shared/exportDocument.js';
import type { DrawingScale, FreezeSource, PaperSize } from '../../shared/export.js';
import type { Scene } from '../../shared/layout.js';

async function loadFont(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Could not load a PDF font.');
  return response.arrayBuffer();
}

export async function constructionPdf(scenes: readonly Scene[], paper: PaperSize, scale: DrawingScale, source: FreezeSource) {
  const first = scenes[0];
  if (!first) throw new Error('A construction PDF requires a stage layout.');
  const name = scenes.length === 1 ? first.name : first.productionName;
  const defaults = studioSpec('technical', scenes.map(scene => scene.id), name);
  const sections = defaults.sections?.filter(section => section !== 'cover' || scenes.length > 1);
  const { blob } = await renderLocalDocument({ spec: { ...defaults, sections, paper, scale } }, scenes, source);
  return blob;
}

export async function renderLocalDocument(draft: DocumentDraft, scenes: readonly Scene[], source: FreezeSource) {
  const [regular, bold] = await Promise.all([loadFont(regularUrl), loadFont(boldUrl)]);
  const fonts = { regular, bold };
  const layout = studioLayout({
    ...draft.spec,
    revisionName: draft.spec.revisionName.trim(),
    introduction: draft.spec.introduction?.trim() || undefined,
    contact: draft.spec.contact?.trim() || undefined,
  }, scenes, new Date(), createFontMeasure(fonts), source);
  const images = new Map<string, ArrayBuffer>();
  for (const [id, value] of Object.entries(draft.viewImages ?? {})) {
    const base64 = value.replace(/^data:image\/png;base64,/, '');
    const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
    if (bytes[0] === 0x89 && bytes[1] === 0x50) images.set(id, bytes.buffer);
  }
  const bytes = await renderDocumentPdf(layout, fonts, images);
  return { blob: new Blob([bytes], { type: 'application/pdf' }), manifest: layoutManifest(layout) };
}
