import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { createApiServer } from './src/server/app.ts';

async function main() {
  const { app, config } = await createApiServer();
  const isProduction = process.env.NODE_ENV === 'production';

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.use((req, res, next) => {
        if (
          req.method !== 'GET' ||
          req.path.startsWith('/api/') ||
          req.path.startsWith('/assets/') ||
          /\.[a-z0-9]+$/i.test(req.path) ||
          !req.accepts('html')
        ) {
          next();
          return;
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(config.port, '0.0.0.0', () => {
    console.log(
      `[Z Auto] Server listening on http://0.0.0.0:${config.port} (DATA_DIR=${config.dataDir}, mode=${isProduction ? 'production' : 'development'})`,
    );
  });
}

main().catch((err) => {
  console.error('[Z Auto] Fatal startup error:', err);
  process.exit(1);
});
