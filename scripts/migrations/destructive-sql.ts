import { bareName, keyword, type Statement, statementsIn } from './sql.ts';

export type DestructiveSql = {
  kind: 'drop table' | 'rebuild table' | 'drop column' | 'delete' | 'update';
  statement: string;
};

/** The table named at this position, and the position after it. */
function tableAt({ tokens }: Statement, position: number): { name: string; next: number } {
  let start = position;
  if (keyword(tokens[start]) === 'IF') {
    start += keyword(tokens[start + 1]) === 'NOT' ? 3 : 2;
  }
  if (tokens[start + 1]?.text === '.') start += 2;
  return { name: bareName(tokens[start]), next: start + 1 };
}

/** The name a statement gives to a table, by making it or renaming another. */
function tableNamedBy(statement: Statement): string | null {
  const words = statement.tokens.map(keyword);
  if (words[0] === 'CREATE') {
    const position = words.indexOf('TABLE');
    return position === 1 || position === 2 ? tableAt(statement, position + 1).name : null;
  }
  if (words[0] === 'ALTER') {
    const { next } = tableAt(statement, 2);
    const isRenamed = words[next] === 'RENAME' && words[next + 1] === 'TO';
    return isRenamed ? bareName(statement.tokens[next + 2]) : null;
  }
  return null;
}

/** The verb that a WITH clause leads up to, which is the first outside its brackets. */
function verbOf(words: readonly (string | undefined)[]): number {
  if (words[0] !== 'WITH') return 0;
  let depth = 0;
  return words.findIndex((word) => {
    if (word === '(') depth += 1;
    if (word === ')') depth -= 1;
    return depth === 0 && /^(SELECT|INSERT|REPLACE|UPDATE|DELETE)$/.test(word ?? '');
  });
}

function kindOf(
  statement: Statement,
  tablesNamed: ReadonlySet<string | null>,
): DestructiveSql['kind'] | null {
  const words = statement.tokens.map(keyword);
  const verb = verbOf(words);

  switch (words[verb]) {
    case 'DROP':
      if (words[1] !== 'TABLE') return null;
      return tablesNamed.has(tableAt(statement, 2).name) ? 'rebuild table' : 'drop table';
    case 'ALTER':
      return words[tableAt(statement, 2).next] === 'DROP' ? 'drop column' : null;
    case 'DELETE':
    // Replacing a row deletes the one it conflicts with.
    case 'REPLACE':
      return 'delete';
    case 'UPDATE':
      return 'update';
    case 'INSERT':
      if (words[verb + 1] === 'OR' && words[verb + 2] === 'REPLACE') return 'delete';
      return words.some((word, index) => word === 'DO' && words[index + 1] === 'UPDATE')
        ? 'update'
        : null;
    default:
      return null;
  }
}

/**
 * Finds SQL that can lose or rewrite what is stored. It prefers a false alarm to
 * a miss, except that it leaves out what a trigger would do when it runs later.
 */
export function findDestructiveSql(sql: string): DestructiveSql[] {
  const statements = statementsIn(sql);
  const tablesNamed = new Set(statements.map(tableNamedBy));
  return statements.flatMap((statement) => {
    const kind = kindOf(statement, tablesNamed);
    return kind ? [{ kind, statement: statement.text }] : [];
  });
}
