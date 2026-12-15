import { describe, expect, it } from 'vitest';
import { buildIpadExportPlan } from './plan';
import { bigTimelineProject } from './bigTimeline.testutil';
import { nameList } from './peakLoad';

describe('peak load', () => {
  it('finds the busiest moment and reports the limits of the target', () => {
    const project = bigTimelineProject(20, 120);
    const all = buildIpadExportPlan({ exported: project }, { tier: 'all' });
    const high = buildIpadExportPlan({ exported: project }, { tier: 'high' });
    const limits = (p: typeof all) => p.report.filter((r) => r.code.startsWith('limit.'));
    expect(limits(all).length).toBeGreaterThan(0);
    expect(limits(high).length).toBeLessThan(limits(all).length);
    const item = limits(all).find((r) => r.code === 'limit.videos-at-once')!;
    expect(item.values?.max).toBe(4);
    expect(item.where?.time?.[1]).toBeGreaterThan(item.where!.time![0]);
    expect(item.fix).toBe('target-high');
    expect(item.subject.length).toBeGreaterThan(0);
  });

  it('names surfaces plainly', () => {
    expect(nameList(['Booth'])).toBe('Booth');
    expect(nameList(['A', 'B'])).toBe('A and B');
    expect(nameList(['A', 'B', 'C', 'D', 'E'])).toBe('A, B and 3 more');
  });
});
