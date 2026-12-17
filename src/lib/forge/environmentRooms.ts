/**
 * The rooms Apparition can light a 3D look with (ghost_forge ibl.rs
 * `IblPreset`): each is a box of lights around the camera that reflective
 * and lit surfaces pick up. Sent as `environment.kind` (or `.preset`).
 */
export const ENVIRONMENT_ROOMS = [
  { value: 'studio-softbox', label: 'Studio softbox' },
  { value: 'cathedral', label: 'Cathedral' },
  { value: 'neon-corridor', label: 'Neon corridor' },
  { value: 'brutalist', label: 'Concrete hall' },
  { value: 'stage-rig', label: 'Concert rig' },
  { value: 'void', label: 'Black void' },
] as const;

export type EnvironmentRoom = (typeof ENVIRONMENT_ROOMS)[number]['value'];

export function isEnvironmentRoom(value: unknown): value is EnvironmentRoom {
  return ENVIRONMENT_ROOMS.some((r) => r.value === value);
}
