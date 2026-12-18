'use strict';

/**
 * Which permission group each MCP tool belongs to.
 *
 * The person running the app turns groups on and off in Settings > AI
 * control. A tool in a group that is off is not advertised and cannot be
 * called. Observe is always on: it only reads.
 *
 *   observe    read state, signals, schemas and frames
 *   operate    play the show: faders, clips, layer values, undo
 *   author     build things: layers, mapping, FX, Apparition, custom code
 *   hardware   LEDs and data feeds that reach outside the app
 *   presenter  Stage Presenter decks (also needs Stage Presenter turned on)
 *
 * src/lib/mcp/toolGroups.ts holds the same table for the renderer, which
 * enforces it again; mcpToolGroups.test.ts keeps the two identical.
 */

const TOOL_GROUPS = {
  observe: [
    'get_state', 'list_controls', 'read_control', 'get_output_frame',
    'list_surfaces', 'list_content', 'get_signals',
    'get_schema', 'get_preview_frame', 'list_media_library', 'get_apparition_graph',
    'get_audio_lab_state', 'get_ableton_state', 'get_timeline',
  ],
  operate: [
    'set_control', 'set_layer', 'cast_content', 'play_audio_lab', 'history_action',
    'control_audio_lab_live', 'control_ableton_live',
  ],
  author: [
    'create_layer', 'delete_layer', 'reorder_layers', 'update_layer', 'set_layer_source',
    'manage_layer_effects', 'bind_signal',
    'write_apparition_graph', 'save_apparition_specter',
    'check_custom_code', 'install_custom_code',
    'author_audio_lab_song', 'edit_audio_lab_track', 'patch_audio_lab_cables', 'link_ableton_visuals',
    'edit_vj_deck', 'edit_timeline', 'edit_interactive_scene', 'edit_creative_layer',
    'manage_project', 'write_show_pad',
  ],
  hardware: ['set_led', 'ensure_feed', 'manage_link_audio', 'manage_hardware', 'export_video'],
  presenter: [
    'get_deck_format', 'list_decks', 'get_deck', 'create_deck', 'write_deck', 'update_deck_element', 'show_deck_slide',
    'list_deck_templates', 'get_background_shader_rules', 'check_background_shader', 'set_deck_background', 'add_deck_chart',
    'set_deck_stage',
  ],
};

const GROUP_IDS = Object.keys(TOOL_GROUPS);

/** Groups on when nothing has been chosen yet: everything the app offered before groups existed. */
const DEFAULT_GROUPS = ['observe', 'operate', 'author', 'hardware', 'presenter'];

const GROUP_OF = new Map();
for (const [group, names] of Object.entries(TOOL_GROUPS)) {
  for (const name of names) GROUP_OF.set(name, group);
}

function groupOf(name) {
  return GROUP_OF.get(name) || null;
}

/** A clean list of group ids; observe is always in it. */
function normalizeGroups(groups) {
  const list = Array.isArray(groups) ? groups.filter((g) => GROUP_IDS.includes(g)) : DEFAULT_GROUPS;
  return GROUP_IDS.filter((g) => g === 'observe' || list.includes(g));
}

/**
 * How long main waits for the renderer to answer a call. Most answer within
 * a frame readback; the ones that render and judge on the GPU (a test render
 * and a thumbnail, a settled preview, a trial run) can take 15 s or more, and
 * a client that gave up on one before it finished would see a failure for a
 * save that then happened.
 */
const SLOW_TOOLS = new Set(['save_apparition_specter', 'write_apparition_graph', 'get_preview_frame', 'check_custom_code', 'install_custom_code', 'check_background_shader', 'set_deck_background']);
function callTimeoutMs(name) {
  return SLOW_TOOLS.has(name) ? 60_000 : 20_000;
}

module.exports = { TOOL_GROUPS, GROUP_IDS, DEFAULT_GROUPS, groupOf, normalizeGroups, callTimeoutMs };
