/** A day on this device's calendar, as in `2024-03-01`. */
export function dayOf(date: Date): string {
  const two = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}

export function dayBefore(date: Date): string {
  const before = new Date(date);
  before.setDate(date.getDate() - 1);
  return dayOf(before);
}
