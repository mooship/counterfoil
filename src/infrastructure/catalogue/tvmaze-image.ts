/** Whether this is an image on TVmaze's own image host, over HTTPS. No other address is kept. */
export function isTvmazeImage(address: string): boolean {
  const url = URL.canParse(address) ? new URL(address) : null;
  return (
    url !== null &&
    url.protocol === 'https:' &&
    url.host === 'static.tvmaze.com' &&
    url.username === '' &&
    url.password === ''
  );
}
