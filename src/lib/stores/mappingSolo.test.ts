import { describe, expect, it } from 'vitest';
import { get } from 'svelte/store';
import { hiddenBySolo, mappingSolo, toggleMappingSolo } from './mappingSolo';

describe('mapping solo', () => {
  it('hides every other layer only while the soloed layer exists', () => {
    expect(hiddenBySolo(null, 'a', ['a', 'b'])).toBe(false);
    expect(hiddenBySolo('a', 'a', ['a', 'b'])).toBe(false);
    expect(hiddenBySolo('a', 'b', ['a', 'b'])).toBe(true);
    expect(hiddenBySolo('gone', 'b', ['a', 'b'])).toBe(false);
  });
  it('toggles on and off', () => {
    toggleMappingSolo('a');
    expect(get(mappingSolo)).toBe('a');
    toggleMappingSolo('a');
    expect(get(mappingSolo)).toBe(null);
  });
});
