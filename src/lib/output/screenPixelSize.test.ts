import { describe, expect, it } from 'vitest';
import { capPixelSize, screenPixelSize, SCREEN_PIXEL_BUDGET } from './screenPixelSize';

const mac = { capScaledModes: true, fallbackWidth: 1920, fallbackHeight: 1080 };
const win = { capScaledModes: false, fallbackWidth: 1920, fallbackHeight: 1080 };

describe('screenPixelSize', () => {
  it('draws a Screen at its display\'s own pixels', () => {
    expect(screenPixelSize({ width: 1920, height: 1080, scaleFactor: 1 }, mac)).toEqual({ width: 1920, height: 1080 });
    // A 4K TV in its default HiDPI mode: exactly the panel.
    expect(screenPixelSize({ width: 1920, height: 1080, scaleFactor: 2 }, mac)).toEqual({ width: 3840, height: 2160 });
    // A portrait projector.
    expect(screenPixelSize({ width: 1080, height: 1920, scaleFactor: 1 }, mac)).toEqual({ width: 1080, height: 1920 });
  });

  it('holds macOS scaled modes of a 4K panel to the panel\'s pixels', () => {
    // "Looks like 2560x1440": a 5K backing store.
    expect(screenPixelSize({ width: 2560, height: 1440, scaleFactor: 2 }, mac)).toEqual({ width: 3840, height: 2160 });
    // "Looks like 3008x1692": 6K.
    const six = screenPixelSize({ width: 3008, height: 1692, scaleFactor: 2 }, mac);
    expect(six.width * six.height).toBeLessThanOrEqual(SCREEN_PIXEL_BUDGET);
    expect(six.width).toBeGreaterThanOrEqual(3838);
    // "Looks like 3840x2160": 8K.
    expect(screenPixelSize({ width: 3840, height: 2160, scaleFactor: 2 }, mac)).toEqual({ width: 3840, height: 2160 });
    // Portrait keeps its shape.
    expect(screenPixelSize({ width: 1440, height: 2560, scaleFactor: 2 }, mac)).toEqual({ width: 2160, height: 3840 });
  });

  it('keeps an ultrawide HiDPI Screen\'s shape inside the budget', () => {
    const size = screenPixelSize({ width: 2560, height: 1080, scaleFactor: 2 }, mac);
    expect(size.width * size.height).toBeLessThanOrEqual(SCREEN_PIXEL_BUDGET);
    expect(size.width / size.height).toBeCloseTo(5120 / 2160, 2);
  });

  it('leaves real rasters alone: scale 1 on macOS, and Windows scaling', () => {
    // A native 5K panel at scale 1 is that mode.
    expect(screenPixelSize({ width: 5120, height: 1440, scaleFactor: 1 }, mac)).toEqual({ width: 5120, height: 1440 });
    // Windows reports the physical raster exactly: a 150% 4K projector.
    expect(screenPixelSize({ width: 2560, height: 1440, scaleFactor: 1.5 }, win)).toEqual({ width: 3840, height: 2160 });
    expect(screenPixelSize({ width: 2560, height: 1440, scaleFactor: 2 }, win)).toEqual({ width: 5120, height: 2880 });
  });

  it('never exceeds the texture edge limit', () => {
    expect(screenPixelSize({ width: 16000, height: 1000, scaleFactor: 1 }, win).width).toBe(8192);
  });

  it('falls back to the master canvas for an unknown display', () => {
    expect(screenPixelSize(undefined, mac)).toEqual({ width: 1920, height: 1080 });
    expect(screenPixelSize({ width: 0, height: 0, scaleFactor: 2 }, { ...mac, fallbackWidth: 3840, fallbackHeight: 1080 }))
      .toEqual({ width: 3840, height: 1080 });
  });
});

describe('capPixelSize', () => {
  it('returns sizes inside the budget unchanged', () => {
    expect(capPixelSize(3840, 2160)).toEqual({ width: 3840, height: 2160 });
    expect(capPixelSize(1280.4, 719.6)).toEqual({ width: 1280, height: 720 });
  });
});
