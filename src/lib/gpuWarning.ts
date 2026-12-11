/**
 * Which GPU the app is rendering on, and whether to warn that it is an
 * integrated or software one.
 *
 * The native core reports the wgpu adapter it opened. Its device type is the
 * reliable signal; the adapter name is only a fallback for older cores.
 * Apple silicon GPUs are integrated by construction but they are the Mac's
 * only GPU and a fast one, so warning there would only nag every Mac user
 * with advice they cannot follow.
 */

export interface GpuInfo {
  renderer: string;
  vendor: string;
  /** Integrated or software rendering: worth a one-time performance hint. */
  isIntegrated: boolean;
}

export interface NativeAdapterStatus {
  adapter_name?: string | null;
  adapter_is_software?: boolean;
  native_caps?: {
    adapter_device_type?: string | null;
    adapter_vendor?: number | null;
  } | null;
}

const APPLE_VENDOR_ID = 0x106b;
const DISCRETE_NAME_PATTERNS = ['nvidia', 'geforce', 'rtx', 'gtx', 'quadro', 'radeon rx', 'radeon pro', 'arc a'];
const INTEGRATED_NAME_PATTERNS = [
  'intel', 'uhd', 'iris', 'hd graphics',
  'vega 3', 'vega 5', 'vega 6', 'vega 7', 'vega 8', 'vega 10', 'vega 11',
  'radeon(tm) graphics',
];
const SOFTWARE_NAME_PATTERNS = ['microsoft basic render', 'swiftshader', 'llvmpipe', 'lavapipe', 'softpipe'];

function vendorLabel(nameLower: string): string {
  if (nameLower.includes('nvidia')) return 'NVIDIA';
  if (nameLower.includes('amd') || nameLower.includes('radeon')) return 'AMD';
  if (nameLower.includes('intel')) return 'Intel';
  if (nameLower.includes('apple')) return 'Apple';
  return 'Unknown';
}

/** GPU info from the native core's status, or null if it named no adapter. */
export function nativeGpuInfo(status: NativeAdapterStatus | null | undefined): GpuInfo | null {
  const name = status?.adapter_name;
  if (!name) return null;
  const nameLower = name.toLowerCase();
  const deviceType = status?.native_caps?.adapter_device_type ?? '';
  const vendorId = Number(status?.native_caps?.adapter_vendor ?? 0);
  const software = !!status?.adapter_is_software
    || deviceType === 'Cpu'
    || SOFTWARE_NAME_PATTERNS.some(p => nameLower.includes(p));
  const apple = vendorId === APPLE_VENDOR_ID || nameLower.startsWith('apple');
  let isIntegrated: boolean;
  if (software) isIntegrated = true;
  else if (apple) isIntegrated = false;
  else if (deviceType === 'DiscreteGpu') isIntegrated = false;
  else if (deviceType === 'IntegratedGpu') isIntegrated = true;
  else {
    isIntegrated = !DISCRETE_NAME_PATTERNS.some(p => nameLower.includes(p))
      && INTEGRATED_NAME_PATTERNS.some(p => nameLower.includes(p));
  }
  return { renderer: name, vendor: apple ? 'Apple' : vendorLabel(nameLower), isIntegrated };
}

/** Whether to show the integrated/software GPU banner. Linux software
 *  rendering has its own setup notice (LinuxGpuNotice), so it is not
 *  warned about twice. */
export function shouldShowIntegratedGpuBanner(
  info: GpuInfo | null | undefined,
  opts: { dismissed: boolean; isLinux: boolean; adapterIsSoftware?: boolean },
): boolean {
  if (!info?.isIntegrated || opts.dismissed) return false;
  if (opts.isLinux && opts.adapterIsSoftware) return false;
  return true;
}
