'use strict';

/**
 * Schemas for the show-building tools: VJ decks, the Timeline, the
 * Interactive Studio and creative layers (handlers in src/lib/mcp/tools/
 * vjMcp.ts, timelineMcp.ts, interactiveMcp.ts, creativeMcp.ts). Full
 * contracts load through get_schema domains vj, timeline, interactive and
 * creative.
 */

const SHOW_TOOLS = [
  {
    name: 'edit_vj_deck',
    description:
      'VJ decks A and B: list the grid, put a clip in a cell (from a mapping layer you built, an ISF shader, imported '
      + 'media, a GPU shader / Specter or a Map Blocks look or preset), clear it, add or remove the last column or layer, set autopilot, '
      + 'transitions, launch quantization and the crossfader, and fire clips and columns. Edits undo with '
      + 'history_action scope "journal". See get_schema("vj").',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'set_clip', 'clear_clip', 'add_column', 'remove_column', 'add_layer', 'remove_layer', 'set_autopilot',
            'set_transition', 'set_quantization', 'set_crossfader', 'trigger_clip', 'trigger_column', 'stop_all'],
        },
        deck: { type: 'string', enum: ['A', 'B'] },
        layer: { type: 'integer' }, column: { type: 'integer' },
        source: { type: 'object', description: '{ kind: layer, layerId } | { kind: shader, ref, params? } | { kind: media, ref } | { kind: gpu|specter, ref, params? } | { kind: map-blocks, look, params? }' },
        name: { type: 'string' },
        transition: { type: 'object', description: '{ duration s, style }' },
        autopilot: { type: ['object', 'null'] },
        duration: { type: ['number', 'null'] }, style: { type: ['string', 'null'] },
        grid: { type: 'string' },
        enabled: { type: 'boolean' }, value: { type: 'number' },
      },
      required: ['action'],
    },
  },
  {
    name: 'get_timeline',
    description: 'The show Timeline: transport, every row (one per mapping layer) with its clips and fades, audio, sections and cues; includeKeyframes adds the keyframe lanes.',
    inputSchema: { type: 'object', properties: { includeKeyframes: { type: 'boolean' } } },
  },
  {
    name: 'edit_timeline',
    description:
      'Build the show Timeline: rows for layers, clips (ISF shaders, Map Blocks looks, text) with fades, lyric lines '
      + 'from LRC/SRT/plain text on a Text row, keyframes on any layer param, cues, and the transport. One undo step '
      + 'per call (cues undo with scope "journal"). See get_schema("timeline").',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['add_track', 'remove_track', 'add_clip', 'add_lyrics', 'update_clip', 'remove_clip', 'set_keyframe', 'remove_keyframe',
            'transport', 'add_cue', 'remove_cue', 'fire_cue'],
        },
        layerId: { type: 'string' }, trackId: { type: 'string' }, clipId: { type: 'string' }, clipIds: { type: 'array', items: { type: 'string' } },
        media: { type: 'object', description: '{ kind: shader, ref, params? } | { kind: map-blocks, look } | { kind: text, text }' },
        start: { type: 'number' }, duration: { type: 'number' }, fadeIn: { type: 'number' }, fadeOut: { type: 'number' },
        opacity: { type: 'number' }, endBehaviour: { type: 'string', enum: ['stop', 'loop', 'hold'] },
        lrc: { type: 'string' }, lines: { type: 'array', items: { type: 'object' } },
        param: { type: 'string' }, time: { type: 'number' }, value: { type: ['number', 'boolean'] }, easing: { type: 'string' },
        op: { type: 'string', enum: ['play', 'pause', 'stop', 'seek', 'loop'] }, seconds: { type: 'number' }, on: { type: 'boolean' },
        name: { type: 'string' }, timecode: { type: 'number' }, cueId: { type: 'string' }, cueActions: { type: 'array', items: { type: 'object' } },
      },
      required: ['action'],
    },
  },
  {
    name: 'edit_interactive_scene',
    description:
      'An Interactive layer\'s scene: apply a scene preset, add or change objects (shapes on the wall with a role: '
      + 'burns, glass, ledge, solid), add effects that react to objects or to touch, set the look and light, set '
      + 'tracking input, and send virtual touch (attract, throw, ignite, pour …) to test it. One undo step per '
      + 'edit; touch is live only. See get_schema("interactive").',
    inputSchema: {
      type: 'object',
      properties: {
        layerId: { type: 'string' },
        action: {
          type: 'string',
          enum: ['get', 'apply_preset', 'add_object', 'update_object', 'remove_object', 'add_effect', 'update_effect', 'remove_effect',
            'set_look', 'set_input', 'touch'],
        },
        preset: { type: 'string' }, objectId: { type: 'string' }, effectId: { type: 'string' },
        name: { type: 'string' }, points: { type: 'array', items: { type: 'object' } }, role: { type: 'string' }, height: { type: 'number' },
        kind: { type: 'string' }, reactsTo: { type: 'array', items: { type: 'string' } }, params: { type: 'object' },
        emission: { type: 'string', enum: ['continuous', 'pulse', 'burst'] }, enabled: { type: 'boolean' },
        look: { type: 'object' }, input: { type: 'object' },
        point: { type: 'object' }, mode: { type: 'string' }, seconds: { type: 'number' }, strength: { type: 'number' },
      },
      required: ['layerId', 'action'],
    },
  },
  {
    name: 'edit_creative_layer',
    description:
      'Content of Text, Lines, Light Painting, SVG, 3D model and Splat layers: text and lyric looks, lines with '
      + 'strokes and lit looks, light painting strokes with any brush (lit brushes too), SVG markup and style, model '
      + 'looks and transform, splat style. Looks are looks, never a render mode. One undo step. See get_schema("creative").',
    inputSchema: {
      type: 'object',
      properties: {
        layerId: { type: 'string' },
        action: { type: 'string' },
        text: { type: 'string' }, fontSize: { type: 'number' }, color: { type: ['string', 'array'] }, alignment: { type: 'string' },
        look: { type: 'string' }, look3d: { type: ['string', 'null'] },
        points: { type: 'array', items: { type: 'object' } }, closed: { type: 'boolean' },
        stroke: { type: 'object' }, elementId: { type: 'string' },
        brush: { type: 'object' }, durationMs: { type: 'number' }, strokeId: { type: 'string' },
        svg: { type: 'string' }, fillMode: { type: 'string' }, colorMode: { type: 'string' },
        scale: { type: 'number' }, rotationX: { type: 'number' }, rotationY: { type: 'number' }, rotationZ: { type: 'number' },
        positionX: { type: 'number' }, positionY: { type: 'number' }, positionZ: { type: 'number' },
        renderMode: { type: 'string' }, forgeFx: { type: 'string' },
      },
      required: ['layerId', 'action'],
    },
  },
];

module.exports = { SHOW_TOOLS };
