import type { ReactNode } from 'react';
import { m } from '../../paraglide/messages.js';
import type { CatalogueMatch } from '../../server/queries.ts';
import { detailsOf } from '../stub-face.ts';
import * as styles from './log.css.ts';

/** One title that the catalogues have, to be chosen. */
export function Match({
  match,
  onPress,
}: {
  match: CatalogueMatch;
  onPress: () => void;
}): ReactNode {
  const { name, originalName, held } = match;
  return (
    <li>
      <button type="button" className={styles.match} onClick={onPress}>
        <span className={styles.matchName}>{name}</span>
        <span className={styles.details}>
          <span>{detailsOf(match)}</span>
          {originalName && originalName !== name && <span>{originalName}</span>}
          {held && <span>{m.in_your_library()}</span>}
        </span>
      </button>
    </li>
  );
}
