const WRITERS = ['debug', 'dir', 'error', 'info', 'log', 'table', 'trace', 'warn'] as const;

/**
 * Returns the only way to write to Workers Logs. A dependency that writes to the console
 * itself could put an address or an error text there that a stranger chose, so whatever
 * it says is replaced by the news that it said something.
 */
export function takeOverConsole(target: Console): (entry: object) => void {
  const write = target.info.bind(target);
  for (const name of WRITERS) target[name] = () => write({ unexpectedLog: name });
  return write;
}
