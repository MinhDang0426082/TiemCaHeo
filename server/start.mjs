import { createApp } from './app.mjs';
import { openDatabase } from './db.mjs';

const origin = process.env.APP_ORIGIN;
let url;
try {
  url = new URL(origin);
  if (
    url.origin !== origin ||
    (url.protocol !== 'https:' &&
      !(
        url.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      ))
  ) {
    throw new Error('APP_ORIGIN phải dùng HTTPS, trừ môi trường localhost.');
  }
} catch (error) {
  console.error(error.message || 'Cần cấu hình APP_ORIGIN trong .env.');
  process.exitCode = 1;
}

if (url && !process.exitCode) {
  const port = Number(process.env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('PORT phải là số nguyên từ 1 đến 65535.');
  const db = openDatabase(process.env.DB_PATH || 'data/store.sqlite');
  const app = createApp({
    db,
    mediaDir: process.env.MEDIA_DIR || 'data/media',
    origin,
    secureCookies: url.protocol === 'https:',
  });
  const server = app.listen(port, process.env.HOST || '127.0.0.1', () => {
    console.log(`Tiệm Cá Heo đang nghe ở ${origin}`);
  });
  server.on('error', (error) => {
    db.close();
    console.error(error);
    process.exitCode = 1;
  });
  process.on('SIGTERM', () => server.close(() => db.close()));
  process.on('SIGINT', () => server.close(() => db.close()));
}
