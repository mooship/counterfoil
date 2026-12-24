const wrappers = new Set(
  '! { builtin command do elif else env exec if nice nohup sudo then time timeout until while xargs'.split(
    ' ',
  ),
);
const shells = new Set(['bash', 'dash', 'eval', 'sh', 'zsh']);

const token =
  /"((?:[^"\\]|\\[\s\S])*)"|'([^']*)'|(#[^\n]*)|([;|&\n()`])|((?:[^\s;|&\n()`"'\\]|\\[\s\S])+)|\s/g;

/** Quoted here-document text is data. In an unquoted one the shell still runs substitutions. */
function withoutHeredocs(shellText: string): string {
  return shellText.replace(
    /<<-?[ \t]*(\\|'|")?(\w+)['"]?([^\n]*)\n([\s\S]*?)\n[ \t]*\2(?=\s|\)|$)/g,
    (_, quoted: string | undefined, _name: string, restOfLine: string, body: string) =>
      quoted ? `${restOfLine}\n` : `${restOfLine}\n"${body.replaceAll('"', '\\"')}"\n`,
  );
}

/** Returns the programs that shell text would run, each as its name followed by its arguments. */
export function commandsIn(shellText: string): string[][] {
  const commands: string[][] = [];
  let words: string[] = [];
  let word: string | null = null;

  const endWord = () => {
    if (word !== null) words.push(word);
    word = null;
  };
  const endCommand = () => {
    endWord();
    commands.push(words);
    words = [];
  };

  const text = withoutHeredocs(shellText.replaceAll('\\\n', ' '));
  for (const [whole, double, single, comment, separator, bare] of text.matchAll(token)) {
    if (double !== undefined) {
      word = (word ?? '') + double;
      if (/\$\(|`/.test(double)) {
        commands.push(...commandsIn(double.replace(/^[^$`]*/, '').replaceAll('\\"', '"')));
      }
    } else if (single !== undefined) {
      word = (word ?? '') + single;
    } else if (comment !== undefined && word === null) {
      // A comment runs nothing.
    } else if (separator !== undefined) {
      endCommand();
    } else if (bare !== undefined || comment !== undefined) {
      word = (word ?? '') + whole.replaceAll('\\', '');
    } else {
      endWord();
    }
  }
  endCommand();
  return commands.flatMap(programsIn);
}

function programsIn(words: string[]): string[][] {
  const start = words.findIndex((word) => !/^\w+=/.test(word) && word !== '$');
  if (start === -1) return [];
  const [first = '', ...rest] = words.slice(start);
  const program = first.split('/').at(-1) ?? '';

  if (wrappers.has(program)) {
    // Options of the wrapper, such as "timeout 5", are skipped by trying every later word.
    return rest.flatMap((_, index) => programsIn(rest.slice(index)).slice(0, 1));
  }
  if (shells.has(program)) {
    return [[program, ...rest], ...rest.flatMap((argument) => commandsIn(argument))];
  }
  return [[program, ...rest]];
}
