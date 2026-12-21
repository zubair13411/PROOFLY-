import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';

const localEnvPath = path.resolve(process.cwd(), '.env.local');
if (fs.existsSync(localEnvPath)) {
  dotenv.config({ path: localEnvPath, quiet: true });
}
dotenv.config({ quiet: true });

function parsePort(isProdRuntime: boolean): number {
  const portArgIndex = process.argv.indexOf('--port');
  if (portArgIndex !== -1 && process.argv[portArgIndex + 1]) {
    const parsed = Number(process.argv[portArgIndex + 1]);
    if (!isNaN(parsed) && parsed > 0) return parsed;
  }
  const envPort = Number(process.env.PORT);
  if (!isNaN(envPort) && envPort > 0) {
    if (isProdRuntime || envPort !== 8080) {
      return envPort;
    }
  }
  return isProdRuntime && process.env.K_SERVICE ? 8080 : 3000;
}

async function startServer() {
  const runningUnderTsx = process.execArgv.some((arg) => arg.includes('tsx'));
  const distDir = path.resolve(process.cwd(), 'dist');
  const serverApiPath = path.resolve(process.cwd(), 'server-dist', 'api.mjs');
  const hasProdBundle =
    fs.existsSync(serverApiPath) && fs.existsSync(path.join(distDir, 'index.html'));
  const isProdRuntime =
    process.env.NODE_ENV === 'production' ||
    process.env.npm_lifecycle_event === 'start' ||
    Boolean(process.env.K_SERVICE || process.env.CLOUD_RUN_JOB) ||
    (!runningUnderTsx && process.env.NODE_ENV !== 'development');
  const isProd = hasProdBundle && isProdRuntime;

  const prodApiEntry = './server-dist/api.mjs';
  const devApiEntry = './src/server/expressApp.ts';
  const devConfigEntry = './src/server/envConfig.ts';

  const apiModule = isProd
    ? await import(/* @vite-ignore */ prodApiEntry)
    : await import(/* @vite-ignore */ devApiEntry);
  const configModule = isProd
    ? apiModule
    : await import(/* @vite-ignore */ devConfigEntry);

  const configReport = configModule.validateServerConfiguration();
  for (const line of configModule.formatSanitizedConfigSummaryLines(configReport)) {
    if (line.includes('[ERROR]')) {
      console.error(line);
    } else if (line.includes('[WARN]')) {
      console.warn(line);
    } else {
      console.log(line);
    }
  }

  const port = parsePort(isProdRuntime);
  const app = apiModule.createApiApp() as express.Express;

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(
      express.static(distDir, {
        etag: true,
        lastModified: true,
        setHeaders(res, filePath) {
          const normalized = filePath.replace(/\\/g, '/');
          if (normalized.endsWith('/index.html') || normalized.endsWith('/sw.js')) {
            res.setHeader('Cache-Control', 'no-cache');
          } else if (normalized.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=3600');
          }
        },
      })
    );
    const staticAssetExtPattern = /\.(?:png|jpe?g|webp|gif|svg|ico|pdf|csv|txt|js|mjs|cjs|css|json|wasm|woff2?|ttf|map)$/i;
    app.get('*', (req, res) => {
      const reqPath = (req.path || '').split('?')[0];
      const isAssetPrefix =
        reqPath.startsWith('/demo-assets/') ||
        reqPath.startsWith('/assets/') ||
        reqPath.startsWith('/src/assets/');
      if (isAssetPrefix || staticAssetExtPattern.test(reqPath)) {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'no-store');
        res.status(404).send('Asset not found');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`PROOFLY server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
