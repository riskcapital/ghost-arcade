import { isElectron } from '../bridge';
import { getNativeRendererFrameSnapshot } from '../api/native-renderer';
// A picture of one layer as the render core draws it right now, for a
// saved Specter preset. The first layer id the core answers for wins (a VJ
// row is `vj-layer-<n>-<deck>` with the crossfader on, `vj-layer-<n>` off).
const MAX_DIM = 480;
const BUDGET_MS = 4000;

async function snapshot(layerId: string): Promise<{ width: number; height: number; rgba_b64: string; format?: string } | null> {
  if (!isElectron) return null;
  // The core may answer a layer read on a later frame: ask again, but give
  // up after a few seconds (a busy core must not hold a save open).
  const deadline = performance.now() + BUDGET_MS;
  while (performance.now() < deadline) {
    const left = deadline - performance.now();
    const s = await Promise.race([
      getNativeRendererFrameSnapshot(true, { max_dim: MAX_DIM, layer_id: layerId }).catch(() => null) as Promise<any>,
      new Promise<null>((r) => setTimeout(() => r(null), left)),
    ]);
    if (s?.rgba_b64 && s.width > 0 && s.height > 0) return s;
    await new Promise((r) => setTimeout(r, 100));
  }
  return null;
}

export async function captureLayerThumbnail(layerIds: readonly string[]): Promise<string | null> {
  for (const id of layerIds) {
    const s = await snapshot(id);
    if (!s) continue;
    const raw = Uint8Array.from(atob(s.rgba_b64), (ch) => ch.charCodeAt(0));
    // The core's bytes are BGRA unless it says otherwise.
    const bgra = !s.format || /bgra/i.test(String(s.format));
    const canvas = document.createElement('canvas');
    canvas.width = s.width;
    canvas.height = s.height;
    const g = canvas.getContext('2d');
    if (!g) return null;
    const img = g.createImageData(s.width, s.height);
    for (let i = 0; i < img.data.length; i += 4) {
      img.data[i] = raw[bgra ? i + 2 : i];
      img.data[i + 1] = raw[i + 1];
      img.data[i + 2] = raw[bgra ? i : i + 2];
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return canvas.toDataURL('image/jpeg', 0.82);
  }
  return null;
}
