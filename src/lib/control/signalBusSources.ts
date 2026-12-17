/**
 * The signal bus's sources: what each part of the app already measures,
 * offered as `<prefix>:<name>` signals 0..1 (control/signalBus.ts).
 *
 *   audio:level|bass|mid|high|beat|energy  the visual-audio follower
 *        (audio/visualAudio.ts) with the audio panel's sensitivity and
 *        band gains, as Auto / audio modulation reads it (audio/modulation.ts)
 *   stem:drums|bass|vocals|other  the show song's analysis at the playhead
 *        (timeline/lines/songFeatures.ts), while the Timeline plays
 *   cv:<jack>  an Audio Lab control output, as its control cables read it
 *        (music/controlSignals.ts, musicRuntime.ts); 0 while it is not loaded
 *   sensor:kinect.<id>  a Kinect body signal (kinect/kinectSignals.ts); the
 *        Kinect is polled while a route reads one
 *   sensor:cam.<id>  a camera hand / body signal (mediapipe/signals.ts),
 *        while the camera tracking runs
 *   data:<feed>.<field>  a DataHub signal (datahub/store.ts)
 *   lfo:<shape>/<beats>  a tempo LFO on the launch clock (audio/lfoShape.ts)
 *   sensor:ipad.<id>  a linked iPad's tilt, shake and fingers (ipadSensors.ts)
 *   pencil:x|y|pressure|tilt|azimuth|velocity|down  the iPad's Apple Pencil
 *        over Desktop Link (liveInput.ts calls setPencilSignal)
 *
 * Every reader is built once per patch and allocates nothing when called.
 */
import {
  AUDIO_SIGNALS, PENCIL_SIGNALS, STEM_SIGNALS, registerSignalProvider,
  type PencilSignal, type SignalProvider, type SignalReader, type SignalSourceId,
} from './signalBus';
import { lfoValue, type LfoShape } from '../audio/lfoShape';
import { getVisualAudioSnapshot, type VisualAudioState } from '../audio/visualAudio';
import { audioStore, type AudioState } from '../stores/audio';
import { sampleStem, cachedSongFeatures, type Stem } from '../timeline/lines/songFeatures';
import { onShowFrame, showTimeline, type ShowTimelineState } from '../stores/showTimeline';
import { KINECT_SIGNALS } from '../kinect/kinectSignals';
import { kinectBus, kinectSignalValue } from '../kinect/kinectBus';
import { SIGNAL_DEFS } from '../mediapipe/signals';
import { mediaPipeSource } from '../mediapipe/mediaPipeSource';
import { IPAD_SENSORS, ipadSensor, ipadSensorIndex } from './ipadSensors';
import { dataSignal, dataSignalNames, startDataHubStore } from '../datahub/store';
import { controlSources, sourceLabel, STUDIO_SETS } from '../music/studioSets';
import { readCv } from './signalBusCv';
import { onsetValues, retainStemOnsets } from '../audio/stemOnsetRuntime';
import { ONSET_CLASSES } from '../audio/stemOnsets';

// ── Audio ───────────────────────────────────────────────────────────────

let audioState: AudioState | null = null;
let audioUnsub: (() => void) | null = null;

function gainOf(band: string): number {
  const s = audioState;
  if (!s) return 1;
  const sens = Number.isFinite(s.sensitivity) ? s.sensitivity : 1;
  const g = (s.bandGain as unknown as Record<string, number> | undefined)?.[band];
  return sens * (Number.isFinite(g) ? (g as number) : 1);
}

function audioReader(field: keyof VisualAudioState, band: string | null): SignalReader {
  return () => {
    const v = getVisualAudioSnapshot()[field] as number;
    return band === null ? v : v * gainOf(band);
  };
}

const AUDIO_FIELDS: Record<string, [keyof VisualAudioState, string | null]> = {
  // '' = the sensitivity only, a band name = sensitivity × that band's gain,
  // null = as it is (as audio/modulation.ts reads them).
  level: ['level', ''],
  bass: ['bass', 'bass'],
  mid: ['mid', 'mid'],
  high: ['high', ''],
  beat: ['beat', null],
  energy: ['energy', null],
  // Not in the spec's list; modulation offers them.
  kick: ['kick', ''],
  snare: ['snare', ''],
};

