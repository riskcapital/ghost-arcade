import { PRISM_KITS } from './prismKits';
/**
 * Synthesised drum kits. Every sound is modelled (sine kicks with a pitch
 * sweep and a click, hats from six detuned square waves through band-passes,
 * noise-and-tone snares, multi-burst claps), never sampled. Sounds are in
 * the beat's slot order: kick, snare, clap, closed hat, open hat, tom, rim,
 * crash.
 */

import type { DrumKit, DrumSound } from './toneTypes';

const kick = (freq: number, decay: number, bend: number, click: number, extra: Partial<DrumSound> = {}): DrumSound => ({ model: 'kick', freq, decay, tone: 0.5, bend, click, level: 1, ...extra });
const snare = (freq: number, decay: number, tone: number, extra: Partial<DrumSound> = {}): DrumSound => ({ model: 'snare', freq, decay, tone, level: 0.8, ...extra });
const clap = (freq: number, decay: number, extra: Partial<DrumSound> = {}): DrumSound => ({ model: 'clap', freq, decay, tone: 0.5, level: 0.8, ...extra });
const hat = (freq: number, decay: number, tone: number, open = false, extra: Partial<DrumSound> = {}): DrumSound => ({ model: 'hat', freq, decay, tone, level: open ? 0.45 : 0.5, choke: open, ...extra });
const tom = (freq: number, decay: number, bend: number, extra: Partial<DrumSound> = {}): DrumSound => ({ model: 'tom', freq, decay, tone: 0.5, bend, level: 0.8, ...extra });
const rim = (freq: number, decay: number, extra: Partial<DrumSound> = {}): DrumSound => ({ model: 'rim', freq, decay, tone: 0.5, level: 0.6, ...extra });
const cowbell = (freq: number, decay: number): DrumSound => ({ model: 'cowbell', freq, decay, tone: 0.5, level: 0.45 });
const cymbal = (freq: number, decay: number, tone: number, extra: Partial<DrumSound> = {}): DrumSound => ({ model: 'cymbal', freq, decay, tone, level: 0.35, ...extra });

