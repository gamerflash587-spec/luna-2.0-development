import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const viteCli = path.join(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js');

function runVite(args, extraEnvironment = {}) {
  const result = spawnSync(process.execPath, [viteCli, ...args], {
    cwd: projectRoot,
    stdio: 'inherit',
    env: { ...process.env, ...extraEnvironment },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}

// Build the existing React app with PWA service-worker registration disabled
// for desktop, then bundle the existing Express entry for Electron's main process.
runVite(['build', '--outDir', 'desktop-build/frontend'], { VITE_LUNA_DESKTOP: 'true' });
runVite(['build', '--ssr', 'server.ts', '--outDir', 'desktop-build/backend']);
