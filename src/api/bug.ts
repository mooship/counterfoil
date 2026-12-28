/** A line of a V8 stack that says where in the code something happened, and nothing else. */
const PLACE =
  /^ {4}at (?:(?:async |new )?[\w$.<> [\]]+ \([^()\s]+:\d+:\d+\)|(?:async )?[^()\s]+:\d+:\d+)$/;

/**
 * What the log may hold of a bug. A message, and so a cause, can quote what was searched for or
 * written, and a stack begins with the message, over as many lines as that has. So only what
 * follows the message is read, and of that only places. A stack is left out if the message is not
 * in it or is empty, as nothing then says where the message that it began with ends.
 */
export function describeBug(error: Error) {
  return {
    // The class, as code can give `name` any words.
    errorType: error.constructor.name,
    errorStack: placesAfterMessage(error),
  };
}

function placesAfterMessage({ message, stack }: Error) {
  // Anything can be put where the stack was.
  const start = typeof stack === 'string' && message ? stack.indexOf(message) : -1;
  if (!stack || start < 0) return [];
  const lines = stack.slice(start + message.length).split('\n');
  return lines.filter((line) => PLACE.test(line)).map((line) => line.trim());
}
