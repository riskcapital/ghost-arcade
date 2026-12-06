/**
 * Settings layout: six groups of sections, what each section is called, its
 * icon, whether what it holds stays on this computer or travels with the
 * project, and the old section ids that still have to land somewhere.
 *
 * Section ids are `group:slug`. Every way in (the sidebar, search, the
 * `ga-settings-section` event, a `#hash` on the URL, the section remembered
 * from last time) goes through resolveSection(), so an id from before the
 * reorganisation still opens the right page, tab and row.
 */

export type SectionId =
  | 'general:appearance' | 'general:workspace'
  | 'output:display' | 'output:sharing' | 'output:recording' | 'output:performance'
  | 'controls:sync' | 'controls:midi' | 'controls:osc' | 'controls:keyboard' | 'controls:mediapipe' | 'controls:kinect' | 'controls:data'
  | 'lighting:leds' | 'lighting:dmx' | 'lighting:projectors'
  | 'automation:schedule' | 'automation:ai'
  | 'system:addons' | 'system:diagnostics';

export type IconName =
  | 'palette' | 'sliders-horizontal' | 'monitor' | 'cast' | 'circle-dot' | 'gauge'
  | 'clock' | 'piano' | 'radio' | 'keyboard' | 'scan-face' | 'person-standing'
  | 'lightbulb' | 'sliders-vertical' | 'projector' | 'calendar-clock' | 'sparkles'
  | 'key-round' | 'wrench' | 'search' | 'x' | 'chevron-right' | 'arrow-up-right' | 'activity';

/**
 * Where a section's settings are kept. `machine`: this computer only.
 * `project`: saved in the .gha file. `mixed`: a bit of both, which the
 * section's own rows spell out.
 */
export type SettingsScope = 'machine' | 'project' | 'mixed';

/** Sub-tabs of the two hub sections. */
export type LedsTab = 'wled' | 'pixelmap' | 'groups';
export type AutomationTab = 'schedule' | 'install';
export type SectionTab = LedsTab | AutomationTab;

export interface SettingsSection {
  id: SectionId;
  label: string;
  icon: IconName;
  /** One sentence under the title. */
  subtitle: string;
  scope: SettingsScope;
  /** Only where the Kinect helper ships (macOS and Windows, not Linux yet). */
  kinectOnly?: boolean;
}

export interface SettingsGroup {
  id: string;
  label: string;
  sections: SettingsSection[];
}