export const DRUM_KITS: DrumKit[] = [
  {id:'kit.chopped-room',name:'Chopped room',blurb:'Snappy acoustic-style breaks: pitched snare body, short room, dusty hats and tom edits',sounds:[kick(68,.24,1,.35,{drive:.2}),snare(175,.23,.52,{drive:.32,level:.95}),snare(230,.1,.7,{level:.4}),hat(340,.055,.42,false,{level:.34}),hat(340,.25,.45,true,{level:.3}),tom(130,.24,.4),rim(1250,.06,{level:.45}),cymbal(370,.65,.45,{level:.23})],fx:{drive:.18,crush:{bits:12,hold:2}},gain:.9},
  {id:'kit.black-steel',name:'Black steel',blurb:'Sparse industrial drums: driven kick, broad snare, metal hits and gated noise',sounds:[kick(48,.32,2,.65,{drive:.6}),snare(155,.28,.85,{drive:.5,level:.9}),clap(850,.18,{drive:.4}),hat(280,.045,.8,false,{level:.36}),hat(280,.18,.7,true,{level:.25}),{model:'fm',freq:95,decay:.22,tone:.75,rate:1.41,level:.45},rim(950,.075,{drive:.4}),cymbal(250,.4,.8,{drive:.35,level:.25})],gain:.82},
  {id:'kit.pixel-console',name:'Pixel console',blurb:'Pitch-fall triangle kick, noise snare and tiny noise ticks for game grooves',sounds:[kick(75,.14,2,.15),snare(240,.12,.95,{level:.65}),clap(1500,.09,{level:.45}),hat(600,.025,.9,false,{level:.28}),hat(600,.12,.9,true,{level:.25}),{model:'blip',freq:180,decay:.13,tone:.4,bend:1.2,level:.5},rim(2400,.025,{level:.35}),cymbal(600,.25,.9,{level:.2})],fx:{crush:{bits:8,hold:2}},gain:.85},
  {
    id: 'kit.roller', name: 'Roller session', blurb: 'Fast breaks: short kick, crisp snare body, dry ghosts and hats that leave space at 174 BPM',
    sounds: [kick(58, 0.22, 1.5, 0.55, { drive: 0.18 }), snare(205, 0.17, 0.68, { level: 0.85, drive: 0.15 }), clap(1300, 0.15, { level: 0.55 }), hat(380, 0.035, 0.65, false, { level: 0.36 }), hat(380, 0.18, 0.6, true, { level: 0.3 }), tom(125, 0.19, 0.5), rim(1750, 0.045, { level: 0.42 }), cymbal(420, 0.7, 0.6, { level: 0.22 })], gain: 0.9,
  },
  {
    id: 'kit.halfstep', name: 'Halfstep weight', blurb: 'Firm sub kick and a broad snare with crisp ticks for 140 BPM half-time drops',
    sounds: [kick(48, 0.35, 1.8, 0.6, { drive: 0.22 }), snare(175, 0.3, 0.78, { level: 0.9, drive: 0.2 }), clap(1100, 0.25, { level: 0.6 }), hat(410, 0.04, 0.8, false, { level: 0.32 }), hat(410, 0.24, 0.75, true, { level: 0.28 }), tom(95, 0.3, 0.8), rim(2100, 0.045, { level: 0.4 }), cymbal(390, 1, 0.65, { level: 0.25 })], gain: 0.85,
  },
  {
    id: 'kit.club-pocket', name: 'Club pocket', blurb: 'Dry four-floor punch, a handclap, open-hat lift and a woody rim',
    sounds: [kick(54, 0.28, 1.5, 0.4, { drive: 0.12 }), snare(205, 0.18, 0.5), clap(1250, 0.2, { level: 0.7 }), hat(350, 0.045, 0.55, false, { level: 0.32 }), hat(350, 0.22, 0.6, true, { level: 0.32 }), tom(140, 0.22, 0.4), rim(1550, 0.05, { level: 0.4 }), cymbal(400, 1, 0.5, { level: 0.23 })], gain: 0.9,
  },
  {
    id: 'kit.roots-session', name: 'Roots session', blurb: 'Round kick, dry cross-stick, restrained cymbals and a low tom for one-drop and steppers',
    sounds: [kick(56, 0.32, 0.8, 0.12), snare(190, 0.18, 0.42, { level: 0.65 }), clap(1000, 0.16, { level: 0.45 }), hat(320, 0.065, 0.42, false, { level: 0.32 }), hat(320, 0.28, 0.45, true, { level: 0.28 }), tom(105, 0.32, 0.35), rim(1450, 0.065, { level: 0.7 }), cymbal(360, 1.1, 0.4, { level: 0.2 })], gain: 0.95,
  },
  {
    id: 'kit.boom', name: 'Boom', blurb: 'The deep analog kit: a long sub kick, snappy snare, cowbell in the rim slot',
    sounds: [kick(48, 1.6, 1.4, 0.2), snare(185, 0.28, 0.6), clap(1100, 0.35), hat(330, 0.12, 0.6), hat(330, 0.7, 0.6, true), tom(110, 0.6, 0.5), cowbell(545, 0.35), cymbal(360, 2.2, 0.5)],
    gain: 0.95,
  },
  {
    id: 'kit.punch', name: 'Punch', blurb: 'The punchy analog kit: a short, driven kick with a hard click and bright hats',
    sounds: [kick(52, 0.7, 1.9, 0.75, { drive: 0.25 }), snare(200, 0.32, 0.75), clap(1250, 0.32), hat(360, 0.09, 0.8), hat(360, 0.55, 0.8, true), tom(120, 0.45, 0.8), rim(1700, 0.08), cymbal(420, 1.8, 0.7)],
    fx: { drive: 0.08 }, gain: 0.95,
  },
  {
    id: 'kit.parlour', name: 'Parlor', blurb: 'A small, polite rhythm-box kit: soft thumps, ticky hats and a clave',
    sounds: [kick(70, 0.45, 0.6, 0.05), snare(240, 0.18, 0.4), clap(1500, 0.18, { level: 0.5 }), hat(420, 0.05, 0.4, false, { level: 0.35 }), hat(420, 0.3, 0.4, true, { level: 0.3 }), tom(160, 0.3, 0.3), rim(2500, 0.06, { level: 0.5 }), cymbal(500, 1.1, 0.4)],
    gain: 0.9,
  },
  {
    id: 'kit.memory', name: 'Memory chip', blurb: 'An early digital drum-machine sound: tight, crunchy, a little grainy',
    sounds: [kick(58, 0.5, 1.2, 0.5), snare(210, 0.22, 0.65), clap(1350, 0.25), hat(390, 0.07, 0.7), hat(390, 0.45, 0.7, true), tom(140, 0.35, 0.6), rim(1900, 0.05), cymbal(450, 1.4, 0.6)],
    fx: { crush: { bits: 9, hold: 2 } }, gain: 1,
  },
  {
    id: 'kit.hex', name: 'Hex', blurb: 'Electronic toms and pads: big pitch sweeps, the zaps of a hexagonal kit',
    sounds: [kick(55, 0.8, 1.6, 0.3), snare(260, 0.35, 0.5, { drive: 0.2 }), clap(1000, 0.4), hat(310, 0.1, 0.5), hat(310, 0.6, 0.5, true), tom(140, 0.9, 1.6), { model: 'zap', freq: 300, decay: 0.3, tone: 0.5, bend: 2, level: 0.7 }, cymbal(380, 1.6, 0.5)],
    fx: { chorus: { mix: 0.3, mode: 2 } }, gain: 0.95,
  },
  {
    id: 'kit.electro', name: 'Electro', blurb: 'Robot funk: zappy kicks, dry claps and blips',
    sounds: [kick(50, 0.9, 2.6, 0.4, { model: 'zap' }), snare(230, 0.2, 0.85), clap(1300, 0.22), hat(370, 0.06, 0.9), hat(370, 0.35, 0.9, true), { model: 'blip', freq: 600, decay: 0.15, tone: 0.5, bend: 0.8, level: 0.4 }, rim(2200, 0.05), cymbal(430, 1.2, 0.8)],
    gain: 0.95,
  },
  {
    id: 'kit.minimal', name: 'Minimal', blurb: 'Clean techno: a tight, round kick, clicky hats and a dry rim',
    sounds: [kick(50, 0.55, 1.7, 0.45), snare(220, 0.15, 0.7, { level: 0.6 }), clap(1400, 0.2, { level: 0.6 }), hat(400, 0.035, 0.9, false, { level: 0.4 }), hat(400, 0.25, 0.85, true, { level: 0.35 }), tom(90, 0.35, 0.7), rim(1600, 0.04, { level: 0.55 }), cymbal(470, 0.9, 0.8)],
    fx: { delay: { mix: 0.08, beats: 0.75, fb: 0.25, tone: 0.4 } }, gain: 0.95,
  },
  {
    id: 'kit.crushed', name: 'Crushed', blurb: 'Lo-fi: sample-rate drop and bit crush over a dusty kit',
    sounds: [kick(55, 0.6, 1.3, 0.3, { drive: 0.35 }), snare(190, 0.25, 0.55, { drive: 0.3 }), clap(1100, 0.28), hat(340, 0.08, 0.5), hat(340, 0.4, 0.5, true), tom(115, 0.4, 0.6), rim(1500, 0.06), cymbal(400, 1.3, 0.4)],
    fx: { crush: { bits: 6, hold: 5 }, drive: 0.15 }, gain: 1,
  },
  {
    id: 'kit.breaks', name: 'Breaks', blurb: 'A breakbeat kit pushed hard: fat snare, ringing toms, everything squashed together',
    sounds: [kick(60, 0.6, 1.1, 0.35, { drive: 0.3 }), snare(180, 0.35, 0.55, { drive: 0.4, level: 0.9 }), clap(1200, 0.3), hat(350, 0.1, 0.55), hat(350, 0.6, 0.55, true), tom(100, 0.6, 0.4), rim(1400, 0.08), cymbal(390, 1.8, 0.5)],
    fx: { drive: 0.35 }, gain: 0.85,
  },
  {
    id: 'kit.foundry', name: 'Foundry', blurb: 'Industrial: distorted kicks, metal clangs and noise',
    sounds: [kick(45, 0.9, 2.2, 0.8, { drive: 0.8 }), snare(150, 0.35, 0.9, { drive: 0.7 }), clap(900, 0.45, { drive: 0.5 }), hat(260, 0.1, 0.4, false, { drive: 0.4 }), hat(260, 0.7, 0.4, true, { drive: 0.4 }), tom(80, 0.6, 1.2, { drive: 0.5 }), cowbell(380, 0.5), cymbal(300, 2.5, 0.3, { drive: 0.4 })],
    fx: { drive: 0.4, phaser: { mix: 0.2, rate: 0.2, depth: 0.5, fb: 0.5 } }, gain: 0.8,
  },
  ...PRISM_KITS.map(({id,name,blurb,gain,pads}) => ({
    id: id.replace(/^mk\./,'kit.'), name, blurb, gain, sounds: pads.slice(0,8).map(p => p.sound),
  })),
  {
    id:'kit.splice',name:'Splice Room',blurb:'Tight beater, snare wires, half-open brass and crushed room reflections',
    sounds:[kick(63,.18,1.52,.51,{drive:.23}),snare(203,.155,.68,{level:.95,drive:.14}),clap(1340,.12,{level:.52}),
      hat(399,.059,.63,false,{level:.5}),hat(395,.28,.6,true,{level:.47}),tom(133,.18,.61),rim(1310,.08,{level:.62}),cymbal(371,.93,.47,{level:.36})],
    live:{room:.24,crush:.49},gain:.84,
  },
  {
    id:'kit.veranda',name:'Veranda',blurb:'Deep kick, maple cross-stick, soft brass and a tape send on tom and accented rim',
    sounds:[kick(54,.34,.96,.24,{drive:.13}),snare(164,.24,.51,{level:.79}),clap(920,.23,{level:.61}),
      hat(290,.105,.34,false,{level:.66}),hat(295,.37,.43,true,{level:.56}),tom(112,.39,.43),rim(970,.133,{level:.81}),cymbal(296,1.64,.34,{level:.35})],
    live:{room:.31,crush:.41,echo:true},gain:.93,
  },
  {
    id:'kit.baffle',name:'Baffle',blurb:'Damped live kick, loose snare skin and a short wood room',
    sounds:[kick(71,.21,1.13,.43,{drive:.16}),snare(183,.188,.57,{level:.89,drive:.08}),clap(1100,.175,{level:.64}),
      hat(346,.077,.54,false,{level:.51}),hat(340,.30,.48,true,{level:.45}),tom(154,.31,.39),rim(1150,.115,{level:.74}),cymbal(352,1.21,.45,{level:.33})],
    live:{room:.19,crush:.39},gain:.9,
  },
];

