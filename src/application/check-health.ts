import type { HealthPorts } from './ports/health.ts';

/** A monitor gives up too, and a slow database is as much news to it as a silent one. */
const TIME_LIMIT_MILLISECONDS = 1500;

/** Whether the database answers in time. */
export async function checkHealth({ database, timer }: HealthPorts): Promise<boolean> {
  const answered = new AbortController();
  try {
    return await Promise.race([
      database.ping().then(() => true),
      timer.sleep(TIME_LIMIT_MILLISECONDS, answered.signal).then(() => false),
    ]);
  } catch {
    return false;
  } finally {
    // Stops the timer. That its sleep then fails is of no interest, and the race has seen to it.
    answered.abort();
  }
}