export const SETTINGS_GROUPS: SettingsGroup[] = [
  { id: 'general', label: 'General', sections: [
    { id: 'general:appearance', label: 'Appearance', icon: 'palette', scope: 'machine',
      subtitle: 'Language, interface size, tooltips, theme and accent colours.' },
    { id: 'general:workspace', label: 'Workspace & Editor', icon: 'sliders-horizontal', scope: 'machine',
      subtitle: 'How the canvas responds to your hands, and what new layers start as.' },
  ]},
  { id: 'output', label: 'Output & Capture', sections: [
    { id: 'output:display', label: 'Display & Output', icon: 'monitor', scope: 'mixed',
      subtitle: 'Outputs, the canvas size, and how the picture sits on the projector.' },
    { id: 'output:sharing', label: 'Video Sharing', icon: 'cast', scope: 'machine',
      subtitle: 'Send the output to other apps on this computer or the network.' },
    { id: 'output:recording', label: 'Recording', icon: 'circle-dot', scope: 'machine',
      subtitle: 'What the REC button writes, and where captures go.' },
    { id: 'output:performance', label: 'Performance', icon: 'gauge', scope: 'machine',
      subtitle: 'Render quality, frame rate and memory, and clips that may lag.' },
  ]},
  { id: 'controls', label: 'Controls & Sync', sections: [
    { id: 'controls:sync', label: 'Sync & Timecode', icon: 'clock', scope: 'mixed',
      subtitle: 'Follow or lead tempo and timecode: Ableton Link, MIDI clock, LTC and MTC.' },
    { id: 'controls:midi', label: 'MIDI', icon: 'piano', scope: 'machine',
      subtitle: 'Controllers, MIDI Learn, mappings and controller lights.' },
    { id: 'controls:osc', label: 'OSC', icon: 'radio', scope: 'mixed',
      subtitle: 'Open Sound Control in and out, and its bindings.' },
    { id: 'controls:keyboard', label: 'Keyboard', icon: 'keyboard', scope: 'project',
      subtitle: 'Computer keys as dedicated controls.' },
    { id: 'controls:mediapipe', label: 'Camera & Body', icon: 'scan-face', scope: 'mixed',
      subtitle: 'A webcam as a control input: hands, face, body and gestures.' },
    { id: 'controls:kinect', label: 'Kinect', icon: 'person-standing', scope: 'mixed', kinectOnly: true,
      subtitle: 'A Kinect depth camera as a control input, with air zones.' },
    { id: 'controls:data', label: 'Data Feeds', icon: 'activity', scope: 'machine',
      subtitle: 'Live data (weather, sun and moon, quakes, APIs, sensors) as signals and shader textures.' },
  ]},
  { id: 'lighting', label: 'Lighting & Stage', sections: [
    { id: 'lighting:leds', label: 'LEDs & Pixel Mapping', icon: 'lightbulb', scope: 'project',
      subtitle: 'Drive WLED controllers and Art-Net or sACN fixtures from the composite.' },
    { id: 'lighting:dmx', label: 'DMX Input', icon: 'sliders-vertical', scope: 'mixed',
      subtitle: 'Let a lighting desk drive the show over Art-Net or sACN.' },
    { id: 'lighting:projectors', label: 'Projectors', icon: 'projector', scope: 'project',
      subtitle: 'PJLink power, shutter and input control, with status polling.' },
  ]},
  { id: 'automation', label: 'Automation & AI', sections: [
    { id: 'automation:schedule', label: 'Show Automation', icon: 'calendar-clock', scope: 'mixed',
      subtitle: "The project's show schedule, and running this computer as an installation." },
    { id: 'automation:ai', label: 'AI & MCP', icon: 'sparkles', scope: 'machine',
      subtitle: 'AI providers for shaders and video, and AI control of the app.' },
  ]},
  { id: 'system', label: 'App & System', sections: [
    { id: 'system:addons', label: 'Add-ons & Licence', icon: 'key-round', scope: 'machine',
      subtitle: 'Paid add-ons, trials and your licence.' },
    { id: 'system:diagnostics', label: 'System & Diagnostics', icon: 'wrench', scope: 'machine',
      subtitle: 'Updates, engine health, logs, and resetting preferences.' },
  ]},
];

export const DEFAULT_SECTION: SectionId = 'general:appearance';

/** The groups with sections this platform cannot use left out. */
export function visibleGroups(hasKinect: boolean): SettingsGroup[] {
  return SETTINGS_GROUPS.map((g) => ({ ...g, sections: g.sections.filter((s) => hasKinect || !s.kinectOnly) }));
}

export function allSections(hasKinect = true): SettingsSection[] {
  return visibleGroups(hasKinect).flatMap((g) => g.sections);
}

export function findSection(id: string, hasKinect = true): SettingsSection | null {
  return allSections(hasKinect).find((s) => s.id === id) ?? null;
}

export function groupOf(id: SectionId): SettingsGroup | null {
  return SETTINGS_GROUPS.find((g) => g.sections.some((s) => s.id === id)) ?? null;
}

/** Where an old id or a hash lands: a section, maybe a tab, maybe a row. */
export interface SectionTarget {
  section: SectionId;
  tab?: SectionTab;
  /** A `data-setting` anchor to scroll to and highlight. */
  anchor?: string;
}

/**
 * Old section ids, the short `#hash` names and the ids the guided tour and
 * other panels used. Values may name a tab and a row.
 */
