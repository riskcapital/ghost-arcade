import { describe, expect, it, vi } from 'vitest';

vi.mock('../stores/settings', () => ({ settings: { subscribe: () => () => {} } }));
vi.mock('../api/native-renderer', () => ({ submitNativeRendererCommands: vi.fn(async () => ({})) }));

import { coreCursorCommand, type CoreCursorInput } from './coreOutputCursor';

const base: CoreCursorInput = {
  show: true, at: { x: 0.5, y: 0.25 }, style: 'reticle', size: 40, thickness: 3, color: '#00ff00', opacity: 1, warp: null,
};

describe('the core output cursor command', () => {
  it('hides when the setting is off or the mouse is off the canvas', () => {
    expect(coreCursorCommand({ ...base, show: false })).toEqual({ type: 'set_output_cursor', visible: false });
    expect(coreCursorCommand({ ...base, at: null })).toEqual({ type: 'set_output_cursor', visible: false });
  });

  it('carries the position and the style from settings', () => {
    expect(coreCursorCommand(base)).toEqual({
      type: 'set_output_cursor', visible: true, x: 0.5, y: 0.25, style: 'reticle', size: 40, thickness: 3, color: '#00ff00', opacity: 1,
    });
  });

  it('lands on the same spot of the picture under the Master Warp', () => {
    const warp = {
      enabled: true,
      mode: 'corners' as const,
      corners: { topLeft: { x: 0.3, y: 0.2 }, topRight: { x: 0.7, y: 0.2 }, bottomLeft: { x: 0.25, y: 0.8 }, bottomRight: { x: 0.75, y: 0.8 } },
    };
    const command = coreCursorCommand({ ...base, at: { x: 0, y: 0 }, warp });
    expect(command.x).toBeCloseTo(0.3);
    expect(command.y).toBeCloseTo(0.2);
  });
});
