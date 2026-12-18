/**
 * A phone's LiDAR room scan onto an Interactive scene, in one step: its
 * surfaces become the scene's solid objects, the world becomes the real
 * objects as measured, and the stage turns into a shadow catcher (only the
 * light and shadow falling on the real objects is drawn), ready to project.
 * The Studio's Depth setup and the desktop's scan inbox both apply it.
 */
import type { InteractiveScene } from '../mobile/studio/interactive';
import { roomFromCapture, type DepthCapture } from './roomPhone';
import { defaultApparitionStage, defaultReliefWorld } from './worldModel';

/** A scene holds 32 surfaces. */
const MAX_SURFACES = 32;

export type ScanResult = { ok: true; scene: InteractiveScene; message: string } | { ok: false; message: string };

export function sceneFromScan(scene: InteractiveScene, capture: DepthCapture, aspect: number): ScanResult {
  try {
    const { room: solved, report } = roomFromCapture(capture, aspect, (id) => `scan:${id}`);
    const kept = scene.surfaces.filter((s) => !s.id.startsWith('scan:') && !(s.behavior === 'solid' && s.id.startsWith('mapped:')));
    // The largest faces stay; the room keeps only faces that have a surface.
    const area = (o: { x: number; y: number }[]) => Math.abs(o.reduce((t, p, i) => t + p.x * o[(i + 1) % o.length].y - o[(i + 1) % o.length].x * p.y, 0)) / 2;
    const free = Math.max(0, MAX_SURFACES - kept.length);
    const chosen = [...capture.surfaces].sort((a, b) => area(b.outline) - area(a.outline)).slice(0, free);
    const scanned = capture.surfaces.filter((s) => chosen.includes(s)).map((s) => ({
      id: `scan:${s.id}`, name: s.name, behavior: 'solid' as const,
      points: s.outline.map((p) => ({ x: Math.max(0, Math.min(1, p.x)), y: Math.max(0, Math.min(1, p.y)) })),
    }));
    const ids = new Set(scanned.map((s) => s.id));
    const room = { ...solved, faces: solved.faces.filter((f) => ids.has(f.surfaceId)) };
    const left = capture.surfaces.length - scanned.length;
    const world = scene.world ?? defaultReliefWorld();
    const apparition = { ...(world.apparition ?? defaultApparitionStage()), surface: 'real-object' as const, wallSurface: 'catcher' as const };
    return {
      ok: true,
      scene: {
        ...scene,
        surfaces: [...kept, ...scanned],
        world: { ...world, enabled: true, source: 'room', look: 'effects', room, wall: { ...world.wall, catcher: true }, apparition },
      },
      message: `Scanned ${room.faces.length} faces. Lens ${Math.round(report.fov)}°, off by ${report.pixelError.toFixed(1)} px on average.${left ? ` ${left} smaller face${left === 1 ? ' was' : 's were'} left out: a scene holds 32 surfaces.` : ''}`,
    };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}
