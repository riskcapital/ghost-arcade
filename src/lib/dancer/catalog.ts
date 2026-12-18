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
  /** The body model it dances in by default (dancer/bodies.ts). */
  body: 'athletic-male' | 'athletic-female' | 'slim-dancer';
};

export const DANCER_LIBRARY: DancerLibraryEntry[] = [
  { id: 'aist-house', name: 'House', genre: 'House', source: 'aist', body: 'athletic-male' },
  { id: 'aist-waack', name: 'Waacking', genre: 'Waack', source: 'aist', body: 'athletic-female' },
  { id: 'aist-krump', name: 'Krump', genre: 'Krump', source: 'aist', body: 'athletic-male' },
  { id: 'aist-lock', name: 'Locking', genre: 'Lock', source: 'aist', body: 'athletic-male' },
  { id: 'aist-break', name: 'Breaking', genre: 'Break', source: 'aist', body: 'athletic-male' },
  { id: 'aist-balletjazz', name: 'Ballet jazz', genre: 'Ballet jazz', source: 'aist', body: 'athletic-female' },
  { id: 'cmu-05-02', name: 'Contemporary', genre: 'Modern dance', source: 'cmu', body: 'slim-dancer' },
  { id: 'cmu-05-13', name: 'Arabesque', genre: 'Ballet', source: 'cmu', body: 'slim-dancer' },
  { id: 'cmu-60-08', name: 'Salsa', genre: 'Salsa', source: 'cmu', body: 'athletic-female' },
  { id: 'cmu-55-02', name: 'Lambada', genre: 'Lambada', source: 'cmu', body: 'athletic-female' },
  { id: 'cmu-141-12', name: 'Twist', genre: 'Twist', source: 'cmu', body: 'athletic-male' },
  { id: 'cmu-90-30', name: 'Squat kicks', genre: 'Russian folk dance', source: 'cmu', body: 'athletic-male' },
];

export const DEFAULT_DANCER = 'aist-house';

/** The credits the bundled loops need (also in the website's CREDITS). */
export const DANCER_CREDITS = [
  'Dancer loops: AIST++ Dance Motion Dataset (3D keypoints), Google Research and AIST, CC BY 4.0 (google.github.io/aistplusplus_dataset). Motion only; no music is included.',
  'Dancer loops: CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu), created with funding from NSF EIA-0196217.',
  'Body models made with MakeHuman (MPFB), CC0.',
];

/** The short credit shown with a bundled loop (the panel shows it under the Dancer select). */
export const DANCER_SOURCE_CREDIT: Record<DancerLibraryEntry['source'], string> = {
  aist: 'Motion: AIST++ Dance Motion Dataset, Google Research and AIST (CC BY 4.0)',
  cmu: 'Motion: CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu)',
};
