import Database from 'better-sqlite3';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { openDatabase } from './db.mjs';

let directory;
afterEach(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});

it('DB mới chỉ phân loại seed đã khai báo', () => {
  const db = openDatabase(':memory:');
  try {
    expect(db.pragma('trusted_schema', { simple: true })).toBe(0);
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
    expect(
      db.prepare("SELECT slug FROM products WHERE category = 'postcard'").all(),
    ).toEqual([
      { slug: 'thiep-cap-doi-noel' },
      { slug: 'thiep-cun-xmas' },
      { slug: 'thiep-anh-em-cot-cheo' },
    ]);
    expect(
      db
        .prepare("SELECT COUNT(*) AS count FROM products WHERE category = ''")
        .get().count,
    ).toBe(6);
  } finally {
    db.close();
  }
});

it('migration v3 giữ đơn cũ và mọi tham chiếu', async () => {
  directory = await mkdtemp(join(tmpdir(), 'tch-migration-'));
  const path = join(directory, 'legacy.sqlite');
  const legacy = new Database(path);
  legacy.pragma('foreign_keys = ON');
  legacy.exec(`
    CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY);
    INSERT INTO schema_migrations VALUES (2);
    CREATE TABLE users (id TEXT PRIMARY KEY);
    INSERT INTO users VALUES ('user-1');
    CREATE TABLE products (id INTEGER PRIMARY KEY, slug TEXT, created_at INTEGER);
    INSERT INTO products VALUES (1, 'old-product', 1);
    CREATE TABLE orders (
      id TEXT PRIMARY KEY, order_code TEXT NOT NULL UNIQUE,
      access_token_hash TEXT NOT NULL UNIQUE,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      status TEXT NOT NULL, buyer_name TEXT NOT NULL, buyer_phone TEXT NOT NULL,
      buyer_email TEXT, delivery_address TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
      subtotal_vnd INTEGER NOT NULL, shipping_vnd INTEGER NOT NULL,
      total_vnd INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      paid_at INTEGER, created_at INTEGER NOT NULL
    );
    INSERT INTO orders VALUES (
      'order-1', 'CODE-1', 'hash-1', 'user-1', 'PAID', 'Tên cũ',
      '0900000000', NULL, 'Địa chỉ cũ', '', 35000, 5000, 40000, 100, 50, 1
    );
    CREATE TABLE order_items (
      id INTEGER PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
      product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
      product_name TEXT NOT NULL, unit_price_vnd INTEGER NOT NULL,
      shipping_vnd INTEGER NOT NULL, quantity INTEGER NOT NULL
    );
    INSERT INTO order_items VALUES (1, 'order-1', 1, 'Thiệp cũ', 35000, 5000, 1);
    CREATE TABLE payments (id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id));
    INSERT INTO payments VALUES ('payment-1', 'order-1');
    CREATE TABLE notification_logs (id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id));
    INSERT INTO notification_logs VALUES ('notification-1', 'order-1');
    CREATE TABLE outbox (id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id));
    INSERT INTO outbox VALUES ('outbox-1', 'order-1');
    CREATE TABLE idempotency_keys (
      key TEXT PRIMARY KEY, request_hash TEXT NOT NULL,
      order_id TEXT NOT NULL REFERENCES orders(id), created_at INTEGER NOT NULL
    );
    INSERT INTO idempotency_keys VALUES ('key-1', 'request-1', 'order-1', 1);
  `);
  legacy.close();

  const upgraded = openDatabase(path);
  try {
    expect(upgraded.pragma('foreign_key_check')).toEqual([]);
    expect(
      upgraded
        .prepare('SELECT MAX(version) AS version FROM schema_migrations')
        .get().version,
    ).toBe(6);
    expect(
      upgraded
        .prepare(
          'SELECT id, status, shipping_vnd, total_vnd, expires_at FROM orders',
        )
        .get(),
    ).toEqual({
      id: 'order-1',
      status: 'PAID',
      shipping_vnd: 5000,
      total_vnd: 40000,
      expires_at: 100,
    });
    expect(
      upgraded
        .prepare('SELECT order_id, product_name, shipping_vnd FROM order_items')
        .get(),
    ).toEqual({
      order_id: 'order-1',
      product_name: 'Thiệp cũ',
      shipping_vnd: 5000,
    });
    for (const table of [
      'payments',
      'notification_logs',
      'outbox',
      'idempotency_keys',
    ]) {
      expect(
        upgraded.prepare(`SELECT order_id FROM ${table}`).get().order_id,
      ).toBe('order-1');
    }
    expect(
      upgraded.prepare('SELECT category FROM products').get().category,
    ).toBe('');
    expect(
      upgraded.prepare('SELECT COUNT(*) AS count FROM categories').get().count,
    ).toBe(4);
    expect(
      upgraded.prepare('SELECT COUNT(*) AS count FROM hero_banners').get()
        .count,
    ).toBe(3);
    expect(() =>
      upgraded.prepare("DELETE FROM orders WHERE id = 'order-1'").run(),
    ).toThrow();
  } finally {
    upgraded.close();
  }
  const reopened = openDatabase(path);
  try {
    expect(reopened.pragma('foreign_key_check')).toEqual([]);
    expect(
      reopened.prepare('SELECT COUNT(*) AS count FROM orders').get().count,
    ).toBe(1);
  } finally {
    reopened.close();
  }
});
