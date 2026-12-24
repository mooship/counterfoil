/** What went wrong before the server could say anything itself. */
export const unanswered = {
  unreachable: 'The server could not be reached. Check your connection, then try again.',
  bad_answer: 'The server is not answering as it should. Try again in a few minutes.',
} as const;
