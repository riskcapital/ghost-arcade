import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { compileGraph } from './compiler';
import { autoControls } from './studio/autoControls';
import { FEATURED_SPECTERS, GRAPH_TEMPLATES } from './studio/templates';

describe('featured Specters', () => {
  it('each is a template that compiles with its layer controls and ships a picture', () => {
    for (const id of FEATURED_SPECTERS) {
      const template = GRAPH_TEMPLATES.find((t) => t.id === id);
      expect(template, id).toBeTruthy();
      const result = compileGraph(autoControls(template!.make()));
      expect(result.issues, id).toEqual([]);
      expect(result.bundle!.manifest.controls.length, id).toBeGreaterThan(3);
      expect(existsSync(join(__dirname, '../../../public/apparition-featured', `${id}.jpg`)), id).toBe(true);
    }
  });

  it('installs under distinct ids', () => {
    const ids = FEATURED_SPECTERS.map((id) => GRAPH_TEMPLATES.find((t) => t.id === id)!.make().id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
