import { describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { closeOutputOnEscape } = require('../../../electron/output-escape.cjs');

/** A stand-in BrowserWindow: records its before-input-event listener. */
function fakeWindow() {
  let listener: ((event: { preventDefault: () => void }, input: Record<string, unknown>) => void) | null = null;
  const win = {
    close: vi.fn(),
    isDestroyed: () => false,
    webContents: { on: (name: string, fn: typeof listener) => { if (name === 'before-input-event') listener = fn; } },
  };
  const press = (input: Record<string, unknown>) => {
    const event = { preventDefault: vi.fn() };
    listener?.(event, { type: 'keyDown', ...input });
    return event;
  };
  return { win, press };
}

describe('Esc on an output window', () => {
  it('closes it on a bare Esc, and leaves other keys and Esc with a modifier to the page', () => {
    const { win, press } = fakeWindow();
    closeOutputOnEscape(win);
    expect(press({ key: 'b' }).preventDefault).not.toHaveBeenCalled();
    press({ key: 'Escape', meta: true });
    expect(win.close).not.toHaveBeenCalled();
    const event = press({ key: 'Escape' });
    expect(event.preventDefault).toHaveBeenCalled();
    expect(win.close).toHaveBeenCalledTimes(1);
  });
});
