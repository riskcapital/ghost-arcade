import { describe, expect, it } from 'vitest';
import type { WLEDController } from '../../types';
import { createWLEDEffect } from '../../wled/effects';
import { carriesLedFxDrag, ledBlockFromEffect, normalizeLedClip, readLedFxDrag, writeLedFxDrag, LED_FX_DRAG_MIME } from './ledClips';
import { renderTimelineLeds } from './ledRender';

function fakeTransfer(): DataTransfer {
  const data = new Map<string, string>();
  return {
    get types() { return Array.from(data.keys()); },
    setData: (k: string, v: string) => { data.set(k, v); },
    getData: (k: string) => data.get(k) ?? '',
    effectAllowed: 'none',
  } as unknown as DataTransfer;
}

const controller = { id: 'c', name: 'Strip', ipAddr: '10.0.0.2', ledCount: 4, enabled: true, ranges: [] } as unknown as WLEDController;

describe('LED FX cards on the Timeline', () => {
  it('a plain Color effect becomes a Colour block in its colour', () => {
    const fx = createWLEDEffect('solid-color');
    fx.color = '#ff0000';
    expect(ledBlockFromEffect(fx)).toMatchObject({ kind: 'colour', color: '#ff0000', brightness: 1, label: 'Color' });
  });

  it('a pattern becomes an Effect block with its pattern, colours and params', () => {
    const fx = createWLEDEffect('comet');
    fx.color = '#00ff00';
    fx.secondaryColor = '#0000ff';
    fx.amount = 0.5;
    const fields = ledBlockFromEffect(fx);
    expect(fields).toMatchObject({ kind: 'effect', pattern: 'comet', color: '#00ff00', color2: '#0000ff', amount: 0.5 });
    expect(normalizeLedClip({ ...fields, id: 'b', rowId: 'led:c', startTime: 0 })?.pattern).toBe('comet');
  });

  it('round-trips through the drag payload, and ignores other drags', () => {
    const fx = createWLEDEffect('solid-color');
    fx.color = '#123456';
    const dt = fakeTransfer();
    expect(carriesLedFxDrag(dt)).toBe(false);
    writeLedFxDrag(dt, fx);
    expect(carriesLedFxDrag(dt)).toBe(true);
    expect(readLedFxDrag(dt)).toMatchObject({ kind: 'colour', color: '#123456' });
    dt.setData(LED_FX_DRAG_MIME, JSON.stringify({ pattern: 'not-a-pattern' }));
    expect(readLedFxDrag(dt)).toBeNull();
  });

  it('a dropped Color block lights the whole strip in its colour, over the picture', () => {
    const fx = createWLEDEffect('solid-color');
    fx.color = '#ff0000';
    const clip = normalizeLedClip({ ...ledBlockFromEffect(fx), id: 'b', rowId: 'led:c', startTime: 0, duration: 4 })!;
    const out = new Uint8Array(12);
    const source = new Uint8Array(12).fill(200);
    const driven = renderTimelineLeds(controller, [clip], { time: 1, bpm: 120, source, lines: () => undefined } as never, out);
    expect(driven).toBe(true);
    expect(Array.from(out)).toEqual([255, 0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0]);
  });
});
