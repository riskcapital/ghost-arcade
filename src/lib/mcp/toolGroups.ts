/**
 * Which permission group each MCP tool belongs to, and which calls change
 * the structure of a show (refused while the output is live with "Lock
 * structural edits while live" on).
 *
 * The same table as electron/mcp-tool-groups.cjs, which decides what the
 * server advertises; the dispatcher (mcpTools.ts) enforces it again here so
 * a call that slips past the server still cannot run. mcpToolGroups.test.ts
 * keeps the two identical.
 */

export type McpGroup = 'observe' | 'operate' | 'author' | 'hardware' | 'presenter';

export const TOOL_GROUPS: Record<McpGroup, readonly string[]> = {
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

export const GROUP_IDS = Object.keys(TOOL_GROUPS) as McpGroup[];
export const DEFAULT_GROUPS: readonly McpGroup[] = ['observe', 'operate', 'author', 'hardware', 'presenter'];

const GROUP_OF = new Map<string, McpGroup>();
for (const group of GROUP_IDS) for (const name of TOOL_GROUPS[group]) GROUP_OF.set(name, group);

export function toolGroupOf(name: string): McpGroup | null {
  return GROUP_OF.get(name) ?? null;
}

export function normalizeGroups(groups: unknown): McpGroup[] {
  const list = Array.isArray(groups) ? groups.filter((g): g is McpGroup => GROUP_IDS.includes(g as McpGroup)) : [...DEFAULT_GROUPS];
  return GROUP_IDS.filter((g) => g === 'observe' || list.includes(g));
}

/** update_layer fields that move or reshape a surface, as opposed to fading it. */
const STRUCTURAL_LAYER_FIELDS = ['corners', 'warpMode', 'meshGrid', 'mask', 'cropRegion', 'contentFit', 'flipH', 'flipV', 'locked'];

/**
 * Does this call change the structure of the show (add, remove, remap,
 * rebuild, undo)? Fading, moving a value, firing a clip and reading are not.
 * Checking custom code and drafting in the agent's private Studio draft are
 * not either: neither reaches the output.
 */
export function isStructuralCall(name: string, input: Record<string, unknown>): boolean {
  switch (name) {
    case 'create_layer': case 'delete_layer': case 'reorder_layers':
    case 'write_deck': case 'create_deck': case 'set_deck_stage':
    // Replaces what a layer shows, or what a deck on the output shows.
    case 'cast_content':
    case 'set_deck_background': case 'add_deck_chart': case 'update_deck_element':
    // A new signal source the show can follow.
    case 'ensure_feed':
    // Loading a song changes what plays; making, changing or deleting one rewrites the set.
    case 'author_audio_lab_song':
      return true;
    case 'edit_audio_lab_track':
      // A mixer move is a fade; clips, patterns, tones, kits and swing change the music.
      return Object.keys(input).some((k) => k !== 'mixer');
    case 'control_audio_lab_live':
      return input.action === 'live_mode';
    case 'manage_link_audio':
      return input.action === 'enable' || input.action === 'disable' || input.action === 'route_input';
    case 'update_layer':
      return STRUCTURAL_LAYER_FIELDS.some((k) => input[k] !== undefined);
    case 'set_layer_source':
      return input.kind !== 'params';
    case 'manage_layer_effects':
      return input.action === 'add' || input.action === 'remove' || input.action === 'reorder';
    case 'bind_signal':
      return input.action === 'set' || input.action === 'remove' || input.action === 'set_auto' || input.action === 'clear_auto';
    case 'history_action':
      return input.action === 'undo' || input.action === 'redo' || input.action === 'undo_agent_batch';
    case 'write_apparition_graph':
      return input.target === 'layer' || Array.isArray(input.stageInstances) || input.openInStudio === true;
    case 'control_ableton_live':
      return input.action === 'setup_set' || input.action === 'set_locators';
    case 'patch_audio_lab_cables':
      return input.action === 'add' || input.action === 'remove';
    case 'link_ableton_visuals':
      return input.action !== 'list';
    case 'edit_vj_deck':
      return ['set_clip', 'clear_clip', 'add_column', 'remove_column', 'add_layer', 'remove_layer'].includes(String(input.action));
    case 'edit_timeline':
      // The transport and firing a cue are playing the show.
      return !['transport', 'fire_cue'].includes(String(input.action));
    case 'edit_interactive_scene':
      // Virtual touch and reading are live input; the scene itself is structure.
      return !['get', 'touch'].includes(String(input.action));
    case 'edit_creative_layer':
      return input.action !== 'list';
    case 'manage_hardware':
      // Opening, closing and re-routing outputs and LED fixtures; blackout stays a live control.
      if (input.area === 'outputs') return !['list', 'set_blackout'].includes(String(input.action));
      if (input.area === 'pixel_map') return ['enable', 'add_fixture', 'update_fixture', 'remove_fixture'].includes(String(input.action));
      return false;
    case 'export_video':
      // An offline render takes over the show's clock.
      return input.action === 'start';
    case 'save_apparition_specter':
    case 'install_custom_code':
      return typeof input.assignToLayerId === 'string' && input.assignToLayerId !== '';
    default:
      return false;
  }
}
