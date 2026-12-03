/**
 * Stage Sim lights played from a lighting desk (Art-Net / sACN).
 *
 * A moving head, wash or blinder set to the "DMX desk" pattern reads its
 * channels from the desk instead of running a show pattern. Each light in
 * an element takes the next block of channels (a bar of 6 washes at
 * address 1 is patched at 1, 7, 13 ...). The channel layout is fixed and
 * shown in the panel:
 *
 *   moving head (8 ch): pan, tilt, dimmer, red, green, blue, strobe, zoom
 *   wash        (6 ch): dimmer, red, green, blue, strobe, zoom
 *   blinder     (5 ch): dimmer, red, green, blue, strobe
 *
 * The values arrive through the same DMX input the editor uses (Settings >
 * DMX Input must be on); main forwards each change batch to Stage Sim too.
 */
import type { UserLightAnim } from './elementTypes';

export type DmxFixtureKind = UserLightAnim['kind'];

export const DMX_PERSONALITIES: Record<DmxFixtureKind, readonly string[]> = {
  mover: ['pan', 'tilt', 'dimmer', 'red', 'green', 'blue', 'strobe', 'zoom'],
  wash: ['dimmer', 'red', 'green', 'blue', 'strobe', 'zoom'],
  blinder: ['dimmer', 'red', 'green', 'blue', 'strobe'],
};

export interface DmxFixtureState {
  dimmer: number;
  r: number;
  g: number;
  b: number;
  /** 0 = open; above that, flashes per second (1..20). */
  strobeHz: number;
  /** 0..1, narrow to wide. */
  zoom: number;
  /** 0..1 each, 0.5 = centre. */
  pan: number;
  tilt: number;
}

/** First channel (1-based) of light `index` in an element patched at `address`. */
export function fixtureAddress(kind: DmxFixtureKind, address: number, index: number): number {
  return Math.max(1, Math.round(address)) + Math.max(0, index) * DMX_PERSONALITIES[kind].length;
}

/** Read one light's channels from a 512-value universe; null when it does not fit. */
export function readDmxFixture(kind: DmxFixtureKind, data: ArrayLike<number> | null | undefined, address: number): DmxFixtureState | null {
  if (!data) return null;
  const names = DMX_PERSONALITIES[kind];
  const start = Math.round(address) - 1;
  if (start < 0 || start + names.length > 512) return null;
  const v = (name: string) => {
    const i = names.indexOf(name);
    return i < 0 ? -1 : Math.max(0, Math.min(255, Number(data[start + i]) || 0)) / 255;
  };
  const strobe = v('strobe');
  const zoom = v('zoom');
  const pan = v('pan');
  const tilt = v('tilt');
  return {
    dimmer: v('dimmer'),
    r: v('red'),
    g: v('green'),
    b: v('blue'),
    // The bottom few values are "open", as on most fixtures.
    strobeHz: strobe > 0.04 ? 1 + ((strobe - 0.04) / 0.96) * 19 : 0,
    zoom: zoom < 0 ? 0.5 : zoom,
    pan: pan < 0 ? 0.5 : pan,
    tilt: tilt < 0 ? 0.5 : tilt,
  };
}

/** Light level after the shutter: a strobing light is on a third of each flash. */
export function strobeGate(strobeHz: number, timeSeconds: number): number {
  if (strobeHz <= 0) return 1;
  return ((timeSeconds * strobeHz) % 1) < 0.33 ? 1 : 0;
}

/** The desk's universes as Stage Sim sees them, kept current from the DMX input. */
export class DmxUniverses {
  private readonly data = new Map<number, Uint8Array>();
  private unsubscribe: (() => void) | null = null;
  private asked = new Set<number>();

  /** Values of universe `universe` (Art-Net or sACN, whichever sends it), or null before any arrive. */
  get(universe: number): Uint8Array | null {
    this.ensureListening();
    const u = Math.max(0, Math.round(universe));
    if (!this.asked.has(u)) {
      this.asked.add(u);
      void this.fetchSnapshot(u);
    }
    return this.data.get(u) ?? null;
  }

  apply(batch: { universes?: Array<{ universe: number; changes: number[] }> } | null | undefined): void {
    for (const entry of batch?.universes ?? []) {
      const u = Math.round(entry.universe);
      let values = this.data.get(u);
      if (!values) { values = new Uint8Array(512); this.data.set(u, values); }
      const changes = entry.changes ?? [];
      for (let i = 0; i + 1 < changes.length; i += 2) {
        const channel = changes[i];
        if (channel >= 0 && channel < 512) values[channel] = changes[i + 1];
      }
    }
  }

  dispose(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private bridge(): GhostDmxBridge | null {
    if (typeof window === 'undefined') return null;
    return (window as unknown as { ghostDMX?: GhostDmxBridge }).ghostDMX ?? null;
  }

  private ensureListening(): void {
    if (this.unsubscribe) return;
    const dmx = this.bridge();
    if (!dmx?.onChanges) return;
    this.unsubscribe = dmx.onChanges((batch) => this.apply(batch));
  }

  private async fetchSnapshot(universe: number): Promise<void> {
    const dmx = this.bridge();
    if (!dmx?.snapshot) return;
    for (const protocol of ['artnet', 'sacn'] as const) {
      try {
        const values = await dmx.snapshot({ protocol, universe });
        if (Array.isArray(values) && values.length) {
          const changes: number[] = [];
          values.forEach((value, channel) => { changes.push(channel, value); });
          this.apply({ universes: [{ universe, changes }] });
          return;
        }
      } catch { /* DMX input off */ }
    }
  }
}

interface GhostDmxBridge {
  onChanges?: (cb: (batch: { universes?: Array<{ universe: number; changes: number[] }> }) => void) => () => void;
  snapshot?: (target: { protocol: 'artnet' | 'sacn'; universe: number }) => Promise<number[] | null>;
}
