import { bareName, keyword, type Statement, statementsIn, triggerBody } from './sql.ts';

export type DestructiveSql = {
  kind:
    | 'drop table'
    | 'rebuild table'
    | 'drop column'
    | 'drop trigger'
    | 'drop view'
    | 'delete'
    | 'update';
  /** The table that loses something, or the trigger or view that is dropped, in lower case. */
  name: string;
  /** The column, in lower case, if that is all that is dropped. */
  column?: string;
  statement: string;
  /** It is what a new trigger will do when it fires, and not what the migration does itself. */
  byTrigger?: true;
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

function destructionIn(
  statement: Statement,
  tablesNamed: ReadonlySet<string | null>,
): DestructiveSql | null {
  const words = statement.tokens.map(keyword);
  const verb = verbOf(words);
  const found = (kind: DestructiveSql['kind'], position: number): DestructiveSql => ({
    kind,
    name: tableAt(statement, position).name,
    statement: statement.text,
  });
  const afterConflictRule = words[verb + 1] === 'OR' ? verb + 3 : verb + 1;

  switch (words[verb]) {
    case 'DROP':
      if (words[1] === 'TRIGGER') return found('drop trigger', 2);
      if (words[1] === 'VIEW') return found('drop view', 2);
      if (words[1] !== 'TABLE') return null;
      return found(tablesNamed.has(tableAt(statement, 2).name) ? 'rebuild table' : 'drop table', 2);
    case 'ALTER': {
      const { next } = tableAt(statement, 2);
      if (words[next] !== 'DROP') return null;
      const column = statement.tokens[words[next + 1] === 'COLUMN' ? next + 2 : next + 1];
      return { ...found('drop column', 2), column: bareName(column) };
    }
    case 'DELETE':
    // Replacing a row deletes the one it conflicts with.
    case 'REPLACE':
      return found('delete', verb + 2);
    case 'UPDATE':
      return found('update', afterConflictRule);
    case 'INSERT':
      if (words[verb + 2] === 'REPLACE') return found('delete', afterConflictRule + 1);
      return words.some((word, index) => word === 'DO' && words[index + 1] === 'UPDATE')
        ? found('update', afterConflictRule + 1)
        : null;
    default:
      return null;
  }
}

/** The search index is made from other tables, so nothing is lost when a trigger rewrites it. */
const searchTables: readonly string[] = ['title_search', 'title_search_rows'];

/**
 * Finds SQL that can lose or rewrite what is stored, or that drops a trigger or
 * view. It prefers a false alarm to a miss: what a new trigger does counts at
 * once, because a write in any later migration could fire it.
 */
export function findDestructiveSql(sql: string): DestructiveSql[] {
  const statements = statementsIn(sql);
  const tablesNamed = new Set(statements.map(tableNamedBy));
  const destruction = (found: readonly Statement[]) =>
    found
      .map((statement) => destructionIn(statement, tablesNamed))
      .filter((destructive) => destructive !== null);
  return statements.flatMap((statement) => [
    ...destruction([statement]),
    ...destruction(triggerBody(statement))
      .filter(({ name }) => !searchTables.includes(name))
      .map((found) => ({ ...found, byTrigger: true as const })),
  ]);
}
