/** Small types shared by the Interactive Studio editor components. */
import type { Point } from '../../mobile/studio/interactive';
import type { DepthScanFlow, ScanPhone } from '../../mobile/studio/depthScanFlow';

/** Select (edit shapes), Draw (outline a new shape) or Play (touch the simulation). */
export type EditorMode = 'perform' | 'draw' | 'edit';

/** Inspector tabs: Scenes, Effects, Objects, Setup. */
/** The Studio's four steps, in order: Objects, Effects, Look & light, Play. */
export type InspectorTab = 'objects' | 'effects' | 'look' | 'play';
export const STUDIO_STEPS: [InspectorTab, string][] = [['objects', 'Objects'], ['effects', 'Effects'], ['look', 'Look & light'], ['play', 'Play']];

/** What a touch does to the simulation in Play mode. */
/** What a touch does in Play mode. Throw, Push, Pour and Ignite are for the 3D world. */
export type TouchTool = 'attract' | 'repel' | 'vortex' | 'throw' | 'push' | 'pour' | 'ignite';

/** The emitter or light marker drawn on the stage, in normalised 0–1 coordinates. */
export type EmitterMarker = { x: number; y: number; label: string };

/** Where depth setup is: choosing how, then the steps of setting up by hand. */
export type DepthStep = 'start' | 'scan' | 'surfaces' | 'faces' | 'down' | 'projector';

/** What the stage shows and does during depth setup. */
export type DepthStage = {
  step: DepthStep;
  /** Down on the output (x right, y down). */
  arrow: Point;
  elevation: number;
  /** Each solid object's role, guessed or chosen. */
  roles: Record<string, 'top' | 'side' | 'backdrop'>;
};

/** Depth setup's "Scan with the phone", run from the desktop (App.svelte owns the pairing). */
export type PhoneDepthScan = {
  phones: ScanPhone[];
  flow: DepthScanFlow;
  /** The pairing code, once asked for. */
  pair: { qr: string; url: string } | null;
  /** The scan just applied can still be undone (nothing was changed since). */
  canUndo: boolean;
  onstart: (phone: string) => void;
  oncancel: () => void;
  ondismiss: () => void;
  onundo: () => void;
  onpair: () => void;
};
