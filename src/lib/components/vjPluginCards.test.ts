import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { getAllPlugins } from '../plugins/registry';
import { isNativePluginId } from '../renderer/nativePluginInventory';

/**
 * The VJ Plugins tab offers only plugins the native core draws, as the
 * editor's Plugins tab (MediaTray) does. A non-native card dropped a clip
 * that stayed blank on the deck.
 */
describe('VJ plugin cards', () => {
  it('filters the registry through the native plugin inventory, like MediaTray', () => {
    const panel = readFileSync('src/lib/components/VJModePanel.svelte', 'utf8');
    expect(panel).toContain('...getAllPlugins().filter((p) => isNativePluginId(p.id)).map((p): VJPluginCard => ({');
    const tray = readFileSync('src/lib/components/MediaTray.svelte', 'utf8');
    expect(tray).toContain('getAllPlugins().filter((plugin) => isNativePluginId(plugin.id))');
  });

  it('keeps the native plugins and drops the ones without a native graph', () => {
    const offered = getAllPlugins().filter((p) => isNativePluginId(p.id)).map((p) => p.id);
    expect(offered).toEqual(expect.arrayContaining(['ghostfx', 'handfx', 'musicstudio', 'analog-synth']));
    for (const id of ['fluidgen', 'particles3d', 'ghostpilot', 'hydra', 'wavejs', 'audiomotion']) {
      expect(offered).not.toContain(id);
    }
  });
});
