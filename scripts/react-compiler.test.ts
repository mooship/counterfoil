import { transformAsync } from '@babel/core';
import { expect, test } from 'vitest';
import { reactCompilerOptions } from './react-compiler.ts';

async function compile(code: string): Promise<string | null | undefined> {
  const result = await transformAsync(code, {
    babelrc: false,
    configFile: false,
    filename: 'component.js',
    parserOpts: { plugins: ['jsx'] },
    plugins: [['babel-plugin-react-compiler', reactCompilerOptions]],
  });
  return result?.code;
}

test('compiles a component that follows the rules of React', async () => {
  const code = await compile('export function Name(props) { return <p>{props.name}</p>; }');

  expect(code).toContain('react/compiler-runtime');
});

test('stops the build when a component cannot be compiled', async () => {
  const mutatesProps =
    'export function Name(props) { props.name = "changed"; return <p>{props.name}</p>; }';

  await expect(compile(mutatesProps)).rejects.toThrow('cannot be modified');
});
