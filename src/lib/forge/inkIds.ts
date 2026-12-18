export const INK_IDS = [
  'forge-black-rain',
  'forge-last-market',
  'forge-signal-pass',
  'forge-umbra-basin',
  'forge-null-summit',
] as const;
export type InkId = (typeof INK_IDS)[number];
export const isInk = (id: string): id is InkId => INK_IDS.some((key) => key === id);
