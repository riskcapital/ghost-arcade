'use strict';

/**
 * Schemas for the discovery, layer, Apparition and custom-code tools
 * (handlers in src/lib/mcp/tools/*Mcp.ts). Detailed contracts live behind
 * get_schema, so tools/list stays short: an agent loads the part it needs.
 */

const LAYER_TYPES = [
  'interactive', 'media', 'gpu', 'apparition', 'map-blocks', 'text', 'lines', 'svg', 'lightpainting',
  'model3d', 'splat', 'color', 'screen', 'group',
];

const AUTHORING_TOOLS = [
  // ── Discovery and inspection ───────────────────────────────────────────
  {
    name: 'get_schema',
    description:
      'The exact contract for one part of the app: fields, enums, ranges, examples and the rules that apply. '
      + 'Read it before authoring in that area. Domains: layers (types, update fields, corners, masks, blend '
      + 'modes), effects (every effect and its params), signals (sources and target keys), apparition (node '
      + 'catalog, wiring rules, templates; family= filters), shaders (ISF, Three.js and p5.js rules), '
      + 'map-blocks (content params), media (library kinds), groups (permission groups and the live lock), '
      + 'audio-lab (tones, kits, song and clip contract, visual voices, cables; section= filters), ableton (actions and link shapes), vj, timeline, interactive, creative, hardware and show-pad.',
    inputSchema: {
      type: 'object',
      properties: {
        domain: {
          type: 'string',
          enum: ['layers', 'effects', 'signals', 'apparition', 'shaders', 'map-blocks', 'media', 'groups', 'audio-lab', 'ableton', 'vj', 'timeline', 'interactive', 'creative', 'hardware', 'show-pad'],
        },
        section: { type: 'string', description: 'audio-lab only: tones, kits, songs, visual-voices, cables or all.' },
        family: { type: 'string', description: 'apparition only: world, particle, form, deform, look, signal, fx, custom or output.' },
        effectType: { type: 'string', description: 'effects only: one effect\'s params in full.' },
        layerId: { type: 'string', description: 'signals only: the target keys of this layer.' },
      },
      required: ['domain'],
    },
  },
  {
    name: 'get_preview_frame',
    description:
      'A PNG of one thing as the render core draws it: program (the composited stage), layer (one layer on its '
      + 'own, even when hidden), studio (the Apparition draft from write_apparition_graph, never on program), '
      + 'or sim (the Map Sim or Stage Sim). Use it after every change you want to judge.',
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string', enum: ['program', 'layer', 'studio', 'sim'] },
        layerId: { type: 'string', description: 'For target layer.' },
        sim: { type: 'string', enum: ['map', 'stage'], description: 'For target sim (default map).' },
        maxWidth: { type: 'number', description: '64..1920, default 1024.' },
        audio: {
          type: 'object',
          description: 'For target studio: a held moment of music the draft hears (its signals and the preview\'s bands), '
            + 'all 0..1. compareQuiet true returns quiet and this moment side by side, how much the picture moved, '
            + 'both visual scores and the signal values, so audio reactivity can be checked before saving.',
          properties: {
            bass: { type: 'number' }, mid: { type: 'number' }, high: { type: 'number' },
            kick: { type: 'number' }, snare: { type: 'number' }, vocal: { type: 'number' },
            beatPhase: { type: 'number' }, t: { type: 'number', description: 'Seconds on the clock (default 4).' },
            compareQuiet: { type: 'boolean' },
          },
        },
      },
    },
  },
  {
    name: 'history_action',
    description:
      'Undo or redo one step of the project history, or read its status (steps either way, and how many '
      + 'steps the latest agent batch made). Every authoring call is one step, so undo takes back exactly one call.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['undo', 'redo', 'status', 'undo_agent_batch'] },
        scope: { type: 'string', enum: ['project', 'audio-lab', 'journal'], description: 'audio-lab: the Audio Lab\'s own history (clips, patterns, cables). journal: agent edits to VJ decks, cues and Sims, which the project history does not hold. Default project.' },
      },
      required: ['action'],
    },
  },
  {
    name: 'list_media_library',
    description:
      'Everything that can go on a layer: videos and images, ISF shaders (built-in and the user\'s), Apparition '
      + 'Specters, Map Blocks presets, Three.js and p5.js sketches. Each item has the ref set_layer_source takes.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['all', 'video', 'image', 'shader', 'specter', 'map-blocks', 'threejs', 'p5', 'gpu'] },
        query: { type: 'string', description: 'Case-insensitive match on name, category or tags.' },
        limit: { type: 'number', description: '1..500, default 100.' },
      },
    },
  },

  // ── Layers, mapping, FX, signals ───────────────────────────────────────
  {
    name: 'create_layer',
    description:
      'Add a mapping layer of any type with its default content, then optionally place, name and blend it. '
      + 'One undo step. Returns the new layer id. See get_schema("layers").',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: LAYER_TYPES },
        name: { type: 'string' },
        insertIndex: { type: 'number', description: 'Stack position, 0 = top. Default: where new layers go in Settings.' },
        corners: { type: 'object', description: '{ topLeft, topRight, bottomLeft, bottomRight } as {x,y} 0..1, y up.' },
        opacity: { type: 'number' },
        blendMode: { type: 'string' },
        visible: { type: 'boolean' },
        groupId: { type: 'string', description: 'Put it inside this group layer.' },
      },
      required: ['type'],
    },
  },
  {
    name: 'delete_layer',
    description: 'Remove a layer (a group\'s children stay). One undo step.',
    inputSchema: { type: 'object', properties: { layerId: { type: 'string' } }, required: ['layerId'] },
  },
  {
    name: 'reorder_layers',
    description: 'Set the stack order: every layer id, top of the stack first (a group\'s layers stay with it). One undo step.',
    inputSchema: {
      type: 'object',
      properties: { order: { type: 'array', items: { type: 'string' } } },
      required: ['order'],
    },
  },
  {
    name: 'update_layer',
    description:
      'Change a layer\'s placement and look: name, visible, locked, opacity, blendMode, contentFit, cropRegion, '
      + 'corners, warpMode, meshGrid, mask, renderQuality, flipH/flipV. Everything is checked first; an '
      + 'out-of-range value refuses the whole call. One undo step. See get_schema("layers").',
    inputSchema: {
      type: 'object',
      properties: {
        layerId: { type: 'string' },
        name: { type: 'string' },
        visible: { type: 'boolean' },
        locked: { type: 'boolean' },
        opacity: { type: 'number' },
        blendMode: { type: 'string' },
        contentFit: { type: 'string', enum: ['stretch', 'fill', 'crop'] },
        cropRegion: { type: ['object', 'null'] },
        corners: { type: 'object' },
        warpMode: { type: 'string', enum: ['corners', 'mesh', 'none'] },
        meshGrid: { type: 'object', description: '{ rows, cols, points: [[{x,y}…]…] } or { rows, cols } for a fresh grid.' },
        mask: { type: ['object', 'null'], description: '{ shapes: [[{x,y}…]…], inverted?, feather? } or null to remove.' },
        renderQuality: { type: ['number', 'null'] },
        flipH: { type: 'boolean' },
        flipV: { type: 'boolean' },
      },
      required: ['layerId'],
    },
  },
  {
    name: 'set_layer_source',
    description:
      'Put content on a layer: kind media (a video/image from list_media_library), shader (ISF ref from '
      + 'list_media_library), gpu (a GPU shader id), specter (an Apparition system id), map-blocks (a preset id '
      + 'and/or content params), threejs / p5 (a library ref), color (hue/saturation/lightness), or params '
      + 'only to change the current content\'s values. Values are range-checked. One undo step.',
    inputSchema: {
      type: 'object',
      properties: {
        layerId: { type: 'string' },
        kind: { type: 'string', enum: ['media', 'shader', 'gpu', 'specter', 'map-blocks', 'threejs', 'p5', 'color', 'params'] },
        ref: { type: 'string' },
        params: { type: 'object', description: 'Starting or new values, by input name.' },
      },
      required: ['layerId', 'kind'],
    },
  },
  {
    name: 'manage_layer_effects',
    description:
      'The post-FX chain of a layer (or of the whole stage with layerId "stage"): list, add, update, remove, '
      + 'reorder. Params are checked against each effect\'s ranges (get_schema("effects")). One undo step.',
    inputSchema: {
      type: 'object',
      properties: {
        layerId: { type: 'string' },
        action: { type: 'string', enum: ['list', 'add', 'update', 'remove', 'reorder'] },
        effectId: { type: 'string' },
        effectType: { type: 'string' },
        params: { type: 'object' },
        enabled: { type: 'boolean' },
        opacity: { type: 'number' },
        order: { type: 'array', items: { type: 'string' }, description: 'reorder: every effect id, first applied first.' },
      },
      required: ['layerId', 'action'],
    },
  },
  {
    name: 'bind_signal',
    description:
      'Wire a live signal (audio, stems, sensors, data feeds, tempo LFOs) onto a parameter with the signal bus, '
      + 'or set an Auto sweep on an effect or shader param. list / set / remove. Targets come from '
      + 'get_schema("signals", layerId). One undo step.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'set', 'remove', 'set_auto', 'clear_auto'] },
        routeId: { type: 'string' },
        layerId: { type: 'string' },
        targetPath: { type: 'string', description: 'A target key from get_schema("signals").' },
        source: { type: 'string', description: 'e.g. audio:bass, stem:drums, lfo:sine/4, data:<feed>.<field>' },
        mode: { type: 'string', enum: ['env', 'trig', 'add', 'mul'] },
        amount: { type: 'number', description: '-1..1' },
        attackMs: { type: 'number' },
        releaseMs: { type: 'number' },
        curve: { type: 'string', enum: ['linear', 'exp', 'log', 'step'] },
        enabled: { type: 'boolean' },
        effectId: { type: 'string', description: 'set_auto / clear_auto on an effect param.' },
        param: { type: 'string', description: 'set_auto / clear_auto: the param (effect param or shader input).' },
        auto: { type: 'object', description: '{ min, max, speedHz?, mode?: loop|pingpong, timing?: free|beat, cycleBeats? }' },
      },
      required: ['action'],
    },
  },

  // ── Apparition Studio and Stage ────────────────────────────────────────
  {
    name: 'get_apparition_graph',
    description:
      'Read an Apparition node graph: target studio (the Studio open on screen, else the agent draft), layer (the '
      + 'system on an Apparition layer; a Stage layer also lists its objects), template (a starter from '
      + 'get_schema("apparition")), or builtin (a built-in Specter such as an ink world, by specterId).',
    inputSchema: {
      type: 'object',
      properties: {
        target: { type: 'string', enum: ['studio', 'layer', 'template', 'builtin'] },
        layerId: { type: 'string' },
        templateId: { type: 'string' },
        specterId: { type: 'string', description: 'For target builtin: an ink world id (forge-…) or a template id.' },
      },
      required: ['target'],
    },
  },
  {
    name: 'write_apparition_graph',
    description:
      'Write or patch an Apparition graph. target studio: the agent draft (graph, template or patch), compiled '
      + 'and checked, never on program until saved. target layer: compile, check in the render core and put '
      + 'the result on that layer (one undo step). stageInstances replaces a Stage layer\'s objects. '
      + 'Errors come back with node ids; nothing is applied when a check fails.',
    inputSchema: {
      type: 'object',
      properties: {
        builtin: { type: 'string', description: 'Fork a built-in Specter (an ink world id or a template id) as the starting graph.' },
        target: { type: 'string', enum: ['studio', 'layer'] },
        layerId: { type: 'string' },
        graph: { type: 'object', description: 'A whole graph: { label, nodes:[{id,type,values}], wires:[{from:{node,port},to:{node,port}}] }.' },
        template: { type: 'string', description: 'Start the draft from this template id.' },
        patch: {
          type: 'object',
          description: '{ addNodes:[{id?,type,values?}], removeNodes:[id], setValues:{nodeId:{key:value}}, '
            + 'addWires:[{from:"node.port",to:"node.port"}], removeWires:[{from,to}], label? }',
        },
        stageInstances: { type: 'array', description: 'Stage objects: [{ system, label?, place?:{position:[x,y,z],turn,scale}, params? }].' },
        openInStudio: { type: 'boolean', description: 'Also open the draft in Apparition Studio for the person to see.' },
      },
      required: ['target'],
    },
  },
  {
    name: 'save_apparition_specter',
    description:
      'Save the studio draft (or a layer\'s graph) as a Specter in the library, with a thumbnail rendered by '
      + 'the core, after a full core check. Optionally put it on a layer (assignToLayerId, or "new"). Returns its id.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        description: { type: 'string' },
        target: { type: 'string', enum: ['studio', 'layer'] },
        layerId: { type: 'string' },
        assignToLayerId: { type: 'string', description: 'A layer id, or "new" for a new Apparition layer.' },
      },
      required: ['name'],
    },
  },

  // ── Custom code ────────────────────────────────────────────────────────
  {
    name: 'check_custom_code',
    description:
      'Check custom code before installing it. isf: JSON header, then a GLSL compile and the render core\'s own '
      + 'parse, with line numbers. threejs / p5: a syntax check, then a short trial run in a hidden page that '
      + 'reports runtime errors. Read get_schema("shaders") first.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['isf', 'threejs', 'p5'] },
        code: { type: 'string' },
      },
      required: ['kind', 'code'],
    },
  },
  {
    name: 'install_custom_code',
    description:
      'Check, then save custom code into the user\'s library (it appears in the media tray) and optionally put '
      + 'it on a layer. Refused if the check fails. overwrite replaces a library item of yours with the same name.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['isf', 'threejs', 'p5'] },
        name: { type: 'string' },
        code: { type: 'string' },
        description: { type: 'string' },
        overwrite: { type: 'boolean' },
        assignToLayerId: { type: 'string', description: 'A layer id, or "new" for a new layer.' },
      },
      required: ['kind', 'name', 'code'],
    },
  },
];

module.exports = { AUTHORING_TOOLS, LAYER_TYPES };
