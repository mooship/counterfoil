/** How this browser installs an app that it has not offered to install. */
export type InstallPath =
  'ios' | 'mac-safari' | 'firefox-windows' | 'firefox-android' | 'firefox-without' | 'other';

export function installPath({
  userAgent,
  vendor,
  maxTouchPoints,
}: {
  userAgent: string;
  vendor: string;
  maxTouchPoints: number;
}): InstallPath {
  // Every browser on an iPhone or iPad is Apple's underneath, and an iPad says that it is a Mac.
  if (vendor.startsWith('Apple')) {
    if (maxTouchPoints > 1) return 'ios';
    if (userAgent.includes('Macintosh')) return 'mac-safari';
  }
  if (!userAgent.includes('Firefox/')) return 'other';
  if (userAgent.includes('Android')) return 'firefox-android';
  return userAgent.includes('Windows') ? 'firefox-windows' : 'firefox-without';
}
