/**
 * Featured Specters: Studio systems that ship with the app. Each installs
 * into the library once, with its key settings as layer controls and its
 * own picture (public/apparition-featured/<template>.jpg, rendered by the
 * apparition_audit bench). One you delete stays deleted. A copy installed
 * earlier without a picture (a pre-release draft under the same id) is
 * replaced once by the shipped one.
 *
 * When a featured Specter's design changes (FEATURED_VERSIONS), the copy in
 * the library is brought up to date, unless it was edited and saved since.
 */
import { compileGraph } from './compiler';
import { installBundle, takenIds } from './actions';
import { readBundle } from './api';
import { apparitionShaderId, getApparitionSystem, refreshApparitionSystems } from './registry';
import { parseBundle } from './schema';
import { autoControls } from './studio/autoControls';
import { FEATURED_SPECTERS, FEATURED_VERSIONS, GRAPH_TEMPLATES } from './studio/templates';
const OLD_KEY = 'ga.apparition.featured.v1';
const DONE_KEY = 'ga.apparition.featured.v2';

/** Per template: the version installed (or passed over) and the manifest it installed. */
type Done = Record<string, { version: number; manifest?: string }>;

function done(): Done {
  try {
    const now = JSON.parse(localStorage.getItem(DONE_KEY) ?? 'null') as Done | null;
    if (now) return now;
    // Before versions: each listed one was version 1.
    const old = JSON.parse(localStorage.getItem(OLD_KEY) ?? '[]') as string[];
    return Object.fromEntries(old.map((t) => [t, { version: 1 }]));
  } catch {
    return {};
  }
}

function fingerprint(manifest: unknown): string {
  const text = JSON.stringify(manifest);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

async function picture(template: string): Promise<string | undefined> {
  const blob = await fetch(`./apparition-featured/${template}.jpg`).then((r) => (r.ok ? r.blob() : null)).catch(() => null);
  if (!blob) return undefined;
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : undefined);
    reader.onerror = () => resolve(undefined);
    reader.readAsDataURL(blob);
  });
}

/** Install the featured Specters not yet installed, and update changed ones. True when none is left to try. */
export async function installFeaturedSpecters(): Promise<boolean> {
  await refreshApparitionSystems();
  const finished = done();
  const have = new Set(takenIds());
  let left = false;
  for (const template of FEATURED_SPECTERS) {
    const version = FEATURED_VERSIONS[template] ?? 1;
    const before = finished[template];
    if (before && before.version >= version) continue;
    const make = GRAPH_TEMPLATES.find((t) => t.id === template)?.make;
    if (!make) continue;
    const graph = autoControls(make());
    const thumbnail = await picture(template);
    if (have.has(graph.id)) {
      // A pre-release draft (never recorded here, no picture) is replaced once.
      const draft = !before && !!thumbnail && !(await readBundle(graph.id).catch(() => null))?.files?.thumbnail;
      // Installed before: update it, unless it was edited and saved since.
      const installed = getApparitionSystem(apparitionShaderId(graph.id))?.bundle?.manifest;
      const edited = !draft && (!before || (before.manifest !== undefined && installed !== undefined && fingerprint(installed) !== before.manifest));
      if (edited) {
        finished[template] = { version, ...(before?.manifest ? { manifest: before.manifest } : {}) };
        continue;
      }
    } else if (before) {
      // Deleted: it stays deleted.
      finished[template] = { version };
      continue;
    }
    const compiled = compileGraph(graph);
    if (!compiled.files) continue;
    const { issues } = await installBundle({ ...compiled.files, graph: JSON.stringify(graph), ...(thumbnail ? { thumbnail } : {}) }, { test: false });
    // Without the render core running, try again later.
    if (issues.length) left = true;
    else finished[template] = { version, manifest: fingerprint(parseBundle(compiled.files).bundle?.manifest) };
  }
  localStorage.setItem(DONE_KEY, JSON.stringify(finished));
  return !left;
}

/** At launch: try now, then again while the render core starts. */
export function startFeaturedSpecters(): void {
  let tries = 0;
  const attempt = () => {
    tries += 1;
    void installFeaturedSpecters().then((complete) => {
      if (!complete && tries < 8) setTimeout(attempt, 8000);
    }).catch(() => {
      if (tries < 8) setTimeout(attempt, 8000);
    });
  };
  setTimeout(attempt, 3000);
}
