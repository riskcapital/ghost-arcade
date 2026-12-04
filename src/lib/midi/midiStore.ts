// MIDI Store - Svelte writable store with localStorage persistence
import { writable, get } from 'svelte/store';
import type { MidiStoreState, MidiMapping, MidiDevice, MidiMappingMode, MidiMessageType } from './midiTypes';
import { mergeMappings } from './mappingFile';
import { mappingHearsDevice, midiInputsInUse } from './midiInputs';
import { STUDIO_SCOPE, studioControl } from '../music/studioControls';

const STORAGE_KEY = 'ghost-arcade_midi_mappings';
const DEVICE_KEY = 'ghost-arcade_midi_device';
const CLOCK_DEVICE_KEY = 'ghost-arcade_midi_clock_device';
const OUTPUT_KEY = 'ghost-arcade_midi_output';
const CLOCK_IN_KEY = 'ghost-arcade_midi_clock_in';
const CLOCK_OUT_KEY = 'ghost-arcade_midi_clock_out';

const LEARN_TO_CLIP_KEY = 'ghost-arcade_midi_learn_to_clip';
function loadLearnToClip(): boolean {
  try { return localStorage.getItem(LEARN_TO_CLIP_KEY) === '1'; } catch { return false; }
}

/** The clip playing where a clip-setting path acts (set by the router, which
 *  can see the clip launcher without an import cycle). */
let learnClipResolver: ((path: string) => string | undefined) | null = null;
export function setLearnClipResolver(fn: (path: string) => string | undefined): void {
  learnClipResolver = fn;
}

function loadMappings(): MidiMapping[] {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) return JSON.parse(stored);
  } catch { /* ignore */ }
  return [];
}

function saveMappings(mappings: MidiMapping[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(mappings));
  } catch { /* ignore */ }
}

function loadSelectedDevice(): string | null {
  try {
    return localStorage.getItem(DEVICE_KEY);
  } catch { return null; }
}

function saveSelectedDevice(id: string | null) {
  try {
    if (id) localStorage.setItem(DEVICE_KEY, id);
    else localStorage.removeItem(DEVICE_KEY);
  } catch { /* ignore */ }
}

function loadSelectedClockDevice(): string | null {
  try {
    return localStorage.getItem(CLOCK_DEVICE_KEY);
  } catch { return null; }
}

function saveSelectedClockDevice(id: string | null) {
  try {
    if (id) localStorage.setItem(CLOCK_DEVICE_KEY, id);
    else localStorage.removeItem(CLOCK_DEVICE_KEY);
  } catch { /* ignore */ }
}

function loadSelectedOutput(): string | null {
  try { return localStorage.getItem(OUTPUT_KEY); } catch { return null; }
}
function saveSelectedOutput(id: string | null) {
  try {
    if (id) localStorage.setItem(OUTPUT_KEY, id);
    else localStorage.removeItem(OUTPUT_KEY);
  } catch { /* ignore */ }
}
function loadClockInEnabled(): boolean {
  try { return localStorage.getItem(CLOCK_IN_KEY) === '1'; } catch { return false; }
}
function saveClockInEnabled(v: boolean) {
  try { localStorage.setItem(CLOCK_IN_KEY, v ? '1' : '0'); } catch { /* ignore */ }
}
function loadClockOutEnabled(): boolean {
  try { return localStorage.getItem(CLOCK_OUT_KEY) === '1'; } catch { return false; }
}
function saveClockOutEnabled(v: boolean) {
  try { localStorage.setItem(CLOCK_OUT_KEY, v ? '1' : '0'); } catch { /* ignore */ }
}

// UUID generator with fallback
function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

function createDefaultLearn(): MidiStoreState['learn'] {
  return {
    active: false,
    targetPath: null,
    targetLabel: null,
    targetMin: 0,
    targetMax: 1,
    targetStep: 0,
    targetMode: 'absolute',
  };
}

