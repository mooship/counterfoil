/**
 * Browsers list some time zones under a name that has been replaced since, though they know
 * the new one too. The database of time zones keeps both, so either can be stored.
 */
const renamed: Record<string, string> = {
  'Africa/Asmera': 'Africa/Asmara',
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'America/Catamarca': 'America/Argentina/Catamarca',
  'America/Coral_Harbour': 'America/Atikokan',
  'America/Cordoba': 'America/Argentina/Cordoba',
  'America/Godthab': 'America/Nuuk',
  'America/Indianapolis': 'America/Indiana/Indianapolis',
  'America/Jujuy': 'America/Argentina/Jujuy',
  'America/Louisville': 'America/Kentucky/Louisville',
  'America/Mendoza': 'America/Argentina/Mendoza',
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
  'Europe/Kiev': 'Europe/Kyiv',
  'Pacific/Enderbury': 'Pacific/Kanton',
  'Pacific/Ponape': 'Pacific/Pohnpei',
  'Pacific/Truk': 'Pacific/Chuuk',
};

function isKnown(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** The name of today, if this browser knows it. */
export function nameToday(timeZone: string): string {
  const name = renamed[timeZone];
  return name !== undefined && isKnown(name) ? name : timeZone;
}

export const zoneHere = () => nameToday(new Intl.DateTimeFormat().resolvedOptions().timeZone);

/** All that this browser knows, and the ones in use, which it may not list. */
export const zonesWith = (...others: string[]) =>
  [...new Set(['UTC', ...others, ...Intl.supportedValuesOf('timeZone')].map(nameToday))].sort();

/** As a person would write it. The names themselves are the same in every language. */
export const spoken = (zone: string) => zone.replaceAll('_', ' ');
