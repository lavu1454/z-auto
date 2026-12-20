import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createApiServer } from './src/server/app.ts';

async function main() {
  const { app, config } = await createApiServer();
  const isProduction = process.env.NODE_ENV === 'production';

  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('{*path}', (_req, res) => {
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