function createDefaultState(): MidiStoreState {
  return {
    available: false,
    devices: [],
    outputDevices: [],
    selectedDeviceId: loadSelectedDevice(),
    selectedClockInputId: loadSelectedClockDevice(),
    selectedOutputId: loadSelectedOutput(),
    mappings: loadMappings(),
    learnToClip: loadLearnToClip(),
    editMode: false,
    identifyMode: false,
    learn: createDefaultLearn(),
    lastMessage: null,
    clockInEnabled: loadClockInEnabled(),
    clockInRunning: false,
    clockInBPM: null,
    clockOutEnabled: loadClockOutEnabled(),
  };
}

function createMidiStore() {
  const { subscribe, update } = writable<MidiStoreState>(createDefaultState());

  return {
    subscribe,

    setAvailable: (available: boolean) => update(s => ({ ...s, available })),

    setDevices: (devices: MidiDevice[]) => update(s => ({ ...s, devices })),

    setOutputDevices: (devices: MidiDevice[]) => update(s => ({ ...s, outputDevices: devices })),

    /** `remember: false` is for a stand-in while the chosen input is
     *  unplugged: it is used now but not saved. */
    selectDevice: (deviceId: string | null, remember = true) => {
      if (remember) saveSelectedDevice(deviceId);
      update(s => ({ ...s, selectedDeviceId: deviceId }));
    },

    selectClockInput: (deviceId: string | null) => {
      saveSelectedClockDevice(deviceId);
      update(s => ({ ...s, selectedClockInputId: deviceId }));
    },

    selectOutput: (deviceId: string | null) => {
      saveSelectedOutput(deviceId);
      update(s => ({ ...s, selectedOutputId: deviceId }));
    },

    setClockInEnabled: (enabled: boolean) => {
      saveClockInEnabled(enabled);
      update(s => ({ ...s, clockInEnabled: enabled }));
    },

    // Both are called from the MIDI clock path; skip no-op writes so
    // subscribers (tempo bridge, Link) are not woken for nothing.
    setClockInRunning: (running: boolean) => {
      if (get({ subscribe }).clockInRunning === running) return;
      update(s => ({ ...s, clockInRunning: running }));
    },

    setClockInBPM: (bpm: number | null) => {
      if (get({ subscribe }).clockInBPM === bpm) return;
      update(s => ({ ...s, clockInBPM: bpm }));
    },

    setClockOutEnabled: (enabled: boolean) => {
      saveClockOutEnabled(enabled);
      update(s => ({ ...s, clockOutEnabled: enabled }));
    },

    toggleEditMode: () => update(s => {
      const newEdit = !s.editMode;
      return {
        ...s,
        editMode: newEdit,
        learn: newEdit ? s.learn : createDefaultLearn(),
      };
    }),

    setEditMode: (on: boolean) => update(s => ({
      ...s,
      editMode: on,
      learn: on ? s.learn : createDefaultLearn(),
    })),

    /** Identify mode for the mappings table. Mutually exclusive with edit
     *  mode: both suppress routing, and having two of them on at once would
     *  make it unclear which one turning off restores control. */
    setIdentifyMode: (on: boolean) => update(s => ({
      ...s,
      identifyMode: on,
      editMode: on ? false : s.editMode,
      learn: on ? createDefaultLearn() : s.learn,
    })),

    // Start learning for a specific control. A studio control is named as
    // the studio lists it ("Echo send"), not by its knob's caption ("Send").
    startLearn: (path: string, label: string, min: number, max: number, step: number, mode: MidiMappingMode, discreteValues?: string[]) =>
      update(s => ({
        ...s,
        learn: {
          active: true,
          targetPath: path,
          targetLabel: (path.startsWith(STUDIO_SCOPE) && studioControl(path.slice(STUDIO_SCOPE.length))?.label) || label,
          targetMin: min,
          targetMax: max,
          targetStep: step,
          targetMode: mode,
          targetDiscreteValues: discreteValues,
        },
      })),

    cancelLearn: () => update(s => ({
      ...s,
      learn: createDefaultLearn(),
    })),

    // Complete learn: create mapping from received MIDI message. `device`
    // (the input's name) keeps a pad from firing it from another controller.
    completeLearn: (channel: number, type: MidiMessageType, number: number, device?: string) => update(s => {
      if (!s.learn.active || !s.learn.targetPath) return s;

      const mapping: MidiMapping = {
        id: generateId(),
        channel,
        type,
        number,
        path: s.learn.targetPath,
        min: s.learn.targetMin,
        max: s.learn.targetMax,
        step: s.learn.targetStep,
        mode: s.learn.targetMode,
        label: s.learn.targetLabel || s.learn.targetPath,
        discreteValues: s.learn.targetDiscreteValues,
        ...(device ? { device } : {}),
      };
      // "Learn to this clip only": tie a clip setting to the clip playing now.
      if (s.learnToClip) {
        const clipId = learnClipResolver?.(mapping.path);
        if (clipId) mapping.clipId = clipId;
      }

      // One control per parameter: replace the mapping on the same path and
      // the same clip (each clip may keep its own control for a setting).
      const filtered = s.mappings.filter(m => m.path !== mapping.path || (m.clipId ?? '') !== (mapping.clipId ?? ''));
      const newMappings = [...filtered, mapping];
      saveMappings(newMappings);

      return {
        ...s,
        mappings: newMappings,
        learn: createDefaultLearn(),
      };
    }),

    removeMapping: (path: string) => update(s => {
      const newMappings = s.mappings.filter(m => m.path !== path);
      saveMappings(newMappings);
      return { ...s, mappings: newMappings };
    }),

    /** Tie a mapping to one clip (or back to whichever clip plays: null). */
    setMappingClip: (id: string, clipId: string | null) => update(s => {
      const newMappings = s.mappings.map(m => {
        if (m.id !== id) return m;
        const { clipId: _old, ...rest } = m;
        return clipId ? { ...rest, clipId } : rest;
      });
      saveMappings(newMappings);
      return { ...s, mappings: newMappings };
    }),

    /** Clips that got new ids (a missing file relinked): "this clip only"
     *  mappings follow them to the new id. */
    remapMappingClips: (ids: ReadonlyMap<string, string>) => update(s => {
      if (!ids.size || !s.mappings.some(m => m.clipId && ids.has(m.clipId))) return s;
      const newMappings = s.mappings.map(m => (m.clipId && ids.has(m.clipId) ? { ...m, clipId: ids.get(m.clipId)! } : m));
      saveMappings(newMappings);
      return { ...s, mappings: newMappings };
    }),

    setLearnToClip: (on: boolean) => update(s => {
      try { localStorage.setItem(LEARN_TO_CLIP_KEY, on ? '1' : '0'); } catch { /* optional storage */ }
      return { ...s, learnToClip: on };
    }),

    removeMappingById: (id: string) => update(s => {
      const newMappings = s.mappings.filter(m => m.id !== id);
      saveMappings(newMappings);
      return { ...s, mappings: newMappings };
    }),

    clearAllMappings: () => update(s => {
      saveMappings([]);
      return { ...s, mappings: [] };
    }),

    // Load from a mapping file (see mappingFile.ts). Merge keeps everything
    // the user mapped on other paths; replace wipes first.
    importMappings: (incoming: MidiMapping[], replace = false) => update(s => {
      const newMappings = replace ? [...incoming] : mergeMappings(s.mappings, incoming, generateId);
      saveMappings(newMappings);
      return { ...s, mappings: newMappings };
    }),

    newMappingId: generateId,

    setLastMessage: (msg: MidiStoreState['lastMessage']) => update(s => ({ ...s, lastMessage: msg })),

    getMappingForPath: (path: string): MidiMapping | undefined => {
      return get({ subscribe }).mappings.find(m => m.path === path);
    },

    getMappingsForMessage: (channel: number, type: MidiMessageType, number: number, device?: string): MidiMapping[] => {
      const { controlNames } = get(midiInputsInUse);
      return get({ subscribe }).mappings.filter(m =>
        m.type === type &&
        m.number === number &&
        (m.channel === -1 || m.channel === channel) &&
        mappingHearsDevice(m, device, controlNames)
      );
    },
  };
}

export const midiStore = createMidiStore();
