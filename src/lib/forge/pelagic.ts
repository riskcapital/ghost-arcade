// The Studio graph and native Specter share the same particle volume and splat asset.
export function plankton(count: number, flow: number, size: number) {
  return {
    kind: 'particles', count: Math.round(count), center: [-2, 2, -4], extent: [12, 7, 14],
    size, color: [0.52, 0.86, 1], flow,
  };
}

export function thermocline(gain: number, curl: number) {
  return { kind: 'splat', id: 'builtin:thermocline', bakedGain: gain, curl, relight: 0.12, curlScale: 0.8 };
}
