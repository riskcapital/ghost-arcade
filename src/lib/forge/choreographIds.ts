/** Lightweight ids for the dancer Specters (choreograph.ts), for routing and Music motion. */
export const CHOREO_IDS = ['forge-choreograph'] as const;
export const isChoreo = (id: string): id is (typeof CHOREO_IDS)[number] => CHOREO_IDS.some((key) => key === id);
