import { cp, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import type { PlaywrightEngine } from './playwright.js';
import type { Processor } from './handler.js';

/**
 * Bundle only the deployed processor and its static imports. A path is resolved
 * relative to the worker's cwd. An inline function must be self-contained:
 * closure state, environment variables and host globals are never copied.
 */
export async function pack(
  queue: string, handler: URL | string | Processor<any, unknown, any>, outDir: string, engine?: PlaywrightEngine, live = false,
): Promise<string> {
  const inline = typeof handler === 'function';
  const entry = inline ? 'bp:inline' : handler instanceof URL ? fileURLToPath(handler) : resolve(handler);
  const runtime = fileURLToPath(new URL('./handler.js', import.meta.url));
  const output = resolve(outDir, 'processor.mjs');
  const result = await build({
    stdin: {
      resolveDir: process.cwd(),
      sourcefile: 'bp-entry.mjs',
      contents: `
        import { runHandler } from ${JSON.stringify(runtime)};
        try {
          await runHandler(${JSON.stringify(queue)}, async () => (await import(${JSON.stringify(entry)})).default, ${JSON.stringify(engine)}, ${live});
        } catch (error) {
          if (${inline} && error instanceof ReferenceError) {
            console.error('Inline processors cannot use captured variables. Pass a module URL for imports.');
          }
          console.error(error);
          process.exitCode = 1;
        }
      `,
    },
    // Resolve the function as a separate module so free names cannot refer
    // to variables from the generated entry point.
    plugins: inline ? [{
      name: 'inline-processor',
      setup(builder) {
        builder.onResolve({ filter: /^bp:inline$/ }, () => ({ path: entry, namespace: 'inline' }));
        builder.onLoad({ filter: /.*/, namespace: 'inline' }, () => ({
          contents: 'export default (' + Function.prototype.toString.call(handler) + ');',
          resolveDir: process.cwd(),
        }));
      },
    }] : [],
    // Playwright loads assets relative to its package. Keep it external and
    // stage the matching installed client only for explicitly enabled workers.
    external: ['playwright-core'],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    // Bundled CommonJS libraries can still require built-in Node modules.
    banner: { js: "import { createRequire as __bpRequire } from 'node:module'; const require = __bpRequire(import.meta.url);" },
    logLevel: 'silent',
    write: false,
    outfile: output,
  });
  if (result.outputFiles.length !== 1) throw new Error('The processor must bundle into a single JS file');
  await writeFile(output, result.outputFiles[0]!.contents, { flag: 'wx', mode: 0o600 });
  if (engine) {
    const client = dirname(createRequire(import.meta.url).resolve('playwright-core/package.json'));
    await cp(client, join(outDir, 'node_modules', 'playwright-core'), { recursive: true });
  }
  return output;
}
