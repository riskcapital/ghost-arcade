import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAP_BLOCKS_PICTURED_LOOKS, mapBlocksClipFromPayload, mapBlocksLookThumb, portableMapBlocksContent } from './mapBlocksClip';
import { mapBlocksLookContent } from '../forge/mapBlocks';

describe('Map Blocks clip pictures and content', () => {
  it('every featured look has its rendered picture', () => {
    expect(MAP_BLOCKS_PICTURED_LOOKS.length).toBeGreaterThan(20);
    for (const id of MAP_BLOCKS_PICTURED_LOOKS) {
      expect(existsSync(join(__dirname, '../../../public/map-blocks-looks', `${id}.jpg`)), id).toBe(true);
      expect(mapBlocksLookThumb(id)).toBe(`./map-blocks-looks/${id}.jpg`);
    }
  });

  it('a portable copy is deep, complete and free of project layers', () => {
    const source = { ...mapBlocksLookContent('hex-iris'), room: 'layer', revealLayerId: 'a', facadeLayerId: 'b', regions: [{ role: 'mover', rect: [0, 0, 0.5, 0.5] }] };
    const copy = portableMapBlocksContent(source);
    expect(copy).toMatchObject({ room: 'glow', revealLayerId: null, facadeLayerId: null, layout: 'hex' });
    expect(copy.regions).not.toBe(source.regions);
    expect(copy.waveOrigin).not.toBe(source.waveOrigin);
    expect(portableMapBlocksContent(undefined).version).toBe(1);
  });

  it('a library drag payload becomes a clip; a payload without a wall does not', () => {
    const clip = mapBlocksClipFromPayload({ name: 'Hex Iris', mapBlocksContent: mapBlocksLookContent('hex-iris'), mapBlocksLookId: 'hex-iris' })!;
    expect(clip).toMatchObject({ type: 'map-blocks', name: 'Hex Iris', thumbnail: './map-blocks-looks/hex-iris.jpg' });
    expect(mapBlocksClipFromPayload({ name: 'x' })).toBeNull();
  });
});
