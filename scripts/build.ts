import { cp, rm } from 'node:fs/promises';

await rm('dist', { recursive: true, force: true });
await cp('public', 'dist', { recursive: true });
// Not minified: the capture code sends functions to the page as source text,
// and readable output makes extension errors traceable.
const result = await Bun.build({
  entrypoints: ['src/background.ts', 'src/editor.ts'],
  outdir: 'dist',
  target: 'browser',
});
if (!result.success) {
  console.error(...result.logs);
  process.exit(1);
}
console.log('Built dist/');
