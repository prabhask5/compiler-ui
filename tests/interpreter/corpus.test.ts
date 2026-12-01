// The playground runs programs in its TypeScript interpreter, not as native code. This runs every
// program of the pa3 corpus through it, from the typed AST the compiler produces (the same JSON the
// WASM build's compile() returns), with the same inputs and expected outputs as the native test
// (tests/test_compiler_corpus.py). Needs the native compiler: CHOCOPY=path, or it is built.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { interpret } from '#lib/interpreter/interpreter.js';
import type { Program } from '#lib/compiler/types.js';

const root = fileURLToPath(new URL('../..', import.meta.url));
const pa3 = join(root, 'tests/compiler/pa3');
const known: Record<string, string> = (() => {
  const text = readFileSync(join(root, 'tests/interpreter/known-differences.txt'), 'utf8');
  return Object.fromEntries(
    text
      .split('\n')
      .filter((l) => l && !l.startsWith('#'))
      .map((l) => l.split(/\s+—\s+/) as [string, string])
  );
})();

function chocopy(): string {
  if (process.env.CHOCOPY) return process.env.CHOCOPY;
  const dir = join(root, 'typed-python-compiler');
  execFileSync('cargo', ['build', '--release', '--quiet', '-p', 'chocopy'], {
    cwd: dir,
    stdio: 'inherit'
  });
  return join(dir, 'target/release/chocopy');
}

/** (stdin lines, expected output) pairs, as in tests/test_compiler_corpus.py. */
function runs(file: string): Array<[string[], string]> | null {
  const text = readFileSync(file, 'utf8');
  const uncomment = (block: string) =>
    block
      .split('\n')
      .filter(Boolean)
      .map((l) => l.slice(1) + '\n')
      .join('');
  const cases = [...text.matchAll(/^#!\n([\s\S]*?)^#<->#\n([\s\S]*?)^#<->#/gm)];
  if (cases.length)
    return cases.map((m) => [uncomment(m[1]).split('\n').slice(0, -1), uncomment(m[2])]);
  const result = `${file}.ast.typed.s.result`;
  return existsSync(result) ? [[[], readFileSync(result, 'utf8')]] : null;
}

/**
 * Whether the interpreter's output is the native program's. A native runtime error prints its
 * message and `Exited with error code N`; the playground raises the error to the UI instead,
 * sometimes with more detail ("Index out of bounds: -1"). Same output before it, and a message
 * that starts with the native one, is the same behaviour.
 */
function same(got: string, want: string): boolean {
  const lines = want.split('\n');
  const exit = lines.length >= 3 && /^Exited with error code \d+$/.test(lines[lines.length - 2]);
  if (!exit) return got === want;
  const before = lines
    .slice(0, -3)
    .map((l) => l + '\n')
    .join('');
  const message = lines[lines.length - 3];
  const m = got.match(/^([\s\S]*?)<error: (.*)>\n$/);
  return !!m && m[1] === before && m[2].startsWith(message);
}

async function run(ast: Program, stdin: string[]): Promise<string> {
  let out = '';
  const lines = [...stdin];
  await interpret(ast, {
    onOutput: (text) => (out += text + '\n'),
    onInput: async () => lines.shift() ?? '',
    onError: (message) => (out += `<error: ${message}>\n`)
  });
  return out;
}

const bin = chocopy();
const programs = readdirSync(pa3)
  .filter((f) => f.endsWith('.py'))
  .sort();

describe('the interpreter runs the pa3 corpus', () => {
  for (const name of programs) {
    const cases = runs(join(pa3, name));
    if (!cases) continue;
    it(name, async () => {
      const ast = JSON.parse(
        execFileSync(bin, [join(pa3, name), '--typed'], { encoding: 'utf8' })
      ) as Program;
      const got: string[] = [];
      for (const [stdin] of cases) got.push(await run(ast, stdin));
      const want = cases.map(([, out]) => out);
      const ok = got.every((g, i) => same(g, want[i]));
      if (name in known)
        expect(ok, `${name} matches now: remove it from known-differences.txt`).toBe(false);
      else if (!ok) expect(got).toEqual(want); // shows the difference
    });
  }
});
