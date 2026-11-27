import { createUser, hashPassword } from './auth.mjs';
import { openDatabase } from './db.mjs';

const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD;
if (
  !email ||
  email.length > 254 ||
  !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
  !password
) {
  throw new Error(
    'Cần cấu hình ADMIN_EMAIL và ADMIN_PASSWORD hợp lệ trong .env.',
  );
}

const passwordHash = await hashPassword(password);
const db = openDatabase(process.env.DB_PATH || 'data/store.sqlite');
try {
  if (db.prepare("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").get()) {
    throw new Error(
      'Đã có tài khoản quản trị. Không tự tạo tài khoản thứ hai.',
    );
  }
  createUser(db, email, passwordHash, 'admin');
  console.log('Đã tạo tài khoản quản trị đầu tiên.');
} finally {
  db.close();
}
