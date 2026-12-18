'use strict';

/**
 * MCP server, so an external AI client can operate Ghost Arcade.
 *
 * Hosted in the main process over HTTP rather than stdio. Stdio assumes the
 * client spawns the server and owns its lifetime; Ghost Arcade is a
 * long-running GUI that is already open when a client wants to talk to it, so
 * the app hosts and the client connects.
 *
 * Tools execute in the RENDERER, because that is where the stores live. Main
 * owns the socket and forwards each call across IPC, which is why every tool
 * here is a thin pass-through: the real surface is src/lib/mcp/mcpTools.ts.
 *
 * Two safety properties matter more than anything else here. This port can
 * black out a live show, so it binds to loopback only and every request must
 * carry a bearer token generated at enable time. Neither is a substitute for
 * the other: loopback keeps the network out, the token keeps other local
 * processes out.
 *
 * The token is checked with the same code as the LAN remote's pairing token
 * (server/pairing.cjs) but is not that token: see the note in main.js.
 */

const http = require('http');
const { randomUUID } = require('crypto');
const { bearerToken, tokensEqual } = require('../server/pairing.cjs');
const { AUTHORING_TOOLS } = require('./mcp-authoring-tools.cjs');
const { MUSIC_TOOLS } = require('./mcp-music-tools.cjs');
const { SHOW_TOOLS } = require('./mcp-show-tools.cjs');
const { PRODUCTION_TOOLS } = require('./mcp-production-tools.cjs');
const { TOOL_GROUPS, groupOf, normalizeGroups } = require('./mcp-tool-groups.cjs');

const HOST = '127.0.0.1';

/** Tool schemas. Kept beside the server so a client sees them without the
 *  renderer having to be up yet. */
