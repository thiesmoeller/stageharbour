import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createFontMeasure as measureWithFonts, renderDocumentPdf } from '../../shared/documentPdf.js';
import type { DocumentLayout } from '../../shared/exportDocument.js';

const regularFont = fileURLToPath(new URL('../../../assets/fonts/SourceSans3-Regular.ttf', import.meta.url));
const boldFont = fileURLToPath(new URL('../../../assets/fonts/SourceSans3-Bold.ttf', import.meta.url));
const fonts = { regular: regularFont, bold: boldFont };

export function createFontMeasure() {
  return measureWithFonts(fonts);
}

export async function renderDocument(layout: DocumentLayout, images: ReadonlyMap<string, Buffer> = new Map()) {
  const bytes = await renderDocumentPdf(layout, fonts, images);
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

export function fontBytes() {
  return { regular: readFileSync(regularFont), bold: readFileSync(boldFont) };
}