const BY_ID = new Map(DRUM_KITS.map((k) => [k.id, k]));

export function kitById(id: string | null | undefined): DrumKit | undefined {
  return id ? BY_ID.get(id) : undefined;
}

/** A live kit's room, crush and dub echo as the player has them, 0-1 each. */
export interface KitLiveSettings {
  room: number;
  crush: number;
  echo: number;
}

const unit = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : null);

/** Saved settings, cleaned: only live kits, only numbers 0-1. */
export function normalizeKitLive(raw: unknown): Record<string, KitLiveSettings> {
  const out: Record<string, KitLiveSettings> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const kit = kitById(id);
    if (!kit?.live || !v || typeof v !== 'object') continue;
    const r = v as Record<string, unknown>;
    const own = kitLiveOf(kit, {});
    out[id] = { room: unit(r.room) ?? own.room, crush: unit(r.crush) ?? own.crush, echo: unit(r.echo) ?? own.echo };
  }
  return out;
}

/** A live kit's settings: the player's, else the kit's own (a tape echo the kit has is 1). */
export function kitLiveOf(kit: DrumKit, saved: Record<string, KitLiveSettings>): KitLiveSettings {
  const own = { room: kit.live?.room ?? 0, crush: kit.live?.crush ?? 0, echo: kit.live?.echo === true ? 1 : typeof kit.live?.echo === 'number' ? kit.live.echo : 0 };
  return saved[kit.id] ?? own;
}

