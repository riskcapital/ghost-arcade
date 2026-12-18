/**
 * What Settings search finds: every setting by its title, plus the words
 * people search for it by ("spout", "bpm", "keys"). Each entry names the
 * section, maybe a hub tab, and the `data-setting` anchor of its row, which
 * the panel scrolls to and highlights.
 */
import { findSection, groupOf, type SectionId, type SectionTab } from './sections';

export interface SearchEntry {
  section: SectionId;
  /** Shown in results. */
  label: string;
  /** Other words that find it. Lower case. */
  keywords?: string;
  tab?: SectionTab;
  anchor?: string;
}

export const SETTINGS_SEARCH_INDEX: SearchEntry[] = [
  // General
  { section: 'general:appearance', label: 'Language', anchor: 'language', keywords: 'translation english spanish german french japanese italian portuguese locale' },
  { section: 'general:appearance', label: 'Interface size', anchor: 'interface-size', keywords: 'scale zoom ui size text bigger smaller dpi' },
  { section: 'general:appearance', label: 'Tooltips', anchor: 'tooltips', keywords: 'help hover hints' },
  { section: 'general:appearance', label: 'Theme', anchor: 'theme', keywords: 'skin look style dark arcade studio fonts' },
  { section: 'general:appearance', label: 'Accent colours', anchor: 'accent', keywords: 'color colour scheme highlight' },
  { section: 'general:workspace', label: 'Zoom speed', anchor: 'zoom-speed', keywords: 'canvas trackpad pinch scroll wheel' },
  { section: 'general:workspace', label: 'Two-finger scroll', anchor: 'scroll-gesture', keywords: 'trackpad pan zoom gesture' },
  { section: 'general:workspace', label: 'Snap to layers and canvas edges', anchor: 'snap', keywords: 'snapping magnet align' },
  { section: 'general:workspace', label: 'Warp drag precision', anchor: 'warp-granularity', keywords: 'granularity pixel snap mapping corner handle' },
  { section: 'general:workspace', label: 'Default layer shader', anchor: 'default-shader', keywords: 'new layer grid' },
  { section: 'general:workspace', label: 'New layer placement', anchor: 'layer-placement', keywords: 'order top bottom' },
  { section: 'general:workspace', label: 'Safe mode', anchor: 'safe-mode', keywords: 'confirm delete undo protection' },
  { section: 'general:workspace', label: 'Reverse VJ layout', anchor: 'reverse-vj', keywords: 'right handed mirror flip' },
  // Output & capture
  { section: 'output:display', label: 'Outputs', anchor: 'outputs', keywords: 'go live projector fullscreen output window screens' },
  { section: 'output:display', label: 'Rig setup', anchor: 'rig-setup', keywords: 'multi screen displays projectors assign identify' },
  { section: 'output:display', label: 'Canvas resolution', anchor: 'canvas-resolution', keywords: 'canvas size 4k 1080p custom match output display aspect' },
  { section: 'output:display', label: 'Output rotation', anchor: 'rotation', keywords: 'portrait rotate 90 180' },
  { section: 'output:display', label: 'Input crop', anchor: 'crop', keywords: 'crop region' },
  { section: 'output:display', label: 'Show cursor on output', anchor: 'show-cursor', keywords: 'mouse pointer crosshair reticle' },
  { section: 'output:sharing', label: 'Syphon / Spout output', anchor: 'spout', keywords: 'syphon spout texture share obs resolume madmapper sender' },
  { section: 'output:sharing', label: 'NDI output', anchor: 'ndi', keywords: 'ndi network stream sender' },
  { section: 'output:recording', label: 'Recording format', anchor: 'recording-format', keywords: 'rec codec prores hap h264 mp4 mov alpha' },
  { section: 'output:recording', label: 'Include audio', anchor: 'include-audio', keywords: 'sound mic record' },
  { section: 'output:recording', label: 'Audio bitrate', anchor: 'audio-bitrate', keywords: 'sound quality kbps aac' },
  { section: 'output:recording', label: 'Ask where to save', anchor: 'auto-download', keywords: 'save dialog download auto' },
  { section: 'output:recording', label: 'Capture quality', anchor: 'capture-quality', keywords: 'bitrate camera media tray' },
  { section: 'output:recording', label: 'Screenshot folder', anchor: 'save-location', keywords: 'save location folder directory' },
  { section: 'output:performance', label: 'Shader quality', anchor: 'shader-quality', keywords: 'render scale resolution gpu lag slow' },
  { section: 'output:performance', label: 'GPU instrument budget', anchor: 'gpu-budget', keywords: 'particles performance gpu' },
  { section: 'output:performance', label: 'Render resolution', anchor: 'render-resolution', keywords: '3d apparition native full resolution render scale governor' },
  { section: 'output:performance', label: 'Output frame rate', anchor: 'frame-rate', keywords: 'fps 60 30 24 framerate' },
  { section: 'output:performance', label: 'Video memory', anchor: 'video-memory', keywords: 'vram memory gpu stutter' },
  { section: 'output:performance', label: 'Clips that may lag', anchor: 'media-health', keywords: 'convert smooth playback hardware decode codec' },
  { section: 'output:performance', label: 'Hardware decoding', anchor: 'decode-table', keywords: 'decode codec hap prores h264 hevc' },
  // Controls & sync
  { section: 'controls:sync', label: 'Show timecode', anchor: 'timecode', keywords: 'ltc mtc smpte chase follow timeline' },
  { section: 'controls:sync', label: 'Ableton Link', anchor: 'ableton-link', keywords: 'link bpm tempo sync serato rekordbox live' },
  { section: 'controls:sync', label: 'Audio Lab output trim', anchor: 'link-trim', keywords: 'latency offset link' },
  { section: 'controls:sync', label: 'MIDI clock', anchor: 'midi-clock', keywords: 'clock bpm tempo sync ppqn' },
  { section: 'controls:sync', label: 'Receive MIDI clock', anchor: 'clock-in', keywords: 'clock in bpm' },
  { section: 'controls:sync', label: 'Send MIDI clock', anchor: 'clock-out', keywords: 'clock out drum machine' },
  { section: 'controls:midi', label: 'MIDI inputs', anchor: 'midi-inputs', keywords: 'controller device band keys' },
  { section: 'controls:midi', label: 'Native MIDI', anchor: 'native-midi', keywords: 'virtual ports daw' },
  { section: 'controls:midi', label: 'MIDI Learn', anchor: 'midi-learn', keywords: 'learn map controller knob fader' },
  { section: 'controls:midi', label: 'MIDI mappings', anchor: 'midi-mappings', keywords: 'mappings unlearn clear remove' },
  { section: 'controls:midi', label: 'Controller lights', anchor: 'controller-lights', keywords: 'launchpad apc leds pads feedback' },
  { section: 'controls:osc', label: 'OSC listener', anchor: 'osc-listener', keywords: 'osc touchosc lemur udp port' },
  { section: 'controls:osc', label: 'OSC feedback', anchor: 'osc-feedback', keywords: 'send output host' },
  { section: 'controls:osc', label: 'Pro DJ Link template', anchor: 'osc-template', keywords: 'beat link trigger dj template' },
  { section: 'controls:osc', label: 'OSC bindings', anchor: 'osc-bindings', keywords: 'address path learn' },
  { section: 'controls:keyboard', label: 'Keyboard control', anchor: 'keyboard', keywords: 'keys hotkeys shortcuts bindings' },
  { section: 'controls:keyboard', label: 'Keyboard bindings', anchor: 'keyboard-bindings', keywords: 'keys trigger toggle nudge' },
  { section: 'controls:mediapipe', label: 'Camera & Body', anchor: 'mediapipe', keywords: 'mediapipe webcam hands face body gestures tracking' },
  { section: 'controls:kinect', label: 'Kinect', anchor: 'kinect', keywords: 'depth xbox zones body' },
  { section: 'controls:data', label: 'Data feeds', anchor: 'datahub', keywords: 'data weather sun moon earthquake space api json websocket mqtt sensors csv feeds datatex' },
  // Lighting & stage
  { section: 'lighting:leds', tab: 'wled', label: 'WLED controllers', anchor: 'wled', keywords: 'wled leds strip udp' },
  { section: 'lighting:leds', tab: 'pixelmap', label: 'Art-Net / sACN pixel mapping', anchor: 'pixelmap', keywords: 'artnet sacn e1.31 fixtures universes pixel mapping dmx out' },
  { section: 'lighting:leds', tab: 'groups', label: 'Fixture groups', anchor: 'led-groups', keywords: 'led groups fx chase strobe' },
  { section: 'lighting:dmx', label: 'DMX input', anchor: 'dmx', keywords: 'dmx desk lighting console artnet sacn' },
  { section: 'lighting:projectors', label: 'Projectors (PJLink)', anchor: 'projectors', keywords: 'pjlink power shutter projector' },
  // Automation & AI
  { section: 'automation:schedule', tab: 'schedule', label: 'Project schedule', anchor: 'schedule', keywords: 'show times daily weekly calendar' },
  { section: 'automation:schedule', tab: 'install', label: 'Installation mode', anchor: 'install', keywords: 'kiosk autostart boot login playlist watchdog unattended museum' },
  { section: 'automation:ai', label: 'Shader AI provider', anchor: 'ai-shader-provider', keywords: 'ai generate shader' },
  { section: 'automation:ai', label: 'Video AI provider', anchor: 'ai-video-provider', keywords: 'ai video generate' },
  { section: 'automation:ai', label: 'Claude API key', anchor: 'ai-claude', keywords: 'anthropic claude key keys api' },
  { section: 'automation:ai', label: 'Gemini API key', anchor: 'ai-gemini', keywords: 'google gemini omni veo key keys api' },
  { section: 'automation:ai', label: 'Luma API key', anchor: 'ai-luma', keywords: 'luma ray dream machine key keys api' },
  { section: 'automation:ai', label: 'AI control (MCP)', anchor: 'mcp', keywords: 'mcp claude desktop ai agent token server' },
  // App & system
  { section: 'system:addons', label: 'Add-ons', anchor: 'addons', keywords: 'audio lab trial buy purchase licence' },
  { section: 'system:addons', label: 'Licence', anchor: 'addons', keywords: 'license licence key activate seat deactivate' },
  { section: 'system:diagnostics', label: 'Check for updates', anchor: 'updates', keywords: 'update version download release' },
  { section: 'system:diagnostics', label: 'App code', anchor: 'app-code', keywords: 'revert rollback built in code update' },
  { section: 'system:diagnostics', label: 'Engine health', anchor: 'engine-health', keywords: 'renderer gpu adapter native metal vulkan' },
  { section: 'system:diagnostics', label: 'Logs', anchor: 'logs', keywords: 'errors log folder bug report diagnostics' },
  { section: 'system:diagnostics', label: 'Reset preferences', anchor: 'reset', keywords: 'reset defaults factory clear' },
];

