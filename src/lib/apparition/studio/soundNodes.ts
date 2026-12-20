/**
 * Sound & Motion blocks: what drives a system. Each reads one of the app's
 * existing live systems (the show's music, stem onsets, Music motion, the
 * Audio Lab, the tempo clock, a Dancer loop, tracked hands and bodies, a
 * linked iPad) through the signal bus (../signals.ts), so a wire from one
 * can go into any setting of any block, kernels and native systems alike.
 *
 * Every block has the same feel controls: Smooth, Punch, Threshold, Beat
 * lock and its Range, buttery by default so nothing jitters.
 */
import { DANCER_OPTIONS } from '../../dancer/dancerField';
import { dancerBody, dancerSpec } from '../../dancer/dancerField';
import { DEFAULT_DANCER } from '../../dancer/catalog';
import { SIGNAL_DEFS } from '../../mediapipe/signals';
import { mediaPipeSource } from '../../mediapipe/mediaPipeSource';
import { trackedPose } from './trackedPose';
import { KINECT_SIGNALS } from '../../kinect/kinectSignals';
import { IPAD_SENSORS } from '../../control/ipadSensors';
import { setDancerJointReader, setDancerSignalReader, type SignalFeel } from '../signals';
import type { NodeDef, ParamDef, PortDef, HostContext } from './nodes';

const num = (key: string, label: string, min: number, max: number, def: number, step = 0.01): ParamDef => ({ key, label, kind: 'number', min, max, step, default: def });
const select = (key: string, label: string, options: Array<[string, string]>, def?: string): ParamDef => ({ key, label, kind: 'select', default: def ?? options[0][0], options: options.map(([value, l]) => ({ value, label: l })) });
const out = (key: string, label: string): PortDef => ({ key, label, type: 'scalar' });

export const BEAT_LOCK_OPTIONS: Array<[string, string]> = [['0', 'Off'], ['0.25', '1/16'], ['0.5', '1/8'], ['1', '1 beat'], ['2', '2 beats'], ['4', '1 bar'], ['16', '4 bars']];

/** The feel controls every Sound & Motion block has. Not wireable: they shape the block itself. */
export const FEEL_PARAMS: ParamDef[] = [
  { ...num('smooth', 'Smooth', 0, 1, 0.25), pin: false },
  { ...num('punch', 'Punch', 0, 1, 0.3), pin: false },
  { ...num('threshold', 'Threshold', 0, 0.95, 0.04), pin: false },
  { ...select('beatLock', 'Beat lock', BEAT_LOCK_OPTIONS, '0'), pin: false },
  { ...num('rangeMin', 'Range min', -10, 10, 0), pin: false },
  { ...num('rangeMax', 'Range max', -10, 10, 1), pin: false },
];
export const FEEL_KEYS = new Set(FEEL_PARAMS.map((p) => p.key));

function feel(c: HostContext): SignalFeel {
  return { smooth: Number(c.v('smooth')), punch: Number(c.v('punch')), threshold: Number(c.v('threshold')), beatLock: Number(c.v('beatLock')) };
}
const range = (c: HostContext): [number, number] => [Number(c.v('rangeMin')), Number(c.v('rangeMax'))];

/** A block whose outputs each read one source. */
function sourceBlock(def: Omit<NodeDef, 'host' | 'bus' | 'inputs' | 'family'> & { source: (c: HostContext, port: string) => string | null }): NodeDef {
  const { source, ...rest } = def;
  return {
    ...rest,
    family: 'signal',
    bus: true,
    inputs: [],
    host: (c, port) => {
      const s = source(c, port);
      return s ? c.out({ kind: 'source', source: s, feel: feel(c) }, range(c)) : null;
    },
  };
}

const HAND_SIGNALS: Array<[string, string]> = [
  ...SIGNAL_DEFS.slice(0, 40).map((s): [string, string] => [`sensor:cam.${s.id}`, `Camera · ${s.label}`]),
  ...KINECT_SIGNALS.map((s): [string, string] => [`sensor:kinect.${s.id}`, `Kinect · ${s.label}`]),
  ...IPAD_SENSORS.map((s): [string, string] => [`sensor:ipad.${s.id}`, s.label]),
  ['pencil:pressure', 'Pencil · Pressure'], ['pencil:x', 'Pencil · X'], ['pencil:y', 'Pencil · Y'],
];