const withLive = new WeakMap<DrumKit, { key: string; kit: DrumKit }>();
/**
 * The kit to play: with the player's room, crush and echo over its own, the
 * same object while they stay put (the engine only hears a kit that changed).
 * Untouched, it is the kit itself, exactly as the demo sets were made.
 */
export function kitWithLive(kit: DrumKit, saved: Record<string, KitLiveSettings>): DrumKit {
  const mine = saved[kit.id];
  if (!kit.live || !mine) return kit;
  const key = `${mine.room}|${mine.crush}|${mine.echo}`;
  const cached = withLive.get(kit);
  if (cached?.key === key) return cached.kit;
  const made: DrumKit = { ...kit, live: { room: mine.room, crush: mine.crush, echo: mine.echo } };
  withLive.set(kit, { key, kit: made });
  return made;
}

/** Live kits (acoustic excitation, room and tape) and the rest, for a kit menu. */
export function kitMenuGroups(): { label: string; kits: DrumKit[] }[] {
  return [
    { label: 'Live kits', kits: DRUM_KITS.filter((k) => k.live) },
    { label: 'Prism kits', kits: DRUM_KITS.filter((k) => !k.live && PRISM_KITS.some((p) => p.id.replace(/^mk\./, 'kit.') === k.id)) },
    { label: 'Drum machines', kits: DRUM_KITS.filter((k) => !k.live && !PRISM_KITS.some((p) => p.id.replace(/^mk\./, 'kit.') === k.id)) },
  ];
}
