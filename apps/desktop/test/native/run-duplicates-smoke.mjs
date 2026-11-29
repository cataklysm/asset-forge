import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const desktop = fileURLToPath(new URL('../../', import.meta.url));
const server = await createServer({
  configFile: false,
  root: desktop,
  plugins: [react(), tailwindcss()],
  server: { host: '127.0.0.1', port: 0 },
});
try {
  await server.listen();
  const address = server.httpServer.address();
  process.exitCode = await new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        path.join(desktop, 'test/native/run-site-discovery-smoke.mjs'),
        '--copy-runtime',
        '--entry=' + path.join(desktop, 'test/native/duplicates-ui-smoke.mjs'),
      ],
      {
        cwd: desktop,
        windowsHide: true,
        stdio: 'inherit',
        env: {
          ...process.env,
          ASSETFORGE_IMPORT_SMOKE_URL: `http://127.0.0.1:${address.port}/test/native/duplicates-fixture.html`,
        },
      },
    );
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? 1));
  });
} finally {
  await server.close();
}
