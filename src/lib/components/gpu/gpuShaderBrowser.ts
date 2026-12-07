// What the GPU shader browser shows: tabs from the catalog's categories,
// a search over name, category and description, and the starred filter.
// Pure, so it is tested without the component.

export interface BrowsableShader {
  id: string;
  label: string;
  category: string;
  description: string;
  needsSource?: boolean;
}

/** Categories in catalog order, each once. */
export function shaderCategories(shaders: readonly BrowsableShader[]): string[] {
  return [...new Set(shaders.map((s) => s.category))];
}

export function filterShaders(
  shaders: readonly BrowsableShader[],
  opts: { category: string | 'all'; query: string; starredOnly: boolean; starred: readonly string[] },
): BrowsableShader[] {
  const q = opts.query.trim().toLowerCase();
  return shaders.filter((s) =>
    (opts.category === 'all' || s.category === opts.category)
    && (!opts.starredOnly || opts.starred.includes(s.id))
    && (!q || `${s.label} ${s.category} ${s.description}`.toLowerCase().includes(q)));
}

/** The line under a tile's name. */
export function shaderMeta(s: BrowsableShader): string {
  if (s.id.includes('kinect') || s.category === 'Depth camera') return 'Needs a depth camera';
  // needsSource also marks shaders with an optional source (Particle Field's media mode).
  if (s.needsSource && s.category === 'Source-driven') return 'Needs a source layer';
  return s.category;
}

/** The thumbnail URL for a shader, if one was rendered. */
export function shaderThumbUrl(id: string, baked: ReadonlySet<string>): string | null {
  const file = `${id.replace(/[^a-z0-9_-]+/gi, '-')}.jpg`;
  return baked.has(file) ? `./gpu-shader-thumbs/${file}` : null;
}

/** A tile without a picture shows the description's first sentence. */
export function shaderBlurb(s: BrowsableShader): string {
  const first = s.description.split(/(?<=[.!?])\s/)[0] ?? '';
  return first.length > 120 ? `${first.slice(0, 117).trimEnd()}…` : first;
}
