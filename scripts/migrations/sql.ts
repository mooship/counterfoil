/** A word, a quoted name, a string or one character of punctuation, with its place in the SQL. */
type Token = { text: string; start: number; end: number };

export type Statement = { text: string; tokens: Token[] };

// SQLite skips a byte-order mark like a space, so it must not hide the word after it.
const tokenPattern =
  /\uFEFF|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|[\w$\u0080-\uffff]+|<>|[<>=!]=|\S/g;

function tokensIn(sql: string): Token[] {
  return [...sql.matchAll(tokenPattern)]
    .filter(([text]) => !/^(\uFEFF|--|\/\*)/.test(text))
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
  return (/^["'`[]/.test(name) ? name.slice(1, -1) : name).toLowerCase();
}

function createsTrigger(tokens: readonly Token[]): boolean {
  const [first, second, third] = tokens.map(keyword);
  const isTemporary = second === 'TEMP' || second === 'TEMPORARY';
  return first === 'CREATE' && (isTemporary ? third : second) === 'TRIGGER';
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

/** What a trigger will run, or nothing if the statement does not make one. */
export function triggerBody({ text, tokens }: Statement): Statement[] {
  const [first] = tokens;
  const end = tokens.at(-1);
  // After a dot it is the name of a column.
  const begin = tokens.find(
    (token, index) => keyword(token) === 'BEGIN' && tokens[index - 1]?.text !== '.',
  );
  if (!(createsTrigger(tokens) && first && begin && end)) return [];
  return statementsIn(text.slice(begin.end - first.start, end.start - first.start));
}