export const DANCER_SIGNALS: Array<[string, string]> = [
  ['hands', 'Hands up'], ['spread', 'Arm span'], ['bounce', 'Bounce'], ['speed', 'Speed'], ['lean', 'Lean'], ['kick', 'Leg lift'],
];

export const SOUND_NODES: NodeDef[] = [
  sourceBlock({
    type: 'musicMotion', label: 'Music motion',
    description: 'The show\'s smooth music: Swell (sustained energy), Pulse (soft hits), Glide (one step per hit), Energy and Rate. Already eased, so nothing strobes.',
    outputs: [out('swell', 'Swell'), out('pulse', 'Pulse'), out('glide', 'Glide'), out('energy', 'Energy'), out('rate', 'Rate')],
    params: [...FEEL_PARAMS],
    source: (_c, port) => `motion:${port}`,
  }),
  sourceBlock({
    type: 'beatStems', label: 'Beat & stems',
    description: 'Drum hits and parts of the mix, 0 to 1: Kick, Snare, Hi-hat, Bass and Vocal from the stem onsets, plus Sub, Air and Level.',
    outputs: [out('kick', 'Kick'), out('snare', 'Snare'), out('hat', 'Hi-hat'), out('bass', 'Bass'), out('vocal', 'Vocal'), out('sub', 'Sub'), out('air', 'Air'), out('level', 'Level')],
    params: [...FEEL_PARAMS],
    source: (_c, port) => (['kick', 'snare', 'hat', 'bass', 'vocal'].includes(port) ? `onset:${port}` : `visual:${port}`),
  }),
  sourceBlock({
    type: 'audioLabLive', label: 'Audio Lab & Live',
    description: 'An Audio Lab control output (a drum, an instrument, its LFO or envelope), and the tempo clock: the beat, the bar and a loop of bars that always lands on the downbeat.',
    outputs: [out('voice', 'Audio Lab'), out('beat', 'Beat'), out('bar', 'Bar'), out('loop', 'Loop')],
    params: [
      { key: 'jack', label: 'Audio Lab output', kind: 'text', default: 'drums.kick' },
      select('loopBars', 'Loop length', [['0.25', '1 beat'], ['1', '1 bar'], ['2', '2 bars'], ['4', '4 bars'], ['8', '8 bars'], ['16', '16 bars']], '4'),
      ...FEEL_PARAMS.map((p) => (p.key === 'smooth' ? { ...p, default: 0.05 } : p.key === 'threshold' ? { ...p, default: 0 } : p)),
    ],
    source: (c, port) => port === 'voice' ? `cv:${String(c.v('jack') || 'drums.kick')}` : port === 'beat' ? 'clock:beat' : port === 'bar' ? 'clock:bar' : `clock:bars/${Number(c.v('loopBars')) || 4}`,
  }),
  sourceBlock({
    type: 'dancerSignal', label: 'Dancer',
    description: 'A dancer loop\'s body as signals, in time with the song: how high the hands are, the arm span, the bounce, how fast it moves, its lean and leg lift.',
    outputs: DANCER_SIGNALS.map(([k, l]) => out(k, l)),
    params: [select('dancer', 'Dancer', DANCER_OPTIONS.filter(([id]) => id !== 'imported'), DEFAULT_DANCER), ...FEEL_PARAMS.map((p) => (p.key === 'smooth' ? { ...p, default: 0.12 } : p.key === 'threshold' ? { ...p, default: 0 } : p))],
    source: (c, port) => `dancer:${String(c.v('dancer'))}/${port}`,
  }),
  sourceBlock({
    type: 'liveInput', label: 'Hands, body & iPad',
    description: 'A tracked hand or body (camera or Kinect), a linked iPad\'s tilt and shake, or its pencil.',
    outputs: [out('out', 'Value')],
    params: [select('source', 'Signal', HAND_SIGNALS, HAND_SIGNALS[0]?.[0]), ...FEEL_PARAMS.map((p) => (p.key === 'threshold' ? { ...p, default: 0 } : p))],
    source: (c) => String(c.v('source')),
  }),
  {
    type: 'stepSwitch', label: 'Step switch', family: 'signal', bus: true,
    description: 'Counts hits on its input and steps to the next value every Nth one: cycle colours, looks or cameras on every fourth kick.',
    inputs: [{ key: 'trigger', label: 'Hits', type: 'scalar' }],
    outputs: [out('out', 'Step')],
    params: [{ ...num('every', 'Every', 1, 32, 4, 1), pin: false }, { ...num('steps', 'Steps', 2, 16, 4, 1), pin: false },
      { ...num('rangeMin', 'Range min', -10, 10, 0), pin: false }, { ...num('rangeMax', 'Range max', -10, 10, 1), pin: false }],
    host: (c) => {
      const trigger = c.arg('trigger');
      if (typeof trigger === 'number') return null;
      return c.push({ kind: 'step', trigger: trigger.s, every: Number(c.v('every')), steps: Number(c.v('steps')), range: range(c) });
    },
  },
];

