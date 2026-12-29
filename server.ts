import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { resolveServerRuntime } from './src/server/runtimeMode.ts';

const localEnvPath = path.resolve(process.cwd(), '.env.local');
if (fs.existsSync(localEnvPath)) {
  dotenv.config({ path: localEnvPath, quiet: true });
}
dotenv.config({ quiet: true });

async function startServer() {
  const distDir = path.resolve(process.cwd(), 'dist');
  const indexHtmlPath = path.join(distDir, 'index.html');
  const serverApiPath = path.resolve(process.cwd(), 'server-dist', 'api.mjs');
  const hasProdBundle =
    fs.existsSync(serverApiPath) && fs.existsSync(indexHtmlPath);
  const { isProd, port } = resolveServerRuntime({
    env: process.env,
    execArgv: process.execArgv,
    argv: process.argv,
    hasProdBundle,
  });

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
      if (!fs.existsSync(indexHtmlPath)) {
        res
          .status(503)
          .setHeader('Cache-Control', 'no-store')
          .send('Application bundle is temporarily unavailable.');
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtmlPath, (err) => {
        if (err && !res.headersSent) {
          res
            .status(503)
            .setHeader('Cache-Control', 'no-store')
            .send('Application bundle is temporarily unavailable.');
        }
      });
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`PROOFLY server listening on http://0.0.0.0:${port}`);
  });
}

void startServer();