const TOOLS = [
  {
    name: 'get_state',
    description:
      'What is loaded and what is playing: both decks, each layer\'s opacity, '
      + 'blend, solo/mute, which clip is live, and what sits in each grid cell. '
      + 'Start here before changing anything.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_controls',
    description:
      'The control-path vocabulary: every family of parameter that can be set, '
      + 'with its range. Ghost Arcade addresses everything through paths like '
      + 'vj:0:opacity, and this is the map of them.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'set_control',
    description:
      'Set any control path. This is the main way to operate the app: fire a '
      + 'clip, move a fader, launch a column, cross-fade, set tempo. Call '
      + 'list_controls first to see the vocabulary.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'e.g. vj:0:opacity, vj:column:2, vj:crossfader:value' },
        value: { type: 'number', description: 'Usually 0..1. Triggers fire on any value above 0.' },
        layerId: { type: 'string', description: 'Optional: aim a map:… path at this mapping layer (from list_surfaces) instead of the selected one.' },
      },
      required: ['path', 'value'],
    },
  },
  {
    name: 'read_control',
    description:
      'Read one control path back. Not every path is readable; the ones that '
      + 'are cover the mixer, clip and column state, and video transport.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
  },
  {
    name: 'get_output_frame',
    description:
      'A PNG of what is on the output right now. Use it to check the result of '
      + 'a change: layer values alone do not tell you whether a composition '
      + 'reads, and this is the only way to actually see the work.',
    inputSchema: { type: 'object', properties: {} },
  },
  // Agent tools (src/lib/mcp/agentTools.ts): address a surface by id, see
  // its inputs, put content on it, run an LED strip, read the sensors.
  {
    name: 'list_surfaces',
    description:
      'Every mapping layer (id, name, opacity, what it plays and, for a shader, each input with its '
      + 'range and current value), every LED controller and the LED effects. Start here.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_content',
    description:
      'What can be cast onto a layer: the curated catalog (tagged by energy tier, mood, texture and '
      + 'render cost) and the LED patterns agents may use. all=true adds the whole ISF library.',
    inputSchema: { type: 'object', properties: { all: { type: 'boolean' } } },
  },
  {
    name: 'set_layer',
    description:
      'Change one mapping layer by id: opacity 0..1, visible, and shader input values '
      + '{ name: number | boolean | [r,g,b(,a)] | "#rrggbb" | [x,y] }. Values are clamped to each '
      + 'input\'s range; unknown inputs are reported back, not applied.',
    inputSchema: {
      type: 'object',
      properties: {
        layerId: { type: 'string' },
        opacity: { type: 'number' },
        visible: { type: 'boolean' },
        values: { type: 'object' },
        glideSeconds: { type: 'number', description: 'Move opacity and values there over this many seconds (0..120) instead of jumping.' },
      },
      required: ['layerId'],
    },
  },
  {
    name: 'cast_content',
    description:
      'Put a shader on a mapping layer: a catalog id (with an optional mood: dark, warm, cool, acid, '
      + 'mono) or an ISF file name from list_content, with optional starting values and opacity. '
      + 'Returns the new inputs and their ranges.',
    inputSchema: {
      type: 'object',
      properties: {
        layerId: { type: 'string' },
        catalogId: { type: 'string' },
        mood: { type: 'string', enum: ['dark', 'warm', 'cool', 'acid', 'mono'] },
        ref: { type: 'string' },
        values: { type: 'object' },
        opacity: { type: 'number' },
      },
      required: ['layerId'],
    },
  },
  {
    name: 'set_led',
    description:
      'Run one LED controller: brightness (capped at 0.85), source (picture, fx or auto), and the '
      + 'agent effect on it: pattern (from list_content; strobing patterns are refused), color, '
      + 'secondaryColor, fallbackColor ("#rrggbb"), speed and amount 0..1, active.',
    inputSchema: {
      type: 'object',
      properties: {
        controllerId: { type: 'string' },
        brightness: { type: 'number' },
        source: { type: 'string', enum: ['picture', 'fx', 'auto'] },
        pattern: { type: 'string' },
        color: { type: 'string' },
        secondaryColor: { type: 'string' },
        fallbackColor: { type: ['string', 'null'] },
        speed: { type: 'number' },
        amount: { type: 'number' },
        active: { type: 'boolean' },
      },
      required: ['controllerId'],
    },
  },
  {
    name: 'get_signals',
    description:
      'Read live signals 0..1: audio (audio:level, audio:bass, audio:beat…), sensors (sensor:kinect.body.present, '
      + 'sensor:cam.face.smile…) and data feeds (data:<feed>.<field>). Without names, lists what is available.',
    inputSchema: {
      type: 'object',
      properties: { names: { type: 'array', items: { type: 'string' } } },
    },
  },
  {
    name: 'ensure_feed',
    description:
      'Register (or update) a DataHub WebSocket feed from a program on this machine, so its 0..1 values '
      + 'arrive as data:<id>.<field> signals that signal-bus routes can follow with smoothing. Loopback URLs only.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: '2-16 lowercase letters/digits, e.g. "agents".' },
        url: { type: 'string', description: 'ws://127.0.0.1:<port>/<path>' },
        fields: { type: 'array', items: { type: 'string' }, description: 'Top-level keys of each JSON message, each a 0..1 number.' },
        smoothingMs: { type: 'number', description: 'Slew time constant (default 800).' },
        label: { type: 'string' },
      },
      required: ['id', 'url', 'fields'],
    },
  },
  {
    name: 'play_audio_lab',
    description:
      'Play Audio Lab: fire a dub shot you design, throw a recording into a dub echo, or play a note. '
      + 'Without arguments, lists the sounds, echoes and instruments. Saved pads are never changed; notes '
      + 'let go by themselves. Audio Lab must be unlocked on this computer.',
    inputSchema: {
      type: 'object',
      properties: {
        slot: { type: 'integer', description: '0-7: each has its own echo. Use one per agent.' },
        velocity: { type: 'number', description: '0..1' },
        dub: {
          type: 'object',
          description:
            'sound (e.g. thunder, boom, ping, riser, tapestop), echo (tape, digital, pingpong, spring, swell), '
            + 'every (1/16 … 1 bar), feedback 0..0.9, pitch -24..24, tone 0 dark..1 bright, fade 0..1 tail length, '
            + 'mix 0..1, level 0..0.8; with voiceUrl also seconds: how much of its end to throw.',
        },
        voiceUrl: { type: 'string', description: 'http://127.0.0.1:… of a WAV to throw into the echo instead of dub.sound.' },
        note: {
          type: 'object',
          description: 'instrument (dubbass, siren, synth, keys, drone, bowls), pitch 0..1 (kept in the studio key), seconds 0.1..12.',
        },
        stop: { type: 'boolean', description: 'true: let every agent note go and silence the agents\' echoes.' },
      },
    },
  },
  // Discovery, layers, Apparition and custom code (src/lib/mcp/tools/).
  ...AUTHORING_TOOLS,
  // Audio Lab and Ableton Live (src/lib/mcp/tools/audioLabMcp.ts, abletonMcp.ts).
  ...MUSIC_TOOLS,
  // VJ decks, the Timeline, Interactive and creative layers.
  ...SHOW_TOOLS,
  // Outputs, Sims, LEDs, renders, the project file and Show Pads.
  ...PRODUCTION_TOOLS,
  // Stage Presenter: decks are slides that play on a layer. These design and
  // build decks; moving through a deck in front of an audience stays with the
  // person presenting.
  {
    name: 'get_deck_format',
    description:
      'How a presentation deck is written: the JSON shape, layouts, text styles, '
      + 'numbers, builds (clicks) and animations. Read it before writing a deck.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_decks',
    description: 'The presentation decks in the project: each one\'s layer id, name, slide count and which slide it is on.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_deck',
    description: 'One deck as JSON, with every slide and element id. Read it before changing a deck.',
    inputSchema: {
      type: 'object',
      properties: { layerId: { type: 'string', description: 'From list_decks.' } },
      required: ['layerId'],
    },
  },
  {
    name: 'create_deck',
    description:
      'Add a new deck layer. Give a whole deck (see get_deck_format), a template id, or '
      + 'neither for a starter deck. Returns the layer id and anything that had to be fixed.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        template: { type: 'string', description: 'Start from a template id (list_deck_templates) instead of a deck.' },
        deck: { type: 'object', description: 'A complete deck, as get_deck_format describes.' },
      },
    },
  },
  {
    name: 'write_deck',
    description:
      'Replace a deck with a complete new version (keep the ids of slides and elements '
      + 'that stay). Undo in the app brings the previous one back. Returns anything that had to be fixed.',
    inputSchema: {
      type: 'object',
      properties: { layerId: { type: 'string' }, deck: { type: 'object' } },
      required: ['layerId', 'deck'],
    },
  },
  {
    name: 'update_deck_element',
    description:
      'Change some fields of one element by its id, e.g. { "text": "…" } or '
      + '{ "value": 18.4, "build": 2 }. Cheaper than write_deck for small edits.',
    inputSchema: {
      type: 'object',
      properties: { layerId: { type: 'string' }, elementId: { type: 'string' }, changes: { type: 'object' } },
      required: ['layerId', 'elementId', 'changes'],
    },
  },
  {
    name: 'show_deck_slide',
    description:
      'Put a slide on the output, every build in, so get_output_frame shows how it '
      + 'looks. Refused while the deck is being presented.',
    inputSchema: {
      type: 'object',
      properties: { layerId: { type: 'string' }, slide: { type: 'number', description: 'Counted from 1.' } },
      required: ['layerId', 'slide'],
    },
  },
  {
    name: 'list_deck_templates',
    description: 'Ready-made decks (keynote, launch, investor update, data story, …) to start from with create_deck.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_background_shader_rules',
    description:
      'How to write an animated slide background in GLSL that follows the deck\'s brand colours, '
      + 'with the built-in backgrounds and an example. Read it before writing a custom background.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'check_background_shader',
    description: 'Compile a custom background shader and get the compiler\'s errors, before setting it.',
    inputSchema: {
      type: 'object',
      properties: { code: { type: 'string', description: 'GLSL defining vec3 background(vec2 uv, float t).' } },
      required: ['code'],
    },
  },
  {
    name: 'set_deck_background',
    description:
      'Set the animated background of a whole deck, or of one slide: a built-in shader by id, '
      + 'or { "kind": "shader", "shader": "custom", "code": "…" } (it is compiled first), or { "kind": "solid" }.',
    inputSchema: {
      type: 'object',
      properties: {
        layerId: { type: 'string' },
        slide: { type: 'number', description: 'Counted from 1. Leave out for the whole deck.' },
        backdrop: { type: 'object', description: '{ kind, shader, code, speed 0..2, intensity 0..1, vignette 0..1, grain 0..1 }' },
      },
      required: ['layerId', 'backdrop'],
    },
  },
  {
    name: 'add_deck_chart',
    description:
      'Turn a table into a chart on a slide: the best chart type is chosen (or give chartType), the '
      + 'largest value highlighted, and a one-line insight returned to use as a title.',
    inputSchema: {
      type: 'object',
      properties: {
        layerId: { type: 'string' },
        slide: { type: 'number', description: 'Counted from 1.' },
        table: { type: 'array', description: 'Rows of cells; first row headers, first column labels.', items: { type: 'array' } },
        title: { type: 'string' },
        chartType: { type: 'string', enum: ['column', 'bar', 'line', 'area', 'donut', 'progress'] },
      },
      required: ['layerId', 'slide', 'table'],
    },
  },
  {
    name: 'set_deck_stage',
    description:
      'Put a deck on the screens of the room: single (one screen), confidence (one screen and a speaker '
      + 'monitor), wall (a 32:9 LED wall), two, three (three in a row) or wings (a center screen and two '
      + 'smaller side screens). The deck becomes one picture across all of them; its slides are moved onto '
      + 'the screens (columns of three-number and two-column slides get a screen each). Returns the screens '
      + 'and where each sits, 0..1 of the stage, so elements can be placed on a chosen screen.',
    inputSchema: {
      type: 'object',
      properties: {
        layerId: { type: 'string' },
        shape: { type: 'string', enum: ['single', 'confidence', 'wall', 'two', 'three', 'wings'] },
      },
      required: ['layerId', 'shape'],
    },
  },
];

function jsonRpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

/**
 * Minimal MCP over Streamable HTTP.
 *
 * Hand-rolled rather than pulled from the SDK: the surface actually needed is
 * initialize, tools/list and tools/call, and keeping it here means the whole
 * protocol path is inspectable next to the auth that guards it.
 */
// The Stage Presenter tools (src/lib/presenter/deckMcp.ts), offered only
// when the app has Stage Presenter turned on.
const DECK_TOOL_NAMES = new Set(TOOL_GROUPS.presenter);

/**
 * The tools a server offers: those in the groups the person turned on
 * (mcp-tool-groups.cjs), and the deck tools only with Stage Presenter on.
 * Without groups, every group is on, as before groups existed.
 */
function toolsFor({ presenter = true, groups } = {}) {
  const on = new Set(normalizeGroups(groups));
  return TOOLS.filter((t) => {
    const group = groupOf(t.name);
    if (group === 'presenter' && !presenter) return false;
    return group !== null && on.has(group);
  });
}

function createMcpHttpServer({ token, port, callRenderer, onLog, tools = TOOLS }) {
  const log = onLog || (() => {});
  // A function when the offer can change while running (groups toggled in
  // Settings), so turning a group off takes effect without a new token.
  const currentTools = typeof tools === 'function' ? tools : () => tools;

  async function handleRpc(message) {
    const { id, method, params } = message || {};

    switch (method) {
      case 'initialize':
        return {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: params?.protocolVersion || '2025-06-18',
            capabilities: { tools: {} },
            serverInfo: { name: 'ghost-arcade', version: '1.0.0' },
          },
        };

      // Notifications carry no id and expect no response.
      case 'notifications/initialized':
        return null;

      case 'ping':
        return { jsonrpc: '2.0', id, result: {} };

      case 'tools/list':
        return { jsonrpc: '2.0', id, result: { tools: currentTools() } };

      case 'tools/call': {
        const name = params?.name;
        if (!currentTools().some((t) => t.name === name)) {
          return jsonRpcError(id, -32602, groupOf(name)
            ? `Tool ${name} is turned off in Ghost Arcade (Settings > AI control > ${groupOf(name)}).`
            : `Unknown tool: ${name}`);
        }
        try {
          const result = await callRenderer(name, params?.arguments || {});
          const content = [];
          if (result?.text) content.push({ type: 'text', text: result.text });
          if (result?.imageBase64) {
            content.push({ type: 'image', data: result.imageBase64, mimeType: 'image/png' });
          }
          if (content.length === 0) content.push({ type: 'text', text: 'Done.' });
          return { jsonrpc: '2.0', id, result: { content, isError: !!result?.isError } };
        } catch (err) {
          // Surfaced as a tool error rather than a transport error: the model
          // can read it and try something else, which it cannot do with a 500.
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: `Tool failed: ${err?.message || err}` }],
              isError: true,
            },
          };
        }
      }

      default:
        return jsonRpcError(id, -32601, `Method not found: ${method}`);
    }
  }

  const server = http.createServer((req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(body === undefined ? '' : JSON.stringify(body));
    };

    // Loopback is enforced by the bind address, but a request that arrives
    // claiming another origin is worth refusing outright rather than trusting
    // the bind to have covered it.
    const remote = req.socket.remoteAddress || '';
    if (!remote.includes('127.0.0.1') && !remote.includes('::1')) {
      return send(403, { error: 'forbidden' });
    }

    // Constant-time: a plain !== returns sooner the earlier a guess goes wrong.
    if (!tokensEqual(token, bearerToken(req.headers.authorization))) {
      return send(401, { error: 'unauthorized' });
    }

    if (req.method !== 'POST') {
      return send(405, { error: 'method not allowed' });
    }

    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      // A client that never stops sending should not be able to exhaust memory.
      if (body.length > 8 * 1024 * 1024) req.destroy();
    });
    req.on('end', async () => {
      let message;
      try {
        message = JSON.parse(body);
      } catch {
        return send(400, jsonRpcError(null, -32700, 'Parse error'));
      }
      try {
        const response = await handleRpc(message);
        // A notification gets 202 with no body, per the transport.
        if (response === null) return send(202);
        return send(200, response);
      } catch (err) {
        log(`request failed: ${err?.message || err}`);
        return send(500, jsonRpcError(message?.id, -32603, 'Internal error'));
      }
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, () => {
      log(`listening on http://${HOST}:${port}`);
      resolve(server);
    });
  });
}

module.exports = { createMcpHttpServer, TOOLS, DECK_TOOL_NAMES, TOOL_GROUPS, toolsFor, randomUUID };
