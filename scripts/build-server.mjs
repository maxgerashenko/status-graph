import { cp } from 'node:fs/promises';
import { build } from 'esbuild';

await build({
  entryPoints: ['server/main.ts', 'server/setup.ts'],
  outdir: 'dist/server',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
});

// The hook runs as it is; setup points Claude Code at this copy.
await cp('hooks/status-graph-hook.mjs', 'dist/hooks/status-graph-hook.mjs');