export interface SearchResult extends SearchEntry {
  /** "Group › Section" */
  breadcrumb: string;
  score: number;
}

function normalize(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9.]+/g, ' ').trim();
}

/** Characters of `needle` in order inside `hay` (a loose "fuzzy" match). */
function subsequence(needle: string, hay: string): boolean {
  let i = 0;
  for (const c of hay) if (c === needle[i]) i++;
  return i === needle.length;
}

/** Score one entry for a query of one or more words. 0 = no match. */
export function scoreEntry(entry: SearchEntry, query: string, sectionLabel = ''): number {
  const words = normalize(query).split(' ').filter(Boolean);
  if (!words.length) return 0;
  const label = normalize(entry.label);
  const keywords = normalize(entry.keywords ?? '');
  const section = normalize(sectionLabel);
  let total = 0;
  for (const word of words) {
    let best = 0;
    if (label === word) best = 100;
    else if (label.startsWith(word)) best = 80;
    else if (label.split(' ').some((w) => w.startsWith(word))) best = 60;
    else if (keywords.split(' ').some((w) => w.startsWith(word))) best = 45;
    else if (section.split(' ').some((w) => w.startsWith(word))) best = 30;
    else if (label.includes(word) || keywords.includes(word)) best = 20;
    else if (word.length >= 3 && subsequence(word, label.replace(/ /g, ''))) best = 8;
    if (!best) return 0;
    total += best;
  }
  return total;
}

/** Matching settings, best first. `hasKinect` false leaves out the Kinect section (Linux). */
export function searchSettings(query: string, hasKinect = true, limit = 12): SearchResult[] {
  const results: SearchResult[] = [];
  for (const entry of SETTINGS_SEARCH_INDEX) {
    const section = findSection(entry.section, hasKinect);
    if (!section) continue;
    const score = scoreEntry(entry, query, section.label);
    if (!score) continue;
    const group = groupOf(entry.section);
    results.push({ ...entry, score, breadcrumb: `${group?.label ?? ''} › ${section.label}` });
  }
  results.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
  return results.slice(0, limit);
}
