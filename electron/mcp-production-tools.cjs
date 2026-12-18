'use strict';

/**
 * Schemas for outputs, Sims, LEDs, renders, the project file and Show Pads
 * (handlers in src/lib/mcp/tools/hardwareMcp.ts and productionMcp.ts).
 */

const PRODUCTION_TOOLS = [
  {
    name: 'manage_hardware',
    description:
      'Outputs (list, blackout, output window, go live, close all, a screen\'s Spout/Syphon/NDI transport), the Stage '
      + 'Sim and Map Sim (open, preset, camera, lighting, crowd, atmosphere), the LED pixel map (fixtures on the local '
      + 'network, enable, blackout) and DMX input bindings. See get_schema("hardware").',
    inputSchema: {
      type: 'object',
      properties: {
        area: { type: 'string', enum: ['outputs', 'stage_sim', 'map_sim', 'pixel_map', 'dmx_input'] },
        action: { type: 'string' },
        on: { type: 'boolean' }, screenId: { type: 'string' }, transport: { type: ['string', 'null'] },
        preset: { type: 'string' }, camera: { type: 'object' },
        lighting: { type: 'object' }, crowd: { type: 'object' }, atmosphere: { type: 'object' },
        fixtureId: { type: 'string' }, protocol: { type: 'string', enum: ['artnet', 'sacn'] }, name: { type: 'string' },
        pixelCount: { type: 'integer' }, universe: { type: 'integer' }, channel: { type: 'integer' }, address: { type: 'string' },
        enabled: { type: 'boolean' },
      },
      required: ['area', 'action'],
    },
  },
  {
    name: 'export_video',
    description:
      'Render the show offline to a video, optionally as a Perfect Loop (exact or blended), then poll status until '
      + 'it is done for the output path. Writes to the app\'s render folder. action start | status | cancel.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['start', 'status', 'cancel'] },
        durationSeconds: { type: 'number' }, fps: { type: 'integer' }, width: { type: 'integer' }, height: { type: 'integer' },
        codec: { type: 'string', enum: ['h264', 'prores_hq', 'prores_4444', 'hap', 'hap_alpha'] },
        loop: { type: ['string', 'null'], enum: ['exact', 'blended', null] },
        soloLayerId: { type: 'string' }, filename: { type: 'string' },
        startSeconds: { type: 'number', description: 'Where on the Timeline the render starts (default 0).' },
      },
      required: ['action'],
    },
  },
  {
    name: 'manage_project',
    description:
      'The project: info (name, path, unsaved), save (only where the person already saved it), and the 16 snapshot '
      + 'slots (list, save, recall).',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['info', 'save', 'list_snapshots', 'save_snapshot', 'recall_snapshot'] },
        slot: { type: 'integer' }, name: { type: 'string' }, overwrite: { type: 'boolean' },
      },
      required: ['action'],
    },
  },
  {
    name: 'write_show_pad',
    description:
      'Show Pads, the gig cockpit: list, write a whole pad layout (section bars, pads, faders, knobs, XY pads and meters '
      + 'on control paths and signals), delete, or open one. See get_schema("show-pad").',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'write', 'delete', 'open'] },
        pad: { type: 'object' }, padId: { type: 'string' }, songId: { type: 'string' },
      },
      required: ['action'],
    },
  },
];

module.exports = { PRODUCTION_TOOLS };