// ── Dancer signals ──────────────────────────────────────────────────────

const lastPose = new Map<string, { t: number; joints: number[][]; speed: number }>();
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);

/** One dancer signal at `time`, 0..1 (NaN while the loop loads). */
export function dancerSignal(dancer: string, signal: string, time: number): number {
  const spec = dancerSpec({ dancer, tempo: 'beat' }, 'world');
  const body = dancerBody(spec, time, 16 / 9);
  if (!body) return NaN;
  // bodyJointsOf order: chest, lWrist, rWrist, head, neckHead, pelvis, lShoulder, rShoulder, lElbow, rElbow, lHip, rHip, lKnee, rKnee, lAnkle, rAnkle, lHand, rHand
  const j = body.joints;
  const size = spec.size;
  const pelvis = j[5], head = j[3], lHand = j[16], rHand = j[17];
  switch (signal) {
    case 'hands':
      return clamp01(((lHand[1] + rHand[1]) / 2 - pelvis[1]) / Math.max(0.1, head[1] - pelvis[1] + 0.35 * size));
    case 'spread':
      return clamp01(Math.hypot(lHand[0] - rHand[0], lHand[1] - rHand[1], lHand[2] - rHand[2]) / (1.05 * size));
    case 'bounce':
      return clamp01(0.5 + (pelvis[1] - 0.52 * size) / (0.1 * size));
    case 'lean': {
      const sx = (j[6][0] + j[7][0]) / 2;
      return clamp01(0.5 + (sx - pelvis[0]) / (0.3 * size));
    }
    case 'kick': {
      const knee = Math.max(j[12][1], j[13][1]);
      return clamp01((knee - 0.27 * size) / (0.3 * size));
    }
    case 'speed': {
      const key = dancer;
      const prev = lastPose.get(key);
      if (!prev || time <= prev.t || time - prev.t > 0.5) {
        lastPose.set(key, { t: time, joints: j.map((p) => [...p]), speed: prev?.speed ?? 0 });
        return prev?.speed ?? 0;
      }
      let sum = 0;
      for (let k = 0; k < j.length; k++) sum += Math.hypot(j[k][0] - prev.joints[k][0], j[k][1] - prev.joints[k][1], j[k][2] - prev.joints[k][2]);
      const speed = clamp01(sum / j.length / (time - prev.t) / (1.6 * size));
      lastPose.set(key, { t: time, joints: j.map((p) => [...p]), speed });
      return speed;
    }
    default:
      return NaN;
  }
}
setDancerSignalReader(dancerSignal);

const jointCache = new Map<string, { t: number; joints: number[][] }>();
/** One coordinate of a dancer's 18 joints (index = joint * 3 + axis), standing at the origin, 1.75 m tall. */
export function dancerJoint(dancer: string, index: number, time: number): number {
  let hit = jointCache.get(dancer);
  if (!hit || hit.t !== time) {
    const live = dancer === 'tracked-body';
    const tracked = live && mediaPipeSource.isRunning()
      ? trackedPose(mediaPipeSource.getLastFrame().pose, mediaPipeSource.isMirrored()) : null;
    const joints = tracked ?? dancerBody(dancerSpec({ dancer: live ? 'aist-waack' : dancer, tempo: 'beat' }, 'world'), time, 16 / 9)?.joints;
    if (!joints) return NaN;
    hit = { t: time, joints };
    jointCache.set(dancer, hit);
  }
  return hit.joints[Math.floor(index / 3)]?.[index % 3] ?? NaN;
}
setDancerJointReader(dancerJoint);
