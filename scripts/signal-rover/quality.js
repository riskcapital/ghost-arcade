// Quality tiers. High is the target for Ghost Arcade's output (60 fps at 1080p). Lite has a coarser core grid, fewer
// erosion droplets and plants, a smaller shadow map and no reflection pass. Nothing changes with distance in either
// tier, so there is no level-of-detail pop to hide.
export const TIERS = {
  high: { name: 'high', dpr: 1, grid: 257, drops: 70000, rocks: 340, rockShapes: 14, rockDetail: 4, trees: 200, treeForms: 8, treeRadial: 8,
    shrubs: 700, grass: 30000, shadowSize: 2048, reflection: true },
  lite: { name: 'lite', dpr: 1, grid: 161, drops: 22000, rocks: 170, rockShapes: 8, rockDetail: 3, trees: 120, treeForms: 6, treeRadial: 6,
    shrubs: 300, grass: 9000, shadowSize: 1024, reflection: false },
};
