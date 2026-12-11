import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * LayerPanel's "pending native" badge for video / GIF layers must follow the
 * same per-feature decode gate the native sync routes on. fullV2Ready also
 * waits on unrelated gates (texture-share sender, zero-copy editor preview),
 * so gating on it badged layers the core was already playing.
 */
describe('LayerPanel native source badge', () => {
  const panel = readFileSync('src/lib/components/LayerPanel.svelte', 'utf8');

  it('gates video decode on the per-feature pump flag, not fullV2Ready', () => {
    expect(panel).toContain('nativeVideoDecodePumpReady: $nativeRendererRuntime.nativeVideoDecodePumpReady');
    expect(panel).not.toMatch(/nativeVideoDecodePumpReady:\s*\$nativeRendererRuntime\.fullV2Ready/);
  });

  it('the sync routes on the same shared feature list', () => {
    const sync = readFileSync('src/lib/sync/nativeRendererSync.ts', 'utf8');
    expect(sync).toContain('return nativeVideoDecodePumpReadyFromFeatures(this.nativeFeatureFlags);');
  });
});
