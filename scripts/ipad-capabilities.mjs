// Writes src/lib/ipadShow/ipadCapabilities.json (spec D0b): what Ghost Arcade Pro for iPad can run,
// for the desktop's Export for iPad pre-flight. The desktop's tree has no copy of the iPad's shader
// list, performance tables, effect ports or Looks, so it reads them from this file.
//   node scripts/ipad-capabilities.mjs          write the file
//   node scripts/ipad-capabilities.mjs --check  exit 1 when the file is out of date
// The output is stable (sorted, no dates), so a change in the file is a change in the iPad.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createServer } from 'vite';

const OUT = resolve('src/lib/ipadShow/ipadCapabilities.json');
const server = await createServer({ configFile: false, server: { middlewareMode: true }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, entries: [] } });
try {
  const load = (path) => server.ssrLoadModule(path);
  const { MOBILE_SHADERS } = await load('/src/lib/mobile/standaloneShaderList.ts');
  const { standaloneShaderPaths } = await load('/src/lib/mobile/studio/shaderAvailability.ts');
  const { mobileHeavyShaderPaths, mobileRemovedShaderPaths, mobileShaderBudgets } = await load('/src/lib/mobile/studio/shaderPerformance.ts');
  const { MOBILE_EFFECTS } = await load('/src/lib/mobile/standaloneEffects.ts');
  const { EDGE_LOOKS } = await load('/src/lib/mobile/studio/looks/edgeLookCatalog.ts');
  const { MOBILE_EDGE_STROKES, MOBILE_EDGE_FILLS } = await load('/src/lib/mobile/studio/looks/renderer.ts');
  const { BLEND_MODES } = await load('/src/lib/mobile/studio/blendModes.ts');
  const { IPAD_TIER_LIMITS, IPAD_SHOW_FORMAT_VERSION } = await load('/src/lib/ipadShow/ipadShowSchema.ts');

  const sorted = (xs) => [...xs].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const unavailable = (path) => mobileHeavyShaderPaths.has(path) || mobileRemovedShaderPaths.has(path);
  const runnable = MOBILE_SHADERS.filter((s) => !unavailable(s.path));
  const caps = {
    format: 'ghost-arcade-ipad-capabilities',
    version: 1,
    showFormat: IPAD_SHOW_FORMAT_VERSION ?? 1,
    // A shader runs on the iPad when it is in `runnable` (the importer's rule). Every tier runs the same library; what differs per tier is how many pictures play at once
    // (limits) and the render scale of the costly shaders (shaderBudgets).
    tiers: Object.fromEntries(Object.entries(IPAD_TIER_LIMITS).map(([tier, limits]) => [tier, { limits }])),
    shaders: {
      runnable: sorted(runnable.map((s) => s.path)),
      heavy: sorted([...mobileHeavyShaderPaths]),
      removed: sorted([...mobileRemovedShaderPaths]),
      voices: sorted(runnable.filter((s) => s.voice).map((s) => s.path)),
      needsImage: sorted(runnable.filter((s) => s.requiresImage).map((s) => s.path)),
      // What the iPad's Library offers to pick by hand (runnable, standalone, no image input).
      inLibrary: sorted(runnable.filter((s) => !s.requiresImage && standaloneShaderPaths.has(s.path)).map((s) => s.path)),
      standalonePaths: sorted([...standaloneShaderPaths]),
      budgets: Object.fromEntries(sorted(Object.keys(mobileShaderBudgets)).map((p) => [p, mobileShaderBudgets[p]])),
    },
    effects: Object.fromEntries(sorted(MOBILE_EFFECTS.filter((e) => !e.internal).map((e) => e.type)).map((type) => {
      const e = MOBILE_EFFECTS.find((x) => x.type === type);
      return [type, { label: e.label, category: e.category, params: sorted(Object.keys(e.defaults ?? {})) }];
    })),
    looks: sorted(EDGE_LOOKS.map((l) => l.id)),
    strokes: sorted(MOBILE_EDGE_STROKES),
    fills: sorted(MOBILE_EDGE_FILLS),
    blendModes: [...BLEND_MODES],
  };
  const text = `${JSON.stringify(caps, null, 2)}\n`;
  if (process.argv.includes('--check')) {
    const same = existsSync(OUT) && readFileSync(OUT, 'utf8') === text;
    console.log(same ? 'ipadCapabilities.json is up to date' : 'ipadCapabilities.json is out of date: run node scripts/ipad-capabilities.mjs');
    process.exitCode = same ? 0 : 1;
  } else {
    writeFileSync(OUT, text);
    console.log(`${OUT}: ${caps.shaders.runnable.length} runnable shaders, ${Object.keys(caps.effects).length} effects, ${caps.looks.length} Looks`);
  }
} finally {
  await server.close();
}
