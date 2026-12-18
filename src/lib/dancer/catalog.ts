/**
 * The bundled dancer loops by name (their motion is in ./library, loaded on
 * use by library.ts), with the credits they need.
 */

export type DancerLibraryEntry = {
  id: string;
  name: string;
  genre: string;
  /** Where the movement comes from, for the credits. */
  source: 'cmu' | 'aist';
};

export const DANCER_LIBRARY: DancerLibraryEntry[] = [
  { id: 'aist-house', name: 'House', genre: 'House', source: 'aist' },
  { id: 'aist-waack', name: 'Waacking', genre: 'Waack', source: 'aist' },
  { id: 'aist-krump', name: 'Krump', genre: 'Krump', source: 'aist' },
  { id: 'aist-lock', name: 'Locking', genre: 'Lock', source: 'aist' },
  { id: 'aist-break', name: 'Breaking', genre: 'Break', source: 'aist' },
  { id: 'aist-balletjazz', name: 'Ballet jazz', genre: 'Ballet jazz', source: 'aist' },
  { id: 'cmu-05-02', name: 'Contemporary', genre: 'Modern dance', source: 'cmu' },
  { id: 'cmu-05-13', name: 'Arabesque', genre: 'Ballet', source: 'cmu' },
  { id: 'cmu-60-08', name: 'Salsa', genre: 'Salsa', source: 'cmu' },
  { id: 'cmu-55-02', name: 'Lambada', genre: 'Lambada', source: 'cmu' },
  { id: 'cmu-141-12', name: 'Twist', genre: 'Twist', source: 'cmu' },
  { id: 'cmu-90-30', name: 'Squat kicks', genre: 'Russian folk dance', source: 'cmu' },
];

export const DEFAULT_DANCER = 'aist-house';

/** The credits the bundled loops need (also in the website's CREDITS). */
export const DANCER_CREDITS = [
  'Dancer loops: AIST++ Dance Motion Dataset (3D keypoints), Google Research and AIST, CC BY 4.0 (google.github.io/aistplusplus_dataset). Motion only; no music is included.',
  'Dancer loops: CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu), created with funding from NSF EIA-0196217.',
];

/** The short credit shown with a bundled loop (the panel shows it under the Dancer select). */
export const DANCER_SOURCE_CREDIT: Record<DancerLibraryEntry['source'], string> = {
  aist: 'Motion: AIST++ Dance Motion Dataset, Google Research and AIST (CC BY 4.0)',
  cmu: 'Motion: CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu)',
};
