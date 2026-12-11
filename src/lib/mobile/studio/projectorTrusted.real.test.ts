/// <reference types="node" />
/**
 * Before/after on real runs the desktop saved:
 *   AUTOMAP_RUNS="<dir>/2026-12-10T02-4" npx vitest run projectorTrusted.real --disableConsoleIntercept
 * (every bundle.json under directories starting with that path). The per-cell
 * fit's own rms is mostly the stripe cells' half-cell rounding, so both fits
 * are also scored on the exact stripe edges that land on the room's planes.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, basename, join } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { decodeCaptures, planPatterns } from './structuredLight';
import { unpackDiagnostics, type AutoMapDiagnostics } from './autoMapDiagnostics';
import { fitProjector, sampleScan } from './meshMap';
import { findPlanes, fitProjectorTrusted, observationError, planeObservations } from './projectorTrusted';

const prefix = process.env.AUTOMAP_RUNS ?? '';
const runs = prefix && existsSync(dirname(prefix))
  ? readdirSync(dirname(prefix)).filter(n => n.startsWith(basename(prefix))).map(n => join(dirname(prefix), n, 'bundle.json')).filter(existsSync)
  : [];

describe.skipIf(!runs.length)('projector on trusted depth, real runs', () => {
  for (const file of runs) it(basename(dirname(file)), () => {
    const b = JSON.parse(readFileSync(file, 'utf8')) as AutoMapDiagnostics;
    const { captures, depth } = unpackDiagnostics(b, x => new Uint8Array(inflateRawSync(x)));
    const decoded = decodeCaptures(planPatterns(b.target.width, b.target.height, b.cell), captures);
    const grid = sampleScan(decoded, depth!, b.cell);
    const before = fitProjector(grid, b.cell)!;
    const after = fitProjectorTrusted(grid, decoded, depth!)!;
    expect(after).not.toBeNull();
    const obs = planeObservations(grid, decoded, depth!.intrinsics, findPlanes(grid));
    const agreed = obs.filter(o => observationError(after.P, o) < 4);
    const score = (P: number[]) => {
      const e = obs.map(o => observationError(P, o)).filter(Number.isFinite).sort((x, y) => x - y);
      const rms = Math.sqrt(agreed.reduce((s, o) => s + observationError(P, o) ** 2, 0) / agreed.length);
      return { median: e[e.length >> 1], rms };
    };
    const old = score(before.P), now = score(after.P);
    console.log(`${basename(dirname(file))}: per-cell fit ${before.rmsPx.toFixed(2)} px (its own measure); on ${agreed.length} plane edges: median ${old.median.toFixed(2)} -> ${now.median.toFixed(2)} px, rms ${old.rms.toFixed(2)} -> ${now.rms.toFixed(2)} px (${after.planes} planes, f ${after.pinhole.f.toFixed(0)} cx ${after.pinhole.cx.toFixed(0)} cy ${after.pinhole.cy.toFixed(0)})`);
    expect(now.median).toBeLessThan(old.median);
    expect(now.rms).toBeLessThan(old.rms);
  }, 600_000);
});
