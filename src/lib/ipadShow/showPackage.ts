/**
 * Opens a `.ghostshow` in the web layer: the browser build, the tests, and the iPad app when it
 * hands over the three JSON files it read natively. Checks the container the way the native
 * reader does: manifest first, every entry listed, nothing listed missing, sizes and hashes match.
 */
import { IPAD_SHOW_MESSAGES, normalizeIpadManifest, normalizeIpadReport, normalizeIpadShow, type IpadReportItem, type IpadShow, type IpadShowManifest } from './ipadShowSchema';
import { readZipEntries, sha256Of, type ByteSource, type ZipEntry } from './storedZip';

export type OpenedShow = { manifest: IpadShowManifest; show: IpadShow; report: IpadReportItem[] };
export type ShowPackageFiles = OpenedShow & { entries: Map<string, ZipEntry> };

const damaged = (): never => { throw new Error(IPAD_SHOW_MESSAGES.damaged); };

/** The three JSON texts, checked and normalised. */
export function parseShowTexts(manifestText: string, showText: string, reportText: string | null): OpenedShow {
  const json = (t: string) => { try { return JSON.parse(t) as unknown; } catch { return damaged(); } };
  const manifest = normalizeIpadManifest(json(manifestText));
  return { manifest, show: normalizeIpadShow(json(showText), manifest), report: reportText ? normalizeIpadReport(json(reportText)) : [] };
}

/**
 * Reads the package and checks every file against the manifest. `onProgress` gets bytes checked so
 * far and the total.
 */
export async function openShowPackage(src: ByteSource, onProgress?: (done: number, total: number) => void): Promise<ShowPackageFiles> {
  const entries = await readZipEntries(src);
  if (!entries.length || entries[0].name !== 'manifest.json') damaged();
  const byName = new Map<string, ZipEntry>();
  for (const e of entries) { if (byName.has(e.name)) damaged(); byName.set(e.name, e); }
  const text = async (e: ZipEntry) => new TextDecoder().decode(await src.slice(e.offset, e.offset + e.size).arrayBuffer());
  const manifestText = await text(entries[0]);
  let manifestRaw: unknown;
  try { manifestRaw = JSON.parse(manifestText); } catch { return damaged(); }
  const manifest = normalizeIpadManifest(manifestRaw);
  const listed = new Set(manifest.files.map((f) => f.path));
  for (const name of byName.keys()) if (name !== 'manifest.json' && !listed.has(name)) damaged();
  let done = 0;
  for (const f of manifest.files) {
    const e = byName.get(f.path);
    if (!e || e.size !== f.bytes) damaged();
    // Large media is hashed as it is copied (natively on the iPad); the browser checks it all.
    const data = await src.slice(e!.offset, e!.offset + e!.size).arrayBuffer();
    if ((await sha256Of(data)) !== f.sha256) damaged();
    done += f.bytes;
    onProgress?.(done, manifest.totalBytes);
  }
  const showEntry = byName.get('show.json')!;
  const reportEntry = byName.get('report.json');
  const opened = parseShowTexts(manifestText, await text(showEntry), reportEntry ? await text(reportEntry) : null);
  return { ...opened, entries: byName };
}
