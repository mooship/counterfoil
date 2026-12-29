export type BackupRecords = {
  /** When the last weekly backup that passed its checks was taken, or null if none is recorded. */
  readTakenAt(): Promise<Date | null>;
};