export const SECTION_ALIASES: Record<string, SectionTarget> = {
  // Section ids before the reorganisation.
  'app:appearance': { section: 'general:appearance' },
  'app:updates': { section: 'system:diagnostics', anchor: 'updates' },
  'app:addons': { section: 'system:addons' },
  'output:ndi': { section: 'output:sharing', anchor: 'ndi' },
  'performance:gpu': { section: 'system:diagnostics', anchor: 'engine-health' },
  'performance:render-quality': { section: 'output:performance' },
  'performance:video-decoding': { section: 'output:performance', anchor: 'media-health' },
  recording: { section: 'output:recording' },
  'integrations:midi': { section: 'controls:midi' },
  'integrations:osc': { section: 'controls:osc' },
  'integrations:keyboard': { section: 'controls:keyboard' },
  'integrations:wled': { section: 'lighting:leds', tab: 'wled' },
  'integrations:pixelmap': { section: 'lighting:leds', tab: 'pixelmap' },
  'integrations:dmxinput': { section: 'lighting:dmx' },
  'integrations:mediapipe': { section: 'controls:mediapipe' },
  'integrations:kinect': { section: 'controls:kinect' },
  'show:timecode': { section: 'controls:sync', anchor: 'timecode' },
  'show:schedule': { section: 'automation:schedule', tab: 'schedule' },
  'show:startup': { section: 'automation:schedule', tab: 'install' },
  'show:install': { section: 'automation:schedule', tab: 'install' },
  'show:projectors': { section: 'lighting:projectors' },
  ai: { section: 'automation:ai' },
  // Short #hash names (Settings#performance and friends).
  general: { section: 'general:appearance' },
  appearance: { section: 'general:appearance' },
  workspace: { section: 'general:workspace' },
  output: { section: 'output:display' },
  display: { section: 'output:display' },
  sharing: { section: 'output:sharing' },
  ndi: { section: 'output:sharing', anchor: 'ndi' },
  performance: { section: 'output:performance' },
  updates: { section: 'system:diagnostics', anchor: 'updates' },
  diagnostics: { section: 'system:diagnostics' },
  sync: { section: 'controls:sync' },
  link: { section: 'controls:sync', anchor: 'ableton-link' },
  midi: { section: 'controls:midi' },
  osc: { section: 'controls:osc' },
  keyboard: { section: 'controls:keyboard' },
  wled: { section: 'lighting:leds', tab: 'wled' },
  pixelmap: { section: 'lighting:leds', tab: 'pixelmap' },
  dmxinput: { section: 'lighting:dmx' },
  dmx: { section: 'lighting:dmx' },
  mediapipe: { section: 'controls:mediapipe' },
  kinect: { section: 'controls:kinect' },
  data: { section: 'controls:data' },
  datahub: { section: 'controls:data' },
  timecode: { section: 'controls:sync', anchor: 'timecode' },
  schedule: { section: 'automation:schedule', tab: 'schedule' },
  startup: { section: 'automation:schedule', tab: 'install' },
  install: { section: 'automation:schedule', tab: 'install' },
  projectors: { section: 'lighting:projectors' },
  mcp: { section: 'automation:ai', anchor: 'mcp' },
  addons: { section: 'system:addons' },
};

/**
 * The section (and tab and row) an id points at, whether it is a current
 * section id, an old one, or a hash name. `#` and surrounding spaces are
 * ignored. Null for anything unknown, and for a section this platform does
 * not have (Kinect off macOS).
 */
export function resolveSection(raw: string | null | undefined, hasKinect = true): SectionTarget | null {
  if (typeof raw !== 'string') return null;
  const id = raw.trim().replace(/^#/, '');
  if (!id) return null;
  const direct = findSection(id, hasKinect);
  if (direct) return { section: direct.id };
  const alias = SECTION_ALIASES[id];
  if (!alias) return null;
  if (!findSection(alias.section, hasKinect)) return null;
  return { ...alias };
}

export const SCOPE_LABELS: Record<SettingsScope, { label: string; title: string }> = {
  machine: { label: 'This computer', title: 'Kept on this computer. Not saved in the project file.' },
  project: { label: 'Saved with project', title: 'Saved in the project file, so it travels with the project.' },
  mixed: { label: 'Computer + project', title: 'Some settings here stay on this computer and some are saved with the project. Each card says which.' },
};

/** Scope of what is on screen: the automation hub's tabs differ. */
export function scopeFor(section: SettingsSection, tab: SectionTab | null): SettingsScope {
  if (section.id === 'automation:schedule') return tab === 'install' ? 'machine' : 'project';
  return section.scope;
}

/** The event other panels send to open Settings at a section. */
export const SETTINGS_SECTION_EVENT = 'ga-settings-section';

/**
 * Open Settings, then jump to a section. Accepts any id resolveSection()
 * does. The jump is sent after the open so a closed panel has mounted.
 */
export function openSettingsAt(section: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('open-settings'));
  setTimeout(() => window.dispatchEvent(new CustomEvent(SETTINGS_SECTION_EVENT, { detail: { section } })), 0);
}
