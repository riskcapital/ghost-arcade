import { describe, expect, it } from 'vitest';
import { createDefaultTextContent, effectiveTextShadowColor } from '../types';
import { BUNDLED_FONTS, fontFamilyFromFileName, isBundledFont } from './bundledFonts';
import { planTextReader } from '../renderer/textNative';

describe('text fixes', () => {
  it('a shadow left fully transparent draws as 65% black; a picked colour is kept', () => {
    expect(effectiveTextShadowColor({ shadowColor: 'rgba(0,0,0,0)' })).toBe('rgba(0,0,0,0.65)');
    expect(effectiveTextShadowColor({ shadowColor: 'rgba(0, 0, 0, 0.0)' })).toBe('rgba(0,0,0,0.65)');
    expect(effectiveTextShadowColor({ shadowColor: 'transparent' })).toBe('rgba(0,0,0,0.65)');
    expect(effectiveTextShadowColor({ shadowColor: '#ff0000' })).toBe('#ff0000');
    expect(effectiveTextShadowColor({ shadowColor: 'rgba(10,20,30,0.4)' })).toBe('rgba(10,20,30,0.4)');
    expect(createDefaultTextContent().shadowColor).toBe('rgba(0,0,0,0.65)');
  });

  it('lists every bundled font once, and names a font file after the file', () => {
    expect(new Set(BUNDLED_FONTS).size).toBe(BUNDLED_FONTS.length);
    expect(BUNDLED_FONTS).toHaveLength(13);
    expect(isBundledFont('Satoshi')).toBe(true);
    expect(isBundledFont('Arial')).toBe(false);
    expect(fontFamilyFromFileName('Acme_Display-Bold.otf')).toBe('Acme Display-Bold');
    expect(fontFamilyFromFileName('x.woff2')).toBe('x');
  });

  it('two reader layers keep their own plans', () => {
    const a = { ...createDefaultTextContent(), text: 'one two three four five six seven eight', reader: { enabled: true, unit: 'phrase' as const, wordsPerMinute: 220, wordsPerPhrase: 2, loop: true } };
    const b = { ...a, text: 'alpha beta gamma delta' };
    const planA = planTextReader(a, 1920, 1080);
    const planB = planTextReader(b, 1920, 1080);
    expect(planTextReader(a, 1920, 1080)).toBe(planA);
    expect(planTextReader(b, 1920, 1080)).toBe(planB);
    expect(planA).not.toBe(planB);
  });
});
