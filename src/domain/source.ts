import { z } from 'zod';

/** Where the code is published. A copy that changes it says where its own is instead. */
export const upstreamSource = 'https://github.com/mooship/counterfoil';

// No `@` before the path, as a name or a password there would be given to everyone who follows it.
const withoutCredentials = /^https:\/\/[^/?#@\\\s]+(?:[/?#]\S*)?$/;

/** Where anyone who uses a running copy gets its source, as section 13 of its licence asks. */
export const sourceUrlSchema = z.url({ protocol: /^https$/ }).regex(withoutCredentials);

/**
 * The licence as the copy itself publishes it, where that can be told from the address of its
 * source, and otherwise the text of those who wrote it.
 */
export function licenceAddress(source: string): string {
  const onGitHub = /^https:\/\/github\.com\/[^/?#]+\/[^/?#]+?(?=(?:\.git)?\/?$)/.exec(source)?.[0];
  return onGitHub ? `${onGitHub}/blob/main/LICENSE` : 'https://www.gnu.org/licenses/agpl-3.0.html';
}
