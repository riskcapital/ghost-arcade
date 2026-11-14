export type EdgeEffectReact = {
  mode: string;
  source: string;
  amount: number;
  decay?: number;
  chaseBeats?: number;
  hueStep?: number;
};
export type EdgeEffect = {
  id: string;
  enabled: boolean;
  fill: Record<string, any>;
  stroke: Record<string, any>;
  animation: Record<string, any>;
  opacity: number;
  blendMode: string;
  chaseMode?: string;
  chaseSpread?: number;
  react?: EdgeEffectReact;
};
export type LookConfig = {
  id: string;
  palette: string;
  enabled: boolean;
  amount: number;
  speed: number;
  width: number;
  stroke?: string;
  fill?: string;
  /**
   * id 'stack': the person's own edge effects, edited one by one (the iPad pro workspace's Edge
   * effects panel), drawn in order instead of a gallery recipe. Absent on every other Look.
   */
  stack?: EdgeEffect[];
};