const audioProvider: SignalProvider = {
  prefix: 'audio',
  label: 'Audio',
  reader(name) {
    const f = AUDIO_FIELDS[name];
    return f ? audioReader(f[0], f[1]) : null;
  },
  list: () => AUDIO_SIGNALS.map((s) => ({ id: `audio:${s}` as SignalSourceId, label: s[0]!.toUpperCase() + s.slice(1) })),
  retain() {
    audioUnsub ??= audioStore.subscribe((s) => { audioState = s; });
    return () => {};
  },
};

// ── Stem onsets (any live audio) ────────────────────────────────────────

const ONSET_LABELS: Record<string, string> = { kick: 'Kick hits', snare: 'Snare hits', hat: 'Hat hits', bass: 'Bass level', vocal: 'Vocal level' };

const onsetProvider: SignalProvider = {
  prefix: 'onset',
  label: 'Stem onsets',
  reader(name) {
    const i = (ONSET_CLASSES as readonly string[]).indexOf(name);
    return i < 0 ? null : () => onsetValues[i]!;
  },
  list: () => ONSET_CLASSES.map((c) => ({ id: `onset:${c}` as SignalSourceId, label: ONSET_LABELS[c] ?? c })),
  retain: () => retainStemOnsets(),
};

// ── Stems (the show's song) ─────────────────────────────────────────────

let show: ShowTimelineState | null = null;
let showTime = 0;
let showUsers = 0;
let showOff: (() => void) | null = null;

function stemReader(stem: Stem): SignalReader {
  return () => {
    const s = show;
    if (!s || !s.isPlaying) return 0;
    for (const track of s.audioTracks) {
      if (!track.url || track.muted) continue;
      if (showTime < track.startTime || showTime > track.startTime + track.duration) continue;
      const features = cachedSongFeatures(track.url);
      if (!features) continue;
      return sampleStem(features, stem, showTime - track.startTime + (track.offset ?? 0));
    }
    return 0;
  };
}

const stemProvider: SignalProvider = {
  prefix: 'stem',
  label: 'Song stems',
  reader: (name) => ((STEM_SIGNALS as readonly string[]).includes(name) ? stemReader(name as Stem) : null),
  list: () => STEM_SIGNALS.map((s) => ({ id: `stem:${s}` as SignalSourceId, label: s[0]!.toUpperCase() + s.slice(1) })),
  retain() {
    if (showUsers++ === 0) {
      const offFrame = onShowFrame((tick) => { showTime = tick.time; });
      const offState = showTimeline.subscribe((s) => { show = s; });
      showOff = () => { offFrame(); offState(); show = null; };
    }
    return () => {
      if (--showUsers === 0) { showOff?.(); showOff = null; }
    };
  },
};

// ── Audio Lab control outputs ───────────────────────────────────────────

const cvProvider: SignalProvider = {
  prefix: 'cv',
  label: 'Audio Lab',
  reader(name) {
    const jack = `cv:${name}`;
    return () => readCv(jack);
  },
  list() {
    const seen = new Set<string>();
    for (const set of STUDIO_SETS) for (const jack of controlSources(set.id)) seen.add(jack);
    return [...seen].map((jack) => ({ id: jack as SignalSourceId, label: sourceLabel(jack) }));
  },
};

// ── Sensors ─────────────────────────────────────────────────────────────

const KINECT_IDS = new Set(KINECT_SIGNALS.map((s) => s.id));
const CAMERA_IDS = new Set(SIGNAL_DEFS.filter((s) => s.kind === 'continuous').map((s) => s.id));

