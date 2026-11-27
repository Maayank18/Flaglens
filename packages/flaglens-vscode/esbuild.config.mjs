import esbuild from 'esbuild';

const watch = process.argv.includes('--watch');

const common = {
  bundle: true,
  platform: 'node',
  target: 'node18',
  format: 'cjs',
  minify: !watch,
  logLevel: 'info',
};

const extensionOptions = {
  ...common,
  entryPoints: ['src/extension.ts'],
  outfile: 'dist/extension.js',
  external: ['vscode'],
  sourcemap: true,
};

const unwrapCliOptions = {
  ...common,
  entryPoints: ['src/ast/unwrapFlag.ts'],
  outfile: 'dist/unwrap.cjs',
  sourcemap: false,
};

if (watch) {
  const ctx = await esbuild.context(extensionOptions);
  await ctx.watch();
  console.log('[FlagLens] Watching extension bundle...');
} else {
  await Promise.all([esbuild.build(extensionOptions), esbuild.build(unwrapCliOptions)]);
}
