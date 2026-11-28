import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, type ViteDevServer } from 'vite';
import { apiApp } from './server/api.ts';
import { validateCloudBuildConfig } from './server/runtimeConfig.ts';

function keepPrivateAssetsServerOnly() {
  let outputDirectory = '';
  const privateAssetPaths = [
    'assets/aistudio/luna_sample_voice__3599a547.mpeg',
    'assets/aistudio/Screenshot_2026-11-03_133102_069f5a86.png',
  ];
  return {
    name: 'keep-private-assets-server-only',
    apply: 'build' as const,
    configResolved(config: { root: string; build: { outDir: string } }) {
      outputDirectory = path.resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      if (!outputDirectory) return;
      for (const privateAssetPath of privateAssetPaths) {
        const assetPath = path.resolve(outputDirectory, privateAssetPath);
        const relativePath = path.relative(outputDirectory, assetPath);
        if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
          throw new Error('Refusing to remove a path outside Vite’s build output.');
        }
        // Keep the owner's source files intact while excluding private uploads
        // from the publicly served production bundle.
        fs.rmSync(assetPath, { force: true });
      }
    },
  };
}

function requireCloudBuildConfig() {
  return {
    name: 'require-luna-cloud-build-config',
    apply: 'build' as const,
    configResolved(config: { env: Record<string, string | undefined> }) {
      const required = process.env.LUNA_REQUIRE_CLOUD_AUTH === 'true';
      const problems = validateCloudBuildConfig(required, { ...config.env, ...process.env });
      if (problems.length) {
        throw new Error(`LUNA cloud build configuration is incomplete: ${problems.map((problem) => problem.code).join(', ')}`);
      }
    },
  };
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      requireCloudBuildConfig(),
      keepPrivateAssetsServerOnly(),
      {
        name: 'api-server',
        configureServer(server: ViteDevServer) {
          server.middlewares.use((req, res, next) => {
            if (req.url && (req.url.startsWith('/api/') || req.url === '/api')) {
              apiApp(req as any, res as any, next);
            } else {
              next();
            }
          });
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
