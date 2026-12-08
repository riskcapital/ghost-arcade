/**
 * The desktop's live deck as a linked iPad Pro plays it: the A/B crossfader,
 * the macros and the snapshots, read from the desktop's `vj_clips_sync`.
 */
export type VjMacro = { id: string; name: string; color: string; value: number; destCount: number; pulseMode?: string };
export type VjSnapshot = { id: string; slot: number; name: string; color: string; populated: boolean };
export type VjDeck = {
  crossfaderEnabled: boolean;
  crossfaderValue: number;
  crossfaderTransition: string;
  crossfaderCurve: string;
  crossfaderBlendMode: string;
  selectedDeck: 'A' | 'B';
  macros: VjMacro[];
  snapshots: VjSnapshot[];
  activeSnapshotId: string | null;
};

const str = (v: unknown, d: string) => (typeof v === 'string' && v.length <= 60 ? v : d);
const unit = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : d);

export function readVjDeck(raw: unknown): VjDeck | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Record<string, unknown>;
  const list = (x: unknown) => (Array.isArray(x) ? x.filter((m): m is Record<string, unknown> => !!m && typeof m === 'object' && typeof (m as { id?: unknown }).id === 'string').slice(0, 32) : []);
  const macros: VjMacro[] = list(v.macros).map((m) => ({
    id: m.id as string, name: str(m.name, 'Macro'), color: str(m.color, '#ff7759'), value: unit(m.value),
    destCount: typeof m.destCount === 'number' ? m.destCount : 0, ...(typeof m.pulseMode === 'string' ? { pulseMode: m.pulseMode } : {}),
  }));
  const snapshots: VjSnapshot[] = list(v.snapshots).map((m, i) => ({
    id: m.id as string, slot: typeof m.slot === 'number' ? m.slot : i, name: str(m.name, ''), color: str(m.color, '#ff7759'), populated: m.populated === true,
  }));
  return {
    crossfaderEnabled: v.crossfaderEnabled === true,
    crossfaderValue: unit(v.crossfaderValue),
    crossfaderTransition: str(v.crossfaderTransition, 'dissolve'),
    crossfaderCurve: str(v.crossfaderCurve, 'equal-power'),
    crossfaderBlendMode: str(v.crossfaderBlendMode, 'normal'),
    selectedDeck: v.selectedDeck === 'B' ? 'B' : 'A',
    macros,
    snapshots,
    activeSnapshotId: typeof v.activeSnapshotId === 'string' ? v.activeSnapshotId : null,
  };
}

/** Anything worth showing: a crossfader is always there once the desktop has sent its deck. */
export const deckHasMacros = (d: VjDeck | null) => !!d?.macros.length;
export const deckHasSnapshots = (d: VjDeck | null) => !!d?.snapshots.length;
