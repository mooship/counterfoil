/** A word, a quoted name, a string or one character of punctuation, with its place in the SQL. */
type Token = { text: string; start: number; end: number };

export type Statement = { text: string; tokens: Token[] };

const tokenPattern =
  /--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|[\w$\u0080-\uffff]+|<>|[<>=!]=|\S/g;

function tokensIn(sql: string): Token[] {
  return [...sql.matchAll(tokenPattern)]
    .filter(([text]) => !text.startsWith('--') && !text.startsWith('/*'))
    .map((match) => ({
      text: match[0],
      start: match.index,
      end: match.index + match[0].length,
    }));
}

/** A keyword in capitals. Quoted names and strings keep their quotes, so they never look like one. */
export const keyword = (token: Token | undefined) => token?.text.toUpperCase();

/** What a name refers to, however it is quoted. SQLite ignores the case of names. */
export function bareName(token: Token | undefined): string {
  const name = token?.text ?? '';
  return (/^["`[]/.test(name) ? name.slice(1, -1) : name).toLowerCase();
}

function createsTrigger(tokens: readonly Token[]): boolean {
  const [first, second, third] = tokens.map(keyword);
  return first === 'CREATE' && (second === 'TRIGGER' || third === 'TRIGGER');
}

/** Splits SQL at its semicolons, except for those inside a trigger. */
export function statementsIn(sql: string): Statement[] {
  const statements: Statement[] = [];
  let current: Token[] = [];

  const finish = () => {
    const [first] = current;
    const last = current.at(-1);
    if (first && last) {
      statements.push({ text: sql.slice(first.start, last.end), tokens: current });
    }
    current = [];
  };

  for (const token of tokensIn(sql)) {
    if (token.text !== ';') {
      current.push(token);
      continue;
    }
    // An END after a semicolon closes the trigger. Any other closes a CASE.
    const closesTrigger = keyword(current.at(-1)) === 'END' && current.at(-2)?.text === ';';
    if (createsTrigger(current) && !closesTrigger) current.push(token);
    else finish();
  }
  finish();
  return statements;
}
