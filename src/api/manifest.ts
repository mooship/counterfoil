/** The light theme's `bg`, which the launch screen and the bar above an installed app take. */
const background = '#EEF2F1';

const icon = (file: string, size: number, purpose: 'any' | 'maskable') => ({
  src: `/icons/${file}`,
  sizes: `${size}x${size}`,
  type: 'image/png',
  purpose,
});

/**
 * What a browser is told about the app as it is installed. The Worker writes it, as only it
 * knows the instance's name. It is public, as the name is on the consent page too.
 */
export function manifest(instanceName: string) {
  return {
    name: instanceName,
    short_name: instanceName,
    id: '/',
    start_url: '/',
    scope: '/',
    lang: 'en-GB',
    display: 'standalone',
    background_color: background,
    theme_color: background,
    icons: [
      icon('icon-192.png', 192, 'any'),
      icon('icon-512.png', 512, 'any'),
      icon('maskable-512.png', 512, 'maskable'),
    ],
  };
}
