export type DatabaseProbe = {
  /** Resolves once the database has answered, having read and written nothing. */
  ping(): Promise<void>;
};

export type Timer = {
  /** Resolves once this time has passed. Giving up through the signal stops the timer. */
  sleep(milliseconds: number, signal: AbortSignal): Promise<void>;
};

export type HealthPorts = { database: DatabaseProbe; timer: Timer };
