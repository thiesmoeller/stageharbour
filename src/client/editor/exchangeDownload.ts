import { getBlob } from '../api.js';
import { downloadBlob } from '../downloadBlob.js';
import { exchangeFilename, exchangePath, type ExchangeFormat } from '../../shared/exchange/formats.js';

/** Fetch the glTF or MVR file of a saved Bühnenbild and hand it to the browser as a download. */
export async function downloadExchangeFile(workspaceId: string, sceneId: string, sceneName: string, format: ExchangeFormat): Promise<void> {
  const blob = await getBlob(exchangePath(workspaceId, sceneId, format));
  downloadBlob(blob, exchangeFilename(sceneName, sceneId, format));
}
