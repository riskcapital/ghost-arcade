import { describe, expect, it } from 'vitest';
import { createAutosaveGate } from './autosaveGate';

describe('autosave gate', () => {
  it('an idle clean project skips the export until an edit or the full-check interval', () => {
    const gate = createAutosaveGate(300_000);
    expect(gate.shouldCheck(0)).toBe(true);
    gate.checked(0, false);
    // Ten quiet ticks: no export.
    for (let t = 30_000; t <= 270_000; t += 30_000) expect(gate.shouldCheck(t)).toBe(false);
    expect(gate.shouldCheck(300_000)).toBe(true);
    gate.checked(300_000, false);
    gate.touch(); // one edit
    expect(gate.shouldCheck(330_000)).toBe(true);
    gate.checked(330_000, true); // dirty: keeps checking and writing
    expect(gate.shouldCheck(360_000)).toBe(true);
  });
});
