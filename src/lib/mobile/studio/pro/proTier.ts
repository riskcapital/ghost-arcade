/**
 * Ghost Arcade Pro ranks the iPad by its chip, not its memory (spec 1.12): the 6 GB A12X would
 * otherwise sit beside an M1. The chip comes from the model identifier the app reports
 * (`iPad8,1` is the 2018 iPad Pro, A12X). Unknown identifiers fall back to the memory rule.
 *
 *   economy   A12 / A13 iPads that are not Pro (iPad mini 5, iPad Air 3, iPad 8th and 9th gen)
 *   balanced  A12X / A12Z iPad Pro, and A14 to A17 Pro iPads (Air 4, iPad 10th / 11th gen, mini 6 / 7)
 *   high      M-series iPads
 */
import { IPAD_TIER_LIMITS, type IpadTierLimits } from '../../../ipadShow/ipadShowSchema';
import { deviceTier, type DeviceHints, type DeviceTier } from '../qualityGovernor';

const BALANCED = new Set(['13,1', '13,2', '13,18', '13,19', '14,1', '14,2', '15,7', '15,8', '16,1', '16,2']);

/** The tier of an iPad model identifier, or null when it is not one we know. */
export function tierOfModel(machine: string | undefined): DeviceTier | null {
  const m = /^iPad(\d+),(\d+)$/.exec(machine?.trim() ?? '');
  if (!m) return null;
  const major = Number(m[1]);
  if (major === 8) return 'balanced';
  if (major === 11 || major === 12) return 'economy';
  if (major < 8) return 'economy';
  if (major >= 13) return BALANCED.has(`${m[1]},${m[2]}`) ? 'balanced' : 'high';
  return null;
}

export function proDeviceTier(hints: DeviceHints & { machine?: string } = {}): DeviceTier {
  return tierOfModel(hints.machine) ?? deviceTier(hints);
}

export const proTierLimits = (tier: DeviceTier): IpadTierLimits => IPAD_TIER_LIMITS[tier];

/** The chip, for the status bar and the show's report ("A12X"); empty when unknown. */
export function chipOfModel(machine: string | undefined): string {
  const m = /^iPad(\d+),(\d+)$/.exec(machine?.trim() ?? '');
  if (!m) return '';
  const [major, minor] = [Number(m[1]), Number(m[2])];
  if (major === 8) return minor >= 9 ? 'A12Z' : 'A12X';
  if (major === 11) return 'A12';
  if (major === 12) return 'A13';
  if (major === 13) return [1, 2, 18, 19].includes(minor) ? 'A14' : 'M1';
  if (major === 14) return minor <= 2 ? 'A15' : 'M2';
  if (major === 15) return minor >= 7 ? 'A16' : 'M3';
  if (major === 16) return minor <= 2 ? 'A17 Pro' : 'M4';
  if (major === 17) return 'M5';
  return '';
}

/** The picture size a new set starts at in Ghost Arcade Pro: 1080p on M-series iPads, else the stock 720p. */
export const proDefaultQuality = (tier: DeviceTier): 720 | 1080 => (tier === 'high' ? 1080 : 720);
