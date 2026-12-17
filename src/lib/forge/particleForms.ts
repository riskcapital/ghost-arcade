/** Lightweight shared ids for routing, Studio and Music Motion. */
export const REEL_IDS = [
  'forge-pulse-foundry',
  'forge-corona-choir',
  'forge-split-current',
  'forge-glasshouse',
  'forge-velvet-fault',
  'forge-night-transit',
] as const;
export const isReel = (id: string): id is (typeof REEL_IDS)[number] => REEL_IDS.some((key) => key === id);

export const PARTICLE_FORMS: Array<[string, string]> = [
  ['induction', 'Induction cables'],
  ['corona', 'Scalloped iris'],
  ['reconnection', 'Opposed jets'],
  ['fanVault', 'Fan vault'],
  ['selvage', 'Pleated cloth'],
  ['throat', 'Offset tunnel'],
];
export const PARTICLE_WAVES: Array<[string, string]> = [
  ['0', 'Off'],
  ['1', 'Cable twist'],
  ['2', 'Iris ripple'],
  ['3', 'Jet compression'],
  ['4', 'Fan sway'],
  ['5', 'Cloth wave'],
  ['6', 'Tunnel pulse'],
];
