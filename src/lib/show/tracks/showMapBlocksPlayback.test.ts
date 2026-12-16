/**
 * A Map Blocks clip on the Show Timeline moves its wall from the clip's own
 * time: while the show plays, every frame must reach the scene (and the
 * native Forge params), just as it does while scrubbing.
 */
import { describe, expect, it } from 'vitest';
import type { Layer, ShowClipMedia, ShowLayerClip, ShowLayerTrack } from '../../types';
import { evaluateShowTracks, showTrackFrameSignature, type ShowTrackFrame } from './showTrackEval';
import { ShowTrackSceneCache, type ShowTrackSceneContext } from './showTrackScene';
import { ShowClipSources } from './showClipSources';
import { createDefaultMapBlocksContent, mapBlocksForgeParams } from '../../forge/mapBlocks';

const blocks = (timing?: ShowClipMedia['mapBlocksTiming']): ShowClipMedia => ({
  kind: 'map-blocks',
  name: 'Blocks',
  src: '',
  mapBlocksContent: { ...createDefaultMapBlocksContent(), behavior: 'flip' as never },
  ...(timing ? { mapBlocksTiming: timing } : {}),
});

function clip(media: ShowClipMedia): ShowLayerClip {
  return { id: 'mb1', startTime: 0, duration: 8, media, inPoint: 0, endBehaviour: 'loop', fadeIn: 0, fadeOut: 0 };
}

function layer(id: string): Layer {
  return { id, name: id, type: 'media', visible: true, opacity: 1, effects: [], surfaceId: id, source: null } as unknown as Layer;
}

function track(media: ShowClipMedia): ShowLayerTrack {
  return { id: 'tm', layerId: 'A', layerName: 'A', template: layer('A'), clips: [clip(media)], lanes: [], gap: 'layer', muted: false, locked: false, collapsed: false };
}

const frameAt = (tr: ShowLayerTrack, t: number, playing: boolean): ShowTrackFrame =>
  evaluateShowTracks([tr], t, { playing, seekGeneration: 1, laneValues: () => null });

describe('Map Blocks clip playback', () => {
  it('publishes a new frame every playing frame for a stretch-to-fit timing', () => {
    for (const timing of ['fit-open', 'fit-close', 'pingpong', undefined] as const) {
      const tr = track(blocks(timing));
      expect(showTrackFrameSignature(frameAt(tr, 1, true))).not.toBe(showTrackFrameSignature(frameAt(tr, 1 + 1 / 60, true)));
    }
  });

  it('leaves a wave clip on the core clock while playing', () => {
    const tr = track(blocks('wave'));
    expect(showTrackFrameSignature(frameAt(tr, 1, true))).toBe(showTrackFrameSignature(frameAt(tr, 1 + 1 / 60, true)));
  });

  it('carries a moving open through the reused scene into the Forge params', () => {
    const tr = track(blocks('fit-open'));
    const live = [layer('A')];
    const sources = new ShowClipSources({ now: () => 0 });
    const cache = new ShowTrackSceneCache();
    const opens: number[] = [];
    let lastSig = '';
    let reused = 0;
    for (let i = 0; i <= 120; i += 10) {
      const frame = frameAt(tr, i / 60, true);
      const sig = showTrackFrameSignature(frame);
      if (sig === lastSig) continue; // the store does not publish this frame
      lastSig = sig;
      const ctx: ShowTrackSceneContext = { sourceFor: (st) => sources.sourceFor(st, frame) };
      const prepared = cache.prepare(live, frame, ctx, [live]);
      let scene: Layer[];
      if (prepared.reusable) {
        scene = prepared.reuse();
        reused++;
      } else {
        scene = prepared.build(live.map((l) => ({ ...l })));
        prepared.commit(scene);
      }
      const wall = scene.find((l) => l.id === 'A')!;
      const params = mapBlocksForgeParams(wall, scene) as { forge: { producers: Array<{ open: number }> } };
      opens.push(params.forge.producers[0].open);
    }
    expect(opens.length).toBe(13);
    expect(reused).toBe(12);
    for (let k = 1; k < opens.length; k++) expect(opens[k]).toBeGreaterThan(opens[k - 1]);
  });
});
