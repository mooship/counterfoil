const wrappers = new Set(
  '! { builtin command do elif else env exec find if nice nohup sudo then time timeout until while xargs'.split(
    ' ',
  ),
);
const shells = new Set(['bash', 'dash', 'eval', 'sh', 'zsh']);
/** What a wrapper may start that the rules care about. */
const watched = /^(gh|cf|cloudflare|wrangler|npm|npx|pnpm|pnpx|yarn|bunx|bash|dash|eval|sh|zsh)$/;

/** Names that searches look for too, as in `xargs grep cf`. */
const isAlsoAWord = /^(cf|cloudflare)$/;

/** Options of the wrappers that take the next word, as in `env -u NAME` and `xargs -I ID`. */
const takesNext = /^-([CEILPRSadgknsu]|-(signal|unset|user))$/;

/** Whether the words of a wrapper lead to a program: options, their values, settings, numbers. */
function isStarted(wrapper: string, before: string[]): boolean {
  if (/^-(exec|ok)(dir)?$/.test(before.at(-1) ?? '')) return true;
  if (wrapper === 'find') return false;
  return before.every(
    (word, index) =>
      wrappers.has(word) ||
      /^([-{]|\w+=|[\d.]+[a-z]?$)/.test(word) ||
      takesNext.test(before[index - 1] ?? ''),
  );
}

/**
 * Whether `bun x` starts `cf` here. `bun` alone is not watched for, as it may be the value of a
 * wrapper's option, as in `sudo -u bun`.
 */
function startsCfWithBun([first = '', ...rest]: string[]): boolean {
  const [action, name = ''] = rest.filter((word) => !word.startsWith('-'));
  return nameOf(first) === 'bun' && action === 'x' && /^(cf|cloudflare)(@|$)/.test(name);
}

type Heredoc = { delimiter: string; quoted: boolean; receiver: string[] };

const nameOf = (word: string) => word.split('/').at(-1) ?? '';

/** Returns the programs that shell text would run, each as its name followed by its arguments. */
export function commandsIn(shellText: string): string[][] {
  const commands: string[][] = [];
  let position = 0;

  /** Reads commands up to the closing character of a substitution, or to the end of the text. */
  function readCommands(closing: string | null): void {
    let words: string[] = [];
    let word: string | null = null;
    let isRedirectTarget = false;
    let heredocs: Heredoc[] = [];
    commands.push(words);

    const endWord = () => {
      if (word === null) return;
      if (!isRedirectTarget) words.push(word);
      isRedirectTarget = false;
      word = null;
    };
    const endCommand = () => {
      endWord();
      isRedirectTarget = false;
      words = [];
      commands.push(words);
    };

    while (position < shellText.length) {
      const character = shellText[position] ?? '';
      if (character === closing) {
        position += 1;
        break;
      }
      if (character === '\\') {
        const escaped = shellText[position + 1] ?? '';
        if (escaped !== '\n') word = (word ?? '') + escaped;
        position += 2;
      } else if (character === "'") {
        const end = shellText.indexOf("'", position + 1);
        const stop = end === -1 ? shellText.length : end;
        word = (word ?? '') + shellText.slice(position + 1, stop);
        position = stop + 1;
      } else if (character === '"') {
        position += 1;
        word = (word ?? '') + readExpandedText('"');
      } else if (startsSubstitution()) {
        readSubstitution();
        word ??= '';
      } else if (character === '#' && word === null) {
        const end = shellText.indexOf('\n', position);
        position = end === -1 ? shellText.length : end;
      } else if (character === '<' || character === '>') {
        if (word !== null && /^\d+$/.test(word)) word = null;
        endWord();
        const [operator = ''] = /^(<<<|<<-?|[<>]+[&|]?)/.exec(shellText.slice(position)) ?? [];
        position += operator.length;
        if (operator === '<<' || operator === '<<-') heredocs.push(readDelimiter(words));
        else isRedirectTarget = true;
      } else if (character === '\n') {
        position += 1;
        endCommand();
        for (const heredoc of heredocs) readHeredoc(heredoc);
        heredocs = [];
      } else if (/[;|&()]/.test(character)) {
        position += 1;
        endCommand();
      } else if (/\s/.test(character)) {
        position += 1;
        endWord();
      } else {
        word = (word ?? '') + character;
        position += 1;
      }
    }
    endWord();
  }

  function startsSubstitution(): boolean {
    return shellText[position] === '`' || /^[$<>]\(/.test(shellText.slice(position, position + 2));
  }

  function readSubstitution(): void {
    const isBacktick = shellText[position] === '`';
    position += isBacktick ? 1 : 2;
    readCommands(isBacktick ? '`' : ')');
  }

  /** Reads text in which only substitutions run, such as a double-quoted string. */
  function readExpandedText(closing: string): string {
    let text = '';
    while (position < shellText.length && shellText[position] !== closing) {
      const character = shellText[position] ?? '';
      if (character === '\\') {
        text += shellText[position + 1] ?? '';
        position += 2;
      } else if (/[$`]/.test(character) && startsSubstitution()) {
        readSubstitution();
      } else {
        text += character;
        position += 1;
      }
    }
    position += 1;
    return text;
  }

  function readDelimiter(receiver: string[]): Heredoc {
    const [whole = '', written = ''] =
      /^[ \t]*((?:'[^']*'|"[^"]*"|\\.|[\w.-])+)/.exec(shellText.slice(position)) ?? [];
    position += whole.length;
    return {
      delimiter: written.replace(/['"\\]/g, ''),
      quoted: /['"\\]/.test(written),
      receiver,
    };
  }

  function readHeredoc({ delimiter, quoted, receiver }: Heredoc): void {
    const lines = shellText.slice(position).split('\n');
    const end = lines.findIndex((line) => line.trim() === delimiter);
    const bodyLines = end === -1 ? lines : lines.slice(0, end);
    position += lines.slice(0, bodyLines.length + 1).join('\n').length;

    const body = bodyLines.join('\n');
    const [program = ''] = programsIn(receiver)[0] ?? [];
    if (shells.has(program)) commands.push(...commandsIn(body));
    // Only the substitutions in an unquoted here-document run. The rest is data.
    else if (!quoted) commands.push(...commandsIn(`"${body.replaceAll('"', '\\"')}"`));
  }

  readCommands(null);
  return commands.flatMap(programsIn);
}

function programsIn(words: string[]): string[][] {
  const start = words.findIndex((word) => !/^\w+=/.test(word));
  if (start === -1) return [];
  const [first = '', ...rest] = words.slice(start);
  const program = nameOf(first);

  if (wrappers.has(program)) {
    const wrapped = rest.findIndex((word, index) => {
      const isStartedHere = () => isStarted(program, rest.slice(0, index));
      if (startsCfWithBun(rest.slice(index))) return isStartedHere();
      const name = nameOf(word);
      return watched.test(name) && (!isAlsoAWord.test(name) || isStartedHere());
    });
    return wrapped === -1 ? [[program, ...rest]] : programsIn(rest.slice(wrapped));
  }
  if (shells.has(program)) {
    return [[program, ...rest], ...rest.flatMap((argument) => commandsIn(argument))];
  }
  return [[program, ...rest]];
}
