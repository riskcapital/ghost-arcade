/** Compatibility builds must opt in; a 1.9 tag alone says nothing about its renderer. */
export const COMPATIBILITY_MARKER = '<!-- ghost-arcade-channel: compatibility -->';
/**
 * Where installed copies ask for the current Studio release. The releases
 * repository is private, so asking GitHub answers 404 and no update notice
 * would ever show.
 */
export const STUDIO_UPDATE_URL = 'https://ghostarcade.live/api/updates/latest?product=studio';
export interface CompatibilityRelease { tag_name: string; body?: string; draft?: boolean; prerelease?: boolean; html_url?: string }
/** Studio releases are tagged `studio-vX.Y.Z`; earlier compatibility builds `vX.Y.Z`. */
export const STUDIO_TAG_PREFIX = 'studio-v';
const RELEASE_TAG = /^(?:studio-)?v?\d+\.\d+\.\d+$/;
/** The version number inside a release tag (`studio-v2.0.0` and `v1.9.996` alike). */
export function releaseVersion(tag: string | null | undefined): string {
  return (tag ?? '').replace(/^(?:studio-)?v/, '');
}
export function isStudioRelease(tag: string | null | undefined): boolean {
  return (tag ?? '').startsWith(STUDIO_TAG_PREFIX);
}
/** What the release is called in the update alert. */
export function releaseProductName(tag: string | null | undefined): string {
  return isStudioRelease(tag) ? 'Ghost Arcade Studio' : 'Ghost Arcade';
}
/** A tag as people read it: `Studio 2.0.0` or `v1.9.996`. */
export function formatReleaseTag(tag: string | null | undefined): string {
  return isStudioRelease(tag) ? `Studio ${releaseVersion(tag)}` : `v${releaseVersion(tag)}`;
}
export function selectCompatibilityRelease(releases: CompatibilityRelease[]): CompatibilityRelease | null {
  const eligible = releases.filter(release => !!release && typeof release.tag_name === 'string'
    && !release.draft && !release.prerelease
    && RELEASE_TAG.test(release.tag_name)
    && (release.tag_name === 'v1.9.995' || release.body?.includes(COMPATIBILITY_MARKER)));
  eligible.sort((a, b) => {
    const av = releaseVersion(a.tag_name).split('.').map(Number);
    const bv = releaseVersion(b.tag_name).split('.').map(Number);
    for (let i = 0; i < 3; i++) if (av[i] !== bv[i]) return bv[i] - av[i];
    return 0;
  });
  return eligible[0] ?? null;
}
/** The newest Studio release. Fails when the answer is not a Studio release. */
export async function fetchCompatibilityRelease(): Promise<CompatibilityRelease> {
  const response = await fetch(STUDIO_UPDATE_URL, {
    headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`Update check: ${response.status}`);
  const release = selectCompatibilityRelease([await response.json()]);
  if (!release) throw new Error('Update check: the answer names no Studio release.');
  return release;
}
