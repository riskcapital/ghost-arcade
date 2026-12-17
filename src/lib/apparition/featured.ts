/**
 * Featured Specters: Studio systems that ship with the app. Each installs
 * into the library once, with its key settings as layer controls and its
 * own picture (public/apparition-featured/<template>.jpg, rendered by the
 * apparition_audit bench). One you delete stays deleted. A copy installed
 * earlier without a picture (a pre-release draft under the same id) is
 * replaced once by the shipped one.
 */
import { compileGraph } from './compiler';
import { installBundle, takenIds } from './actions';
import { readBundle } from './api';
import { refreshApparitionSystems } from './registry';
import { autoControls } from './studio/autoControls';
import { FEATURED_SPECTERS, GRAPH_TEMPLATES } from './studio/templates';
const DONE_KEY = 'ga.apparition.featured.v1';

function done(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(DONE_KEY) ?? '[]') as string[]);
  } catch {
    return new Set();
  }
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

/** Install the featured Specters not yet installed. True when none is left to try. */
export async function installFeaturedSpecters(): Promise<boolean> {
  await refreshApparitionSystems();
  const finished = done();
  const have = new Set(takenIds());
  let left = false;
  for (const template of FEATURED_SPECTERS) {
    if (finished.has(template)) continue;
    const make = GRAPH_TEMPLATES.find((t) => t.id === template)?.make;
    if (!make) continue;
    const graph = autoControls(make());
    const thumbnail = await picture(template);
    const draft = have.has(graph.id) && !!thumbnail && !(await readBundle(graph.id).catch(() => null))?.files?.thumbnail;
    if (have.has(graph.id) && !draft) {
      finished.add(template);
      continue;
    }
    const compiled = compileGraph(graph);
    if (!compiled.files) continue;
    const { issues } = await installBundle({ ...compiled.files, graph: JSON.stringify(graph), ...(thumbnail ? { thumbnail } : {}) }, { test: false });
    // Without the render core running, try again later.
    if (issues.length) left = true;
    else finished.add(template);
  }
  localStorage.setItem(DONE_KEY, JSON.stringify([...finished]));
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