const sensorProvider: SignalProvider = {
  prefix: 'sensor',
  label: 'Body and hands',
  reader(name) {
    if (name.startsWith('kinect.')) {
      const id = name.slice(7);
      return KINECT_IDS.has(id) ? () => kinectSignalValue(id) : null;
    }
    if (name.startsWith('cam.')) {
      const id = name.slice(4);
      if (!CAMERA_IDS.has(id)) return null;
      return () => {
        const v = mediaPipeSource.getLastFrame().values[id];
        return v === undefined ? NaN : v;
      };
    }
    if (name.startsWith('ipad.')) {
      const i = ipadSensorIndex(name.slice(5));
      return i < 0 ? null : () => ipadSensor(i);
    }
    return null;
  },
  list: () => [
    ...KINECT_SIGNALS.map((s) => ({ id: `sensor:kinect.${s.id}` as SignalSourceId, label: `Kinect · ${s.label}` })),
    ...SIGNAL_DEFS.filter((s) => s.kind === 'continuous').map((s) => ({ id: `sensor:cam.${s.id}` as SignalSourceId, label: `Camera · ${s.label}` })),
    ...IPAD_SENSORS.map((s) => ({ id: `sensor:ipad.${s.id}` as SignalSourceId, label: s.label })),
  ],
  retain: () => kinectBus.retain(),
};

// ── DataHub ─────────────────────────────────────────────────────────────

const dataProvider: SignalProvider = {
  prefix: 'data',
  label: 'Data feeds',
  reader(name) {
    const full = `data:${name}`;
    return () => dataSignal(full);
  },
  list: () => dataSignalNames().map((n) => ({ id: n as SignalSourceId, label: n.slice(5) })),
  retain() {
    startDataHubStore();
    return () => {};
  },
};

// ── Tempo LFOs ──────────────────────────────────────────────────────────

let busBeat = 0;
/** The launch clock's beat this frame (signalBusRuntime.ts sets it before evaluating). */
export function setSignalBusBeat(beat: number): void {
  if (Number.isFinite(beat)) busBeat = beat;
}

const LFO_SHAPES: readonly LfoShape[] = ['sine', 'saw', 'square', 'tri'];
export const LFO_BEATS = [0.25, 0.5, 1, 2, 4, 8, 16] as const;

/** `sine/4`: a sine over four beats. */
export function parseLfoName(name: string): { shape: LfoShape; beats: number } | null {
  const [shape, beatsText] = name.split('/');
  const beats = Number(beatsText ?? '1');
  if (!LFO_SHAPES.includes(shape as LfoShape) || !(beats > 0) || beats > 64) return null;
  return { shape: shape as LfoShape, beats };
}

const lfoProvider: SignalProvider = {
  prefix: 'lfo',
  label: 'Tempo LFOs',
  reader(name) {
    const lfo = parseLfoName(name);
    if (!lfo) return null;
    const { shape } = lfo;
    const rate = 1 / lfo.beats;
    return () => lfoValue(shape, busBeat * rate);
  },
  list: () => LFO_SHAPES.flatMap((shape) => [1, 4, 16].map((beats) => ({
    id: `lfo:${shape}/${beats}` as SignalSourceId,
    label: `${shape[0]!.toUpperCase()}${shape.slice(1)} · ${beats === 1 ? '1 beat' : `${beats} beats`}`,
  }))),
};

// ── Pencil ───────────────────────────────────────────────────────

const pencil = new Float32Array(PENCIL_SIGNALS.length).fill(NaN);

/** Desktop Link's pencil, 0..1 per axis (NaN: pencil up, the last value holds). */
export function setPencilSignal(axis: PencilSignal, value: number): void {
  const i = PENCIL_SIGNALS.indexOf(axis);
  if (i >= 0) pencil[i] = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : NaN;
}

const pencilProvider: SignalProvider = {
  prefix: 'pencil',
  label: 'Pencil',
  reader(name) {
    const i = PENCIL_SIGNALS.indexOf(name as PencilSignal);
    return i < 0 ? null : () => pencil[i]!;
  },
  list: () => PENCIL_SIGNALS.map((a) => ({ id: `pencil:${a}` as SignalSourceId, label: `Pencil ${a === 'down' ? 'touching' : a}` })),
};

// ── Install ─────────────────────────────────────────────────────────────

let installed: Array<() => void> | null = null;

/** Register every built-in provider (once). */
export function installSignalSources(): () => void {
  if (!installed) {
    installed = [audioProvider, onsetProvider, stemProvider, cvProvider, sensorProvider, dataProvider, lfoProvider, pencilProvider]
      .map((p) => registerSignalProvider(p));
  }
  return () => {
    for (const off of installed ?? []) off();
    installed = null;
  };
}
