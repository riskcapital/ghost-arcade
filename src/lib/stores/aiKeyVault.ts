/**
 * The AI provider keys' home in the desktop app: the main process, which
 * encrypts them with Electron's safeStorage (electron/ai-keys.cjs).
 *
 * Settings used to keep them in localStorage, encrypted with a key that sat
 * next to them. On the first launch with the vault, keys found there move
 * into it once and the local copies go; from then on settings saves leave
 * the keys out of localStorage and hand changed ones to the vault.
 *
 * Where there is no vault (a browser, the phone, Linux without a keyring)
 * the settings store keeps its own encrypted copy, as before.
 */

import { invoke, isDesktopApp } from '../bridge';

export const AI_KEY_FIELDS = ['claudeApiKey', 'geminiApiKey', 'lumaApiKey'] as const;
export type AiKeyField = (typeof AI_KEY_FIELDS)[number];
export type AiKeys = Record<AiKeyField, string>;

interface VaultHost {
  invoke: (command: string, args?: unknown) => Promise<unknown>;
}

interface VaultReply {
  ok?: boolean;
  available?: boolean;
  keys?: Partial<Record<AiKeyField, unknown>>;
}

type Mode = 'unknown' | 'vault' | 'local';

let mode: Mode = 'unknown';
/** The keys as the vault holds them, once open. */
let held: AiKeys | null = null;
let hostOverride: VaultHost | null | undefined;

function host(): VaultHost | null {
  if (hostOverride !== undefined) return hostOverride;
  return isDesktopApp ? { invoke: (command, args) => invoke(command, args as Record<string, unknown> | undefined) } : null;
}

export function emptyAiKeys(): AiKeys {
  return { claudeApiKey: '', geminiApiKey: '', lumaApiKey: '' };
}

export function pickAiKeys(source: Partial<Record<AiKeyField, unknown>> | null | undefined): AiKeys {
  const keys = emptyAiKeys();
  for (const field of AI_KEY_FIELDS) {
    const value = source?.[field];
    if (typeof value === 'string') keys[field] = value;
  }
  return keys;
}

export function hasAnyAiKey(keys: Partial<Record<AiKeyField, unknown>>): boolean {
  return AI_KEY_FIELDS.some((field) => typeof keys[field] === 'string' && (keys[field] as string).length > 0);
}

/** Whether the keys are kept by the vault (and so must stay out of localStorage). */
export function aiKeyVaultActive(): boolean {
  return mode === 'vault';
}

/**
 * Open the vault. Keys in `fromLocal` (the decrypted localStorage copies)
 * that the vault does not have yet move into it. Returns the keys to use, or
 * null when there is no vault and the local copies stay in charge.
 */
export async function openAiKeyVault(fromLocal: AiKeys): Promise<AiKeys | null> {
  const vault = host();
  if (!vault) { mode = 'local'; return null; }
  try {
    const reply = (await vault.invoke('ai_keys_get')) as VaultReply | null;
    if (!reply?.ok || !reply.available) { mode = 'local'; return null; }
    const keys = pickAiKeys(reply.keys);
    const moving: Partial<AiKeys> = {};
    for (const field of AI_KEY_FIELDS) {
      if (!keys[field] && fromLocal[field]) moving[field] = fromLocal[field];
    }
    if (Object.keys(moving).length > 0) {
      const stored = (await vault.invoke('ai_keys_set', moving)) as VaultReply | null;
      if (!stored?.ok) { mode = 'local'; return null; }
      Object.assign(keys, moving);
    }
    held = keys;
    mode = 'vault';
    return { ...keys };
  } catch {
    mode = 'local';
    return null;
  }
}

/** Hand the vault the keys that changed. False when it did not take them. */
export async function storeAiKeys(keys: Partial<Record<AiKeyField, unknown>>): Promise<boolean> {
  const vault = host();
  if (mode !== 'vault' || !held || !vault) return false;
  const next = pickAiKeys({ ...held, ...keys });
  const changed: Partial<AiKeys> = {};
  for (const field of AI_KEY_FIELDS) if (next[field] !== held[field]) changed[field] = next[field];
  if (Object.keys(changed).length === 0) return true;
  try {
    const reply = (await vault.invoke('ai_keys_set', changed)) as VaultReply | null;
    if (!reply?.ok) return false;
    held = { ...held, ...changed };
    return true;
  } catch {
    return false;
  }
}

/** Tests only: a stand-in for the main process, and a fresh start. */
export function resetAiKeyVaultForTests(stub?: VaultHost | null): void {
  mode = 'unknown';
  held = null;
  hostOverride = stub;
}
