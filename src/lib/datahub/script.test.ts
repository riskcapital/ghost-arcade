import { describe, expect, it } from 'vitest';
import { createRequire } from 'module';
import { linesToFields, fieldsToLines } from './panel';

const require = createRequire(import.meta.url);
const { connector, cleanValues, declaredFields } = require('../../../electron/datahub/connectors/script.cjs');
const { scriptPageUrl, escapeScript, SCRIPT_CSP } = require('../../../electron/datahub/script-page.cjs');
const { createDataHubEngine } = require('../../../electron/datahub/engine.cjs');

describe('script feeds', () => {
  it('declares fields with optional ranges and keeps only finite numbers', () => {
    const fields = declaredFields({ fields: { wave: '0, 1', crowd: '' } });
    expect(fields).toEqual([{ key: 'wave', unit: '', domain: [0, 1] }, { key: 'crowd', unit: '', domain: null }]);
    expect(cleanValues({ wave: '0.5', crowd: Infinity, other: 3 }, fields)).toEqual({ wave: 0.5 });
  });

  it('refuses to start without code or fields', () => {
    expect(() => connector.create({ code: '', fields: { a: '' } }, {})).toThrow();
    expect(() => connector.create({ code: 'function update(){}', fields: {} }, {})).toThrow();
  });

  it('builds a page whose policy allows no eval, network, workers or frames, and that the code cannot break out of', () => {
    expect(SCRIPT_CSP).toContain("connect-src 'none'");
    expect(SCRIPT_CSP).not.toContain('unsafe-eval');
    expect(SCRIPT_CSP).toContain("worker-src 'none'");
    expect(escapeScript('x</script><script>alert(1)')).not.toMatch(/<\/script>/i);
    const html = Buffer.from(scriptPageUrl('function update(){return {a:1}}').split(',')[1], 'base64').toString();
    expect(html).toContain('Content-Security-Policy');
    expect(html).toContain('function update');
  });

  it('panel lines: names with optional ranges round-trip', () => {
    const { fields, errors } = linesToFields('script:js', 'wave = 0, 1\ncrowd\n9bad');
    expect(fields).toEqual({ wave: '0, 1', crowd: '' });
    expect(errors.length).toBe(1);
    expect(fieldsToLines('script:js', fields)).toBe('wave = 0, 1\ncrowd');
  });

  it('values pushed in from the script host become the feed\'s signals', () => {
    const engine = createDataHubEngine({ cacheDir: '', env: { fs: { promises: {} } } });
    engine.configure([{ id: 'mine', type: 'script:js', config: { code: 'function update(){}', fields: { wave: '0, 1' } } }]);
    engine.pushExternal('mine', { wave: 0.75 });
    let frame = engine.tick(0.016);
    for (let i = 0; i < 120; i++) frame = engine.tick(0.016);
    expect(frame.raw[0]).toBeCloseTo(0.75);
    engine.stop();
  });
});
