/**
 * Which day it is where the owner is. On its own, so that the app can ask without bringing
 * the schemas with it.
 */
export function todayIn(timeZone: string, now: Date): string {
  const parts = new Intl.DateTimeFormat('en', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((candidate) => candidate.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export function yesterdayIn(timeZone: string, now: Date): string {
  // Counting back on the calendar, because a day is not always 24 hours long.
  const date = new Date(`${todayIn(timeZone, now)}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}
