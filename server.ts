import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { apiApp } from './server/api.ts';
import { securityHeaders } from './server/securityHeaders.ts';
import { validateRuntimeConfig } from './server/runtimeConfig.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function loadEnvironmentFiles(): void {
  const configDirectory = process.env.LUNA_CONFIG_DIR || process.cwd();
  // Existing local development keeps its project-root files. Packaged desktop
  // builds point LUNA_CONFIG_DIR at the user's private app-data directory.
  dotenv.config({ path: path.join(configDirectory, '.env.local') });
  dotenv.config({ path: path.join(configDirectory, '.env') });
}

export interface LunaServerOptions {
  host?: string;
  port?: number;
  staticDirectory?: string;
}

export interface LunaServerHandle {
  server: ReturnType<express.Express['listen']>;
  host: string;
  port: number;
}

export async function startLunaServer(options: LunaServerOptions = {}): Promise<LunaServerHandle> {
  loadEnvironmentFiles();

  if (process.env.LUNA_DESKTOP_MODE !== 'true') {
    const startupProblems = validateRuntimeConfig(process.env.NODE_ENV || 'development', process.env);
    if (startupProblems.length) {
      throw new Error(`LUNA production configuration is incomplete: ${startupProblems.map((problem) => problem.code).join(', ')}`);
    }
  }

  const host = options.host || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1');
  const requestedPort = options.port ?? (Number(process.env.PORT) || 3000);
  const staticDirectory = path.resolve(options.staticDirectory || path.join(__dirname, 'dist'));

  const app = express();
  app.disable('x-powered-by');
  app.use(securityHeaders);
  app.use(apiApp);
  app.use(express.static(staticDirectory));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(staticDirectory, 'index.html'));
  });

  const server = app.listen(requestedPort, host);
  await new Promise<void>((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('LUNA could not determine its local server address.');
  }

  console.log(`[LUNA 2.0 System] Server listening on http://${host}:${address.port}`);
  return { server, host, port: address.port };
}

if (process.env.LUNA_SERVER_AUTOSTART !== 'false') {
  startLunaServer().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : 'Unknown startup error';
    console.error(`[LUNA 2.0 System] Server failed to start: ${message}`);
    process.exitCode = 1;
  });
}
