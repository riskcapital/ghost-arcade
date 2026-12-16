/**
 * What the Apparition Map Sim (native-renderer/src/ghost_forge/sim.rs,
 * `MapLook::parse`) needs each frame besides the Map Sim view the core
 * already holds: the viewer's lens, the beams, each object's surface and
 * each projector's lumens. Objects are matched by id; projectors go in the
 * view's order (`buildProjectorViewScene`).
 */
import type { ProjectionSimCamera, ProjectionSimScene, ProjectionSimSurface } from './types';

/** Scene surface styles the Apparition render knows; the rest (the flat
 *  mapping greys) fall back to white plaster. */
const STYLE_SURFACE: Record<string, ProjectionSimSurface> = {
  plaster: 'plaster',
  white: 'plaster',
  'light-gray': 'plaster',
  'dark-gray': 'concrete',
  concrete: 'concrete',
  brick: 'brick',
  limestone: 'limestone',
  original: 'original',
};

export const PROJECTION_SIM_SURFACES: ReadonlyArray<{ value: ProjectionSimSurface; label: string }> = [
  { value: 'plaster', label: 'White plaster' },
  { value: 'limestone', label: 'Limestone' },
  { value: 'brick', label: 'Dark red brick' },
  { value: 'concrete', label: 'Raw concrete' },
  { value: 'steel', label: 'Brushed steel' },
  { value: 'glass', label: 'Glass windows' },
  { value: 'original', label: 'Object colour' },
];

export const DEFAULT_PROJECTOR_LUMENS = 12000;

export function mapSimLook(scene: ProjectionSimScene, camera: ProjectionSimCamera) {
  const env = scene.environment;
  const style = STYLE_SURFACE[env.surfaceStyle ?? 'dark-gray'] ?? 'plaster';
  return {
    camera: { position: camera.position, target: camera.target, fov: camera.fov },
    beams: env.apparitionBeams === true,
    haze: 0.7,
    surface: style,
    ambient: Math.max(0, Math.min(2, env.ambient ?? 0.25)),
    exposure: Math.max(0.25, Math.min(2.4, env.roomExposure ?? 1)),
    objects: [
      { id: 'floor', surface: 'concrete' },
      ...scene.objects.map((object) => ({
        id: object.id,
        surface: object.surface ?? (object.finish === 'glass' ? 'glass' : style),
        color: object.color,
        roughness: object.roughness,
      })),
    ],
    projectors: scene.projectors.map((projector) => ({
      lumens: projector.lumens ?? DEFAULT_PROJECTOR_LUMENS,
      enabled: projector.enabled !== false,
    })),
  };
}
