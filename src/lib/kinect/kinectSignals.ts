// Kinect tracking signals: what the core's `depth_track` reading becomes.
//
// The core does the pixel work (body, hands, zone areas); this file turns a
// reading into named 0..1 signals, decides when a zone is entered or left,
// and builds the OSC and MIDI messages for them. Pure, so it tests without a
// device.

export type KinectSignalKind = 'continuous' | 'zone';

export interface KinectSignalDef {
  id: string;
  label: string;
  description: string;
  /** CC number when the values go out as MIDI. */
  cc: number;
}

/** Continuous signals, in panel order. Left and right are sides of the
 *  picture as the app shows it. */
export const KINECT_SIGNALS: KinectSignalDef[] = [
  { id: 'body.present', label: 'Someone there', description: '1 while a body is in the window', cc: 20 },
  { id: 'body.x', label: 'Body X', description: 'Where they stand: 0 = left, 1 = right', cc: 21 },
  { id: 'body.y', label: 'Body Y', description: 'Body centre in the picture: 0 = top', cc: 22 },
  { id: 'body.z', label: 'Distance', description: '0 = at Near, 1 = at Far', cc: 23 },
  { id: 'body.height', label: 'Height', description: 'Top of the body: 1 = top of the picture, lower as they crouch', cc: 24 },
  { id: 'body.width', label: 'Width', description: 'Body width, arms out reads high (2 m = 1)', cc: 25 },
  { id: 'body.motion', label: 'Motion', description: 'How much they are moving', cc: 26 },
  { id: 'hand.left.x', label: 'Left hand X', description: '0 = left, 1 = right', cc: 27 },
  { id: 'hand.left.y', label: 'Left hand Y', description: '0 = top, 1 = bottom', cc: 28 },
  { id: 'hand.left.z', label: 'Left hand depth', description: '0 = at Near, 1 = at Far', cc: 29 },
  { id: 'hand.left.reach', label: 'Left reach', description: 'Hand away from the chest: 0 = in, 1 = arm out', cc: 30 },
  { id: 'hand.right.x', label: 'Right hand X', description: '0 = left, 1 = right', cc: 31 },
  { id: 'hand.right.y', label: 'Right hand Y', description: '0 = top, 1 = bottom', cc: 85 },
  { id: 'hand.right.z', label: 'Right hand depth', description: '0 = at Near, 1 = at Far', cc: 86 },
  { id: 'hand.right.reach', label: 'Right reach', description: 'Hand away from the chest: 0 = in, 1 = arm out', cc: 87 },
  { id: 'hands.spread', label: 'Hands apart', description: 'Hand to hand: 1.8 m = 1', cc: 88 },
];

export interface KinectZone {
  id: string;
  name: string;
  /** Rectangle on the picture, 0..1, y down. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Depth slice in metres. */
  nearM: number;
  farM: number;
  /** Body area (m²) that reads as a full zone. A hand is about 0.02. */
  fullArea: number;
}

/** A zone is on above this level and off again below ZONE_OFF. */
export const ZONE_ON = 0.5;
export const ZONE_OFF = 0.25;
/** First MIDI note for zone 1. */
export const ZONE_BASE_NOTE = 36;

/** What `depth_track` returns (the parts used here). */
export interface KinectReading {
  present: boolean;
  frame?: number;
  body?: { x: number; y: number; z: number };
  top?: { x: number; y: number; height_m?: number };
  width?: number;
  motion?: number;
  hands?: {
    left: { x: number; y: number; z: number; reach: number };
    right: { x: number; y: number; z: number; reach: number };
    spread: number;
  };
  zones?: number[];
  mask?: string;
  near_mm?: number;
  far_mm?: number;
  background_learned?: boolean;
  device?: { status?: string; running?: boolean; error?: string | null } & Record<string, unknown>;
}

export function zoneSignalId(zone: Pick<KinectZone, 'id'>): string {
  return `zone.${zone.id}`;
}

/** The continuous values of one reading. Absent: the body values hold at
 *  their last place except presence and motion, which drop to 0. */
export function readingValues(r: KinectReading, previous: Record<string, number> = {}): Record<string, number> {
  const v: Record<string, number> = { ...previous };
  v['body.present'] = r.present ? 1 : 0;
  v['body.motion'] = r.present ? clamp01(r.motion ?? 0) : 0;
  if (!r.present || !r.body || !r.hands) return v;
  v['body.x'] = clamp01(r.body.x);
  v['body.y'] = clamp01(r.body.y);
  v['body.z'] = clamp01(r.body.z);
  v['body.height'] = clamp01(1 - (r.top?.y ?? 1));
  v['body.width'] = clamp01(r.width ?? 0);
  for (const side of ['left', 'right'] as const) {
    const h = r.hands[side];
    v[`hand.${side}.x`] = clamp01(h.x);
    v[`hand.${side}.y`] = clamp01(h.y);
    v[`hand.${side}.z`] = clamp01(h.z);
    v[`hand.${side}.reach`] = clamp01(h.reach);
  }
  v['hands.spread'] = clamp01(r.hands.spread);
  return v;
}

/** Zone fill 0..1 from its body area. */
export function zoneLevel(area: number, zone: Pick<KinectZone, 'fullArea'>): number {
  return clamp01(area / Math.max(1e-4, zone.fullArea));
}

/** On/off with hysteresis, so a hand at the edge does not chatter. */
export function nextZoneOn(wasOn: boolean, level: number): boolean {
  return wasOn ? level >= ZONE_OFF : level >= ZONE_ON;
}

/** The zone list as the core takes it (picture rect + depth slice in mm). */
export function zonesForCore(zones: readonly KinectZone[]) {
  return zones.map(z => ({
    x0: clamp01(z.x), y0: clamp01(z.y),
    x1: clamp01(z.x + z.w), y1: clamp01(z.y + z.h),
    near_mm: Math.max(0, z.nearM * 1000), far_mm: Math.max(z.nearM * 1000 + 50, z.farM * 1000),
  }));
}

export interface OscMsg { address: string; args: number[] }

/** OSC address for a signal: `/kinect/hand/left/x`, `/kinect/zone/<n>`. */
export function oscAddress(prefix: string, signalId: string, zoneNumber?: number): string {
  const base = (prefix || '/kinect').replace(/\/+$/, '');
  if (zoneNumber !== undefined) return `${base}/zone/${zoneNumber}`;
  return `${base}/${signalId.replace(/\./g, '/')}`;
}

/** MIDI bytes for a zone edge (note on/off) on channel 1..16. */
export function zoneNoteBytes(zoneIndex: number, on: boolean, channel: number): number[] {
  const ch = (Math.max(1, Math.min(16, Math.round(channel))) - 1) & 0x0f;
  const note = Math.min(127, ZONE_BASE_NOTE + zoneIndex);
  return on ? [0x90 | ch, note, 100] : [0x80 | ch, note, 0];
}

export function ccBytes(cc: number, value01: number, channel: number): number[] {
  const ch = (Math.max(1, Math.min(16, Math.round(channel))) - 1) & 0x0f;
  return [0xb0 | ch, cc & 0x7f, Math.round(clamp01(value01) * 127)];
}

/** Decode the core's 80×60 mask preview. */
export function decodeMask(b64: string | undefined): Uint8Array | null {
  if (!b64) return null;
  try {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.length === 80 * 60 ? out : null;
  } catch {
    return null;
  }
}

export function clamp01(n: number): number {
  return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 0;
}
