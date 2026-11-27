import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import * as auth from './auth.mjs';
import sharp from 'sharp';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './app.mjs';
import { createUser, hashPassword } from './auth.mjs';
import { openDatabase } from './db.mjs';

vi.mock('./auth.mjs', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, verifyPassword: vi.fn(actual.verifyPassword) };
});

const origin = 'http://localhost:3000';
let directory;
let db;
let app;
let password;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'tch-test-'));
  db = openDatabase(join(directory, 'test.sqlite'));
  app = createApp({ db, mediaDir: join(directory, 'media'), origin });
  password = 'valid-password-12345';
  createUser(db, 'admin@example.test', await hashPassword(password), 'admin');
});

afterEach(async () => {
  db.close();
  await rm(directory, { recursive: true, force: true });
});

async function login(email = 'admin@example.test') {
  const response = await request(app)
    .post('/api/auth/login')
    .set('Origin', origin)
    .send({ email, password });
  expect(response.status).toBe(200);
  return response.headers['set-cookie'][0].split(';')[0];
}

describe('migration và phân quyền', () => {
  it('rotates all admin sessions on password change', async () => {
    const current = await login();
    const other = await login();
    const changed = await request(app)
      .post('/api/admin/password')
      .set('Origin', origin)
      .set('Cookie', current)
      .send({
        currentPassword: password,
        newPassword: 'replacement-password-123',
      })
      .expect(200);
    for (const cookie of [current, other])
      await request(app).get('/api/admin/me').set('Cookie', cookie).expect(401);
    await request(app)
      .get('/api/admin/me')
      .set('Cookie', changed.headers['set-cookie'][0].split(';')[0])
      .expect(200);
  });

  it('tạo schema và không chạy migration lặp lại', () => {
    expect(
      db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get()
        .version,
    ).toBe(6);
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM products').get().count,
    ).toBe(9);
    const again = openDatabase(join(directory, 'test.sqlite'));
    expect(
      again.prepare('SELECT COUNT(*) AS count FROM users').get().count,
    ).toBe(1);
    again.close();
  });

  it('chặn guest, customer, sai mật khẩu; admin được vào và logout thu hồi phiên', async () => {
    expect((await request(app).get('/api/admin/me')).status).toBe(401);
    expect((await request(app).get('/admin/')).status).toBe(302);
    expect(
      (
        await request(app)
          .post('/api/auth/login')
          .set('Origin', origin)
          .send({ email: 'admin@example.test', password: 'wrong' })
      ).status,
    ).toBe(401);
    const registration = await request(app)
      .post('/api/auth/register')
      .set('Origin', origin)
      .send({ email: 'buyer@example.test', password });
    expect(registration.status).toBe(201);
    const customer = registration.headers['set-cookie'][0].split(';')[0];
    expect(
      (await request(app).get('/api/admin/me').set('Cookie', customer)).status,
    ).toBe(403);
    expect(
      (await request(app).get('/admin/').set('Cookie', customer)).status,
    ).toBe(403);
    const admin = await login();
    const page = await request(app).get('/admin/').set('Cookie', admin);
    expect(page.status).toBe(200);
    expect(page.text).toContain('Quản lí shop</h1>');
    expect(
      (await request(app).get('/api/admin/me').set('Cookie', admin)).body.role,
    ).toBe('admin');
    expect(
      (
        await request(app)
          .post('/api/auth/logout')
          .set('Origin', origin)
          .set('Cookie', admin)
      ).status,
    ).toBe(204);
    expect(
      (await request(app).get('/api/admin/me').set('Cookie', admin)).status,
    ).toBe(401);
  });

  it('chặn request thay đổi không đúng origin và không cho tự đăng ký admin', async () => {
    const response = await request(app)
      .post('/api/auth/register')
      .set('Origin', 'https://evil.example')
      .send({ email: 'evil@example.test', password, role: 'admin' });
    expect(response.status).toBe(403);
    const created = await request(app)
      .post('/api/auth/register')
      .set('Origin', origin)
      .send({ email: 'customer@example.test', password, role: 'admin' });
    expect(created.status).toBe(201);
    expect(created.body.role).toBe('customer');
  });

  it('đăng nhập email không phân biệt chữ hoa chữ thường', async () => {
    const response = await request(app)
      .post('/api/auth/login')
      .set('Origin', origin)
      .send({ email: 'ADMIN@EXAMPLE.TEST', password });
    expect(response.status).toBe(200);
    expect(response.body.role).toBe('admin');
  });

  it('kiểm tra mật khẩu ngay cả khi email chưa tồn tại', async () => {
    auth.verifyPassword.mockClear();
    const response = await request(app)
      .post('/api/auth/login')
      .set('Origin', origin)
      .send({ email: 'missing@example.test', password });
    expect(response.status).toBe(401);
    expect(auth.verifyPassword).toHaveBeenCalledOnce();
  });

  it('ghi nhận đăng nhập, đăng xuất và đăng nhập thất bại trong audit log', async () => {
    const failed = await request(app)
      .post('/api/auth/login')
      .set('Origin', origin)
      .send({ email: 'admin@example.test', password: 'wrong' });
    expect(failed.status).toBe(401);
    const cookie = await login();
    const loggedOut = await request(app)
      .post('/api/auth/logout')
      .set('Origin', origin)
      .set('Cookie', cookie);
    expect(loggedOut.status).toBe(204);
    expect(
      db
        .prepare('SELECT action FROM audit_log ORDER BY id')
        .all()
        .map((row) => row.action),
    ).toEqual(['auth.login.failed', 'auth.login', 'auth.logout']);
  });

  it('giới hạn riêng đăng ký và đăng nhập theo IP dù email thay đổi', async () => {
    for (let attempt = 0; attempt < 11; attempt++) {
      const response = await request(app)
        .post('/api/auth/register')
        .set('Origin', origin)
        .send({ email: `buyer${attempt}@example.test`, password: 'short' });
      expect(response.status).toBe(attempt < 10 ? 400 : 429);
    }
    for (let attempt = 0; attempt < 11; attempt++) {
      const response = await request(app)
        .post('/api/auth/login')
        .set('Origin', origin)
        .send({ email: `missing${attempt}@example.test`, password: 'wrong' });
      expect(response.status).toBe(attempt < 10 ? 401 : 429);
    }
  });

  it('bật HSTS và cookie Secure khi chạy qua HTTPS', async () => {
    const secureApp = createApp({
      db,
      mediaDir: join(directory, 'media'),
      origin: 'https://shop.example.test',
      secureCookies: true,
    });
    const response = await request(secureApp)
      .post('/api/auth/login')
      .set('Origin', 'https://shop.example.test')
      .send({ email: 'admin@example.test', password });
    expect(response.status).toBe(200);
    expect(response.headers['strict-transport-security']).toBe(
      'max-age=31536000',
    );
    expect(response.headers['set-cookie'][0]).toContain('Secure');
  });

  it('không phục vụ mã nguồn, cấu hình hoặc tệp admin khi chưa đăng nhập', async () => {
    for (const path of [
      '/package.json',
      '/server/app.mjs',
      '/README.md',
      '/.env',
      '/data/store.sqlite',
      '/data/store.sqlite-wal',
      '/node_modules/express/package.json',
      '/js/app.test.js',
      '/admin/index.html',
      '/admin/logout.js',
      '/admin/products.js',
      '/js/products.js',
    ]) {
      const response = await request(app).get(path);
      expect(response.status, path).not.toBe(200);
    }
    for (const path of [
      '/',
      '/css/styles.css',
      '/js/app.js',
      '/img/logo-tiem-ca-heo.png',
      '/fonts/DFVN%20LazyFox.otf',
      '/admin/login',
      '/admin/login.js',
      '/admin/admin.css',
    ]) {
      expect((await request(app).get(path)).status, path).toBe(200);
    }
    const admin = await login();
    expect(
      (await request(app).get('/admin/index.html').set('Cookie', admin)).status,
    ).toBe(200);
    expect(
      (await request(app).get('/admin/logout.js').set('Cookie', admin)).status,
    ).toBe(200);
  });
});

describe('danh mục công khai', () => {
  it('seed chín bản một lần và chỉ trả published', async () => {
    const first = await request(app).get('/api/products');
    expect(first.status).toBe(200);
    expect(first.body).toHaveLength(9);
    expect(
      first.body.find((item) => item.id === 'thiep-cap-doi-noel'),
    ).toMatchObject({
      price: '35.000₫',
    });
    db.prepare("UPDATE products SET status = 'draft' WHERE slug = ?").run(
      'thiep-cap-doi-noel',
    );
    expect((await request(app).get('/api/products')).body).toHaveLength(8);
    db.prepare('DELETE FROM products').run();
    const reopened = openDatabase(join(directory, 'test.sqlite'));
    expect(
      reopened.prepare('SELECT COUNT(*) AS count FROM products').get().count,
    ).toBe(0);
    reopened.close();
    expect((await request(app).get('/api/products')).body).toEqual([]);
  });
});

describe('gửi đơn hàng', () => {
  const order = () => ({
    items: [
      {
        productId: db
          .prepare('SELECT id FROM products WHERE slug = ?')
          .get('thiep-cap-doi-noel').id,
        quantity: 2,
      },
    ],
    buyerName: 'Khách hàng',
    buyerPhone: '0901234567',
    deliveryAddress: 'Số 1, Hà Nội',
    idempotencyKey: '5ff0dbb8-335f-438b-90fb-a7be970e7e9d',
  });
  const submit = (cookie, body, source = origin) => {
    const call = request(app).post('/api/orders').set('Origin', source);
    return (cookie ? call.set('Cookie', cookie) : call).send(body);
  };

  it('closes a revoked order stream before sending another order', async () => {
    const cookie = await login();
    const server = app.listen(0, '127.0.0.1');
    try {
      await new Promise((resolve) => server.once('listening', resolve));
      const stream = await fetch(
        `http://127.0.0.1:${server.address().port}/api/admin/orders/stream`,
        {
          headers: { Cookie: cookie },
          signal: AbortSignal.timeout(3000),
        },
      );
      const reader = stream.body.getReader();
      expect(new TextDecoder().decode((await reader.read()).value)).toContain(
        'event: ready',
      );
      await request(app)
        .post('/api/auth/logout')
        .set('Origin', origin)
        .set('Cookie', cookie)
        .expect(204);
      await submit(null, order()).expect(201);
      expect((await reader.read()).done).toBe(true);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('cho phép cả khách vãng lai lẫn đã đăng nhập đặt hàng, kiểm tra origin và idempotency', async () => {
    const body = order();
    expect((await submit(null, body, 'https://evil.example')).status).toBe(403);
    const guestFirst = await submit(null, { ...body, subtotalVnd: 1 });
    expect(guestFirst.status).toBe(201);
    expect(guestFirst.body).toMatchObject({
      subtotalVnd: 70000,
      status: 'PENDING_CONFIRMATION',
    });
    const guestRetry = await submit(null, body);
    expect(guestRetry.status).toBe(200);
    expect(guestRetry.body.orderCode).toBe(guestFirst.body.orderCode);

    const registration = await request(app)
      .post('/api/auth/register')
      .set('Origin', origin)
      .send({ email: 'buyer@example.test', password });
    const cookie = registration.headers['set-cookie'][0].split(';')[0];
    expect((await submit(cookie, body, 'https://evil.example')).status).toBe(
      403,
    );
    const first = await submit(cookie, { ...body, subtotalVnd: 1 });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({
      subtotalVnd: 70000,
      status: 'PENDING_CONFIRMATION',
    });
    const retry = await submit(cookie, body);
    expect(retry.status).toBe(200);
    expect(retry.body.orderCode).toBe(first.body.orderCode);
    expect(retry.body.subtotalVnd).toBe(70000);
    expect(db.prepare('SELECT COUNT(*) AS count FROM orders').get().count).toBe(
      2,
    );
    expect(
      db
        .prepare(
          'SELECT shipping_vnd, total_vnd, expires_at FROM orders LIMIT 1',
        )
        .get(),
    ).toEqual({
      shipping_vnd: null,
      total_vnd: null,
      expires_at: null,
    });
    expect(
      db
        .prepare(
          'SELECT product_name, unit_price_vnd, shipping_vnd, quantity FROM order_items LIMIT 1',
        )
        .get(),
    ).toMatchObject({ unit_price_vnd: 35000, shipping_vnd: null, quantity: 2 });
    expect(
      (await submit(cookie, { ...body, buyerName: 'Tên khác' })).status,
    ).toBe(409);
    const simultaneous = await Promise.all([
      submit(cookie, {
        ...body,
        idempotencyKey: '8d03179b-96eb-4d3c-a364-788e455b9571',
      }),
      submit(cookie, {
        ...body,
        idempotencyKey: '8d03179b-96eb-4d3c-a364-788e455b9571',
      }),
    ]);
    expect(simultaneous.map((result) => result.status).sort()).toEqual([
      200, 201,
    ]);
    expect(simultaneous[0].body.orderCode).toBe(simultaneous[1].body.orderCode);
    expect(db.prepare('SELECT COUNT(*) AS count FROM orders').get().count).toBe(
      3,
    );
  });

  it('ràng buộc khóa theo tài khoản và rollback nếu lưu dòng hàng lỗi', async () => {
    const first = await request(app)
      .post('/api/auth/register')
      .set('Origin', origin)
      .send({ email: 'first@example.test', password });
    const second = await request(app)
      .post('/api/auth/register')
      .set('Origin', origin)
      .send({ email: 'second@example.test', password });
    const firstCookie = first.headers['set-cookie'][0].split(';')[0];
    const secondCookie = second.headers['set-cookie'][0].split(';')[0];
    const body = order();
    expect((await submit(firstCookie, body)).status).toBe(201);
    const another = await submit(secondCookie, body);
    expect(another.status).toBe(201);
    expect(another.body.orderCode).not.toBe(
      (await submit(firstCookie, body)).body.orderCode,
    );
    db.exec(`CREATE TRIGGER fail_order_item BEFORE INSERT ON order_items
      BEGIN SELECT RAISE(ABORT, 'test rollback'); END`);
    const failed = await submit(firstCookie, {
      ...body,
      idempotencyKey: 'f066f101-779c-4213-974c-e8740a3ec988',
    });
    expect(failed.status).toBe(500);
    expect(db.prepare('SELECT COUNT(*) AS count FROM orders').get().count).toBe(
      2,
    );
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM idempotency_keys').get().count,
    ).toBe(2);
  });

  it('chặn dữ liệu sai và sản phẩm không còn bán, không ghi đơn', async () => {
    const registration = await request(app)
      .post('/api/auth/register')
      .set('Origin', origin)
      .send({ email: 'buyer@example.test', password });
    const cookie = registration.headers['set-cookie'][0].split(';')[0];
    const body = order();
    expect(
      (
        await submit(cookie, {
          ...body,
          items: [{ ...body.items[0], quantity: 0 }],
        })
      ).status,
    ).toBe(400);
    expect(
      (await submit(cookie, { ...body, items: [body.items[0], body.items[0]] }))
        .status,
    ).toBe(400);
    db.prepare("UPDATE products SET status = 'draft' WHERE id = ?").run(
      body.items[0].productId,
    );
    expect((await submit(cookie, body)).status).toBe(409);
    expect(db.prepare('SELECT COUNT(*) AS count FROM orders').get().count).toBe(
      0,
    );
  });
});

describe('quản trị đơn hàng', () => {
  it('chỉ admin xem và chuyển trạng thái đúng, giữ audit không chứa thông tin nhận hàng', async () => {
    const registered = await request(app)
      .post('/api/auth/register')
      .set('Origin', origin)
      .send({ email: 'buyer@example.test', password });
    const customer = registered.headers['set-cookie'][0].split(';')[0];
    const productId = db.prepare('SELECT id FROM products LIMIT 1').get().id;
    const created = await request(app)
      .post('/api/orders')
      .set('Origin', origin)
      .set('Cookie', customer)
      .send({
        items: [{ productId, quantity: 2 }],
        buyerName: 'Người nhận',
        buyerPhone: '0901234567',
        deliveryAddress: 'Địa chỉ riêng',
        idempotencyKey: '5ff0dbb8-335f-438b-90fb-a7be970e7e9d',
      });
    expect(created.status).toBe(201);
    const id = db.prepare('SELECT id FROM orders').get().id;
    expect((await request(app).get('/api/admin/orders')).status).toBe(401);
    expect(
      (await request(app).get('/api/admin/orders').set('Cookie', customer))
        .status,
    ).toBe(403);
    const admin = await login();
    const list = await request(app)
      .get('/api/admin/orders?page=1')
      .set('Cookie', admin);
    expect(list.body).toMatchObject({ total: 1, page: 1 });
    expect(list.body.orders).toHaveLength(1);
    expect(
      (await request(app).get('/api/admin/orders?page=0').set('Cookie', admin))
        .status,
    ).toBe(400);
    const detail = await request(app)
      .get(`/api/admin/orders/${id}`)
      .set('Cookie', admin);
    expect(detail.body).toMatchObject({
      buyerPhone: '0901234567',
      deliveryAddress: 'Địa chỉ riêng',
    });
    expect(detail.body.items).toHaveLength(1);
    const patch = (status, cookie = admin, source = origin) =>
      request(app)
        .patch(`/api/admin/orders/${id}`)
        .set('Cookie', cookie)
        .set('Origin', source)
        .send({ status });
    expect((await patch('CONFIRMED', customer)).status).toBe(403);
    expect(
      (await patch('CONFIRMED', admin, 'https://evil.example')).status,
    ).toBe(403);
    expect((await patch('COMPLETED')).status).toBe(409);
    expect((await patch('CONFIRMED')).status).toBe(200);
    expect((await patch('SHIPPING')).status).toBe(200);
    expect((await patch('COMPLETED')).status).toBe(200);
    expect((await patch('CANCELLED')).status).toBe(409);
    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS count FROM audit_log WHERE action = 'order.status'",
        )
        .get().count,
    ).toBe(3);
    expect(
      db
        .prepare("SELECT detail FROM audit_log WHERE action = 'order.status'")
        .all()
        .every((row) => !row.detail.includes('0901234567')),
    ).toBe(true);
  });
});

describe('quản trị sản phẩm', () => {
  const product = {
    slug: 'thiep-moi',
    nameVi: 'Thiệp mới',
    nameEn: 'New card',
    descVi: 'Một tấm thiệp mới',
    descEn: 'A new card',
    priceVnd: 42000,
    taglineVi: '',
    specs: [],
    art: '',
    link: '',
    status: 'draft',
    mediaId: null,
  };
  it('tạo draft, sửa rồi xuất bản; từ chối guest, origin và slug trùng', async () => {
    expect(
      (
        await request(app)
          .post('/api/admin/products')
          .set('Origin', origin)
          .send(product)
      ).status,
    ).toBe(401);
    const cookie = await login();
    const post = (body, source = origin) =>
      request(app)
        .post('/api/admin/products')
        .set('Cookie', cookie)
        .set('Origin', source)
        .send(body);
    expect((await post(product, 'https://evil.example')).status).toBe(403);
    const created = await post(product);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      id: product.slug,
      slug: product.slug,
      status: 'draft',
      priceVnd: 42000,
    });
    expect((await request(app).get('/api/products')).body).toHaveLength(9);
    expect((await post(product)).status).toBe(409);
    expect(
      (await post({ ...product, slug: 'khac', priceVnd: -1 })).status,
    ).toBe(400);
    const updated = await request(app)
      .patch(`/api/admin/products/${created.body.dbId}`)
      .set('Cookie', cookie)
      .set('Origin', origin)
      .send({ ...product, nameVi: 'Thiệp đã sửa', status: 'published' });
    expect(updated.status).toBe(200);
    expect(updated.body.nameVi).toBe('Thiệp đã sửa');
    expect((await request(app).get('/api/products')).body).toHaveLength(10);
    expect(
      (
        await request(app)
          .get('/api/admin/products')
          .set('Cookie', cookie)
          .set('Origin', origin)
      ).body,
    ).toHaveLength(10);
    expect(
      (
        await request(app)
          .delete(`/api/admin/products/${created.body.dbId}`)
          .set('Cookie', cookie)
          .set('Origin', origin)
      ).status,
    ).toBe(204);
    expect((await request(app).get('/api/products')).body).toHaveLength(9);
  });

  it('từ chối customer, payload hỏng và không tồn tại; giữ catalog nguyên', async () => {
    const cookie = await login();
    const registration = await request(app)
      .post('/api/auth/register')
      .set('Origin', origin)
      .send({ email: 'customer@example.test', password });
    const customer = registration.headers['set-cookie'][0].split(';')[0];
    expect(
      (await request(app).get('/api/admin/products').set('Cookie', customer))
        .status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .post('/api/admin/products')
          .set('Cookie', customer)
          .set('Origin', origin)
          .send(product)
      ).status,
    ).toBe(403);
    const post = (body) =>
      request(app)
        .post('/api/admin/products')
        .set('Cookie', cookie)
        .set('Origin', origin)
        .send(body);
    for (const change of [
      { nameVi: '' },
      { nameVi: 'a'.repeat(121) },
      { descVi: '' },
      { priceVnd: 0 },
      { priceVnd: 1.5 },
      { link: 'javascript:alert(1)' },
      { specs: ['x'.repeat(301)] },
    ])
      expect((await post({ ...product, ...change })).status).toBe(400);
    expect(
      (
        await request(app)
          .patch('/api/admin/products/999999')
          .set('Cookie', cookie)
          .set('Origin', origin)
          .send(product)
      ).status,
    ).toBe(404);
    expect((await request(app).get('/api/products')).body).toHaveLength(9);
  });

  it('migration v2 giữ nguyên danh mục DB v1 đã có dữ liệu', () => {
    const path = join(directory, 'existing.sqlite');
    const first = openDatabase(path);
    const seed = first.prepare('SELECT * FROM products LIMIT 1').get();
    first.exec('DELETE FROM products');
    first
      .prepare(
        `INSERT INTO products (slug, name, description, price_vnd,
      ship_fee_vnd, status, created_at, updated_at) VALUES (?, ?, ?, ?, 0, 'draft', ?, ?)`,
      )
      .run(
        'custom',
        'Tùy chỉnh',
        'Không ghi đè',
        12345,
        seed.created_at,
        seed.updated_at,
      );
    first.prepare('DELETE FROM schema_migrations WHERE version = 2').run();
    first.exec('CREATE TABLE products_old AS SELECT * FROM products');
    first.exec('PRAGMA foreign_keys = OFF');
    first.exec('DROP TABLE products');
    first.exec(`CREATE TABLE products (
      id INTEGER PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      tagline TEXT NOT NULL DEFAULT '', description TEXT NOT NULL,
      price_vnd INTEGER NOT NULL, ship_fee_vnd INTEGER NOT NULL,
      stock_on_hand INTEGER NOT NULL DEFAULT 0, stock_reserved INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'draft', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    )`);
    first.exec(`INSERT INTO products (id, slug, name, tagline, description, price_vnd,
      ship_fee_vnd, stock_on_hand, stock_reserved, status, created_at, updated_at)
      SELECT id, slug, name, tagline, description, price_vnd, ship_fee_vnd,
      stock_on_hand, stock_reserved, status, created_at, updated_at FROM products_old`);
    first.exec('DROP TABLE products_old');
    first.close();
    const upgraded = openDatabase(path);
    expect(
      upgraded.prepare('SELECT slug, name, status FROM products').all(),
    ).toEqual([{ slug: 'custom', name: 'Tùy chỉnh', status: 'draft' }]);
    upgraded.close();
    const again = openDatabase(path);
    expect(
      again.prepare('SELECT COUNT(*) AS count FROM products').get().count,
    ).toBe(1);
    again.close();
  });

  it('liên kết ảnh upload, giữ nguyên khi chọn ảnh không tồn tại', async () => {
    const cookie = await login();
    const bytes = await sharp({
      create: { width: 2, height: 2, channels: 3, background: '#f0f' },
    })
      .png()
      .toBuffer();
    const uploaded = await request(app)
      .post('/api/admin/media')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .attach('file', bytes, 'x.png');
    expect(uploaded.status).toBe(201);
    const saved = await request(app)
      .post('/api/admin/products')
      .set('Cookie', cookie)
      .set('Origin', origin)
      .send({ ...product, status: 'published', mediaId: uploaded.body.id });
    expect(saved.status).toBe(201);
    expect(saved.body.imageUrl).toBe(uploaded.body.url);
    const duplicate = await request(app)
      .patch(`/api/admin/products/${saved.body.dbId}`)
      .set('Cookie', cookie)
      .set('Origin', origin)
      .send({ ...product, slug: 'thiep-cap-doi-noel', mediaId: null });
    expect(duplicate.status).toBe(409);
    expect(
      db
        .prepare('SELECT media_id FROM products WHERE id = ?')
        .get(saved.body.dbId).media_id,
    ).toBe(uploaded.body.id);
    const failed = await request(app)
      .patch(`/api/admin/products/${saved.body.dbId}`)
      .set('Cookie', cookie)
      .set('Origin', origin)
      .send({ ...product, mediaId: '00000000-0000-0000-0000-000000000000' });
    expect(failed.status).toBe(404);
    expect(
      (await request(app).get('/api/products')).body.find(
        (item) => item.dbId === saved.body.dbId,
      ).imageUrl,
    ).toBe(uploaded.body.url);
    expect(
      db
        .prepare('SELECT media_id FROM products WHERE id = ?')
        .get(saved.body.dbId).media_id,
    ).toBe(uploaded.body.id);

    const videoId = '00000000-0000-0000-0000-000000000001';
    db.prepare(
      `INSERT INTO product_media
      (id, uploaded_by, stored_name, kind, mime_type, file_size, created_at)
      VALUES (?, (SELECT id FROM users WHERE role = 'admin'), ?, 'video', 'video/mp4', 1, ?)`,
    ).run(videoId, 'unused.mp4', Date.now());
    const invalidType = await request(app)
      .patch(`/api/admin/products/${saved.body.dbId}`)
      .set('Cookie', cookie)
      .set('Origin', origin)
      .send({ ...product, mediaId: videoId });
    expect(invalidType.status).toBe(400);
    expect(
      db
        .prepare('SELECT media_id FROM products WHERE id = ?')
        .get(saved.body.dbId).media_id,
    ).toBe(uploaded.body.id);
  });
});

describe('upload', () => {
  it('chỉ admin được đăng ảnh, tạo WebP vuông và lưu metadata', async () => {
    const bytes = await sharp({
      create: { width: 120, height: 80, channels: 3, background: '#f0f' },
    })
      .png()
      .toBuffer();
    const guest = await request(app)
      .post('/api/admin/media')
      .set('Origin', origin)
      .attach('file', bytes, { filename: 'a.png', contentType: 'image/png' });
    expect(guest.status).toBe(401);
    const cookie = await login();
    const uploaded = await request(app)
      .post('/api/admin/media')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .attach('file', bytes, { filename: 'a.png', contentType: 'image/png' });
    expect(uploaded.status).toBe(201);
    const storedName = uploaded.body.url.split('/').at(-1);
    const image = await sharp(
      await readFile(join(directory, 'media', storedName)),
    ).metadata();
    expect([image.format, image.width, image.height]).toEqual([
      'webp',
      800,
      800,
    ]);
    expect(
      db
        .prepare('SELECT kind FROM product_media WHERE id = ?')
        .get(uploaded.body.id).kind,
    ).toBe('image');
    expect((await request(app).get(uploaded.body.url)).status).toBe(200);
  });

  it('dọn ảnh chưa gắn; không xóa ảnh đang dùng hoặc ảnh của admin khác', async () => {
    const cookie = await login();
    const bytes = await sharp({
      create: { width: 2, height: 2, channels: 3, background: '#f0f' },
    })
      .png()
      .toBuffer();
    const uploadImage = () =>
      request(app)
        .post('/api/admin/media')
        .set('Origin', origin)
        .set('Cookie', cookie)
        .attach('file', bytes, 'x.png');
    const uploaded = await uploadImage();
    expect(uploaded.status).toBe(201);
    const path = join(directory, 'media', uploaded.body.url.split('/').at(-1));
    expect((await stat(path)).size).toBeGreaterThan(0);
    const remove = (id, source = origin) =>
      request(app)
        .delete(`/api/admin/media/${id}`)
        .set('Origin', source)
        .set('Cookie', cookie);
    expect(
      (await remove(uploaded.body.id, 'https://evil.example')).status,
    ).toBe(403);
    expect((await remove('wrong')).status).toBe(400);
    expect((await remove(uploaded.body.id)).status).toBe(204);
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await remove(uploaded.body.id)).status).toBe(404);
    const used = await uploadImage();
    const saved = await request(app)
      .post('/api/admin/products')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({
        slug: 'anh-dang-dung',
        nameVi: 'Ảnh đang dùng',
        descVi: 'Có ảnh',
        priceVnd: 1000,
        status: 'published',
        mediaId: used.body.id,
      });
    expect(saved.status).toBe(201);
    expect((await remove(used.body.id)).status).toBe(409);
    expect(
      (await stat(join(directory, 'media', used.body.url.split('/').at(-1))))
        .size,
    ).toBeGreaterThan(0);
    const otherId = createUser(
      db,
      'other@example.test',
      await hashPassword(password),
      'admin',
    );
    const another = await uploadImage();
    db.prepare('UPDATE product_media SET uploaded_by = ? WHERE id = ?').run(
      otherId,
      another.body.id,
    );
    expect((await remove(another.body.id)).status).toBe(409);
    expect(
      (await request(app).get('/api/products')).body.find(
        (item) => item.dbId === saved.body.dbId,
      ).imageUrl,
    ).toBe(used.body.url);
  });

  it('từ chối sai nội dung, nguồn giả và tệp quá lớn', async () => {
    const cookie = await login();
    const wrong = await request(app)
      .post('/api/admin/media')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .attach('file', Buffer.from('<script>alert(1)</script>'), {
        filename: 'fake.png',
        contentType: 'image/png',
      });
    expect(wrong.status).toBe(400);
    const corrupt = await request(app)
      .post('/api/admin/media')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .attach('file', Buffer.from('89504e470d0a1a0a00000000', 'hex'), {
        filename: 'broken.png',
        contentType: 'image/png',
      });
    expect(corrupt.status).toBe(400);
    const malformed = await request(app)
      .post('/api/auth/login')
      .set('Origin', origin)
      .set('Content-Type', 'application/json')
      .send('{');
    expect(malformed.status).toBe(400);
    const forged = await request(app)
      .post('/api/admin/media')
      .set('Origin', 'https://evil.example')
      .set('Cookie', cookie)
      .attach('file', Buffer.from('x'), 'a.png');
    expect(forged.status).toBe(403);
    const huge = await request(app)
      .post('/api/admin/media')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .attach('file', Buffer.alloc(10 * 1024 * 1024 + 1), {
        filename: 'huge.png',
        contentType: 'image/png',
      });
    expect(huge.status).toBe(413);
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM product_media').get().count,
    ).toBe(0);
  });
});

describe('CMS: auto-slug, đa ảnh 1-3, danh mục động & ảnh Hero', () => {
  it('tự sinh slug không dấu, hỗ trợ 1-3 ảnh/sản phẩm, CRUD danh mục động và đổi ảnh Hero', async () => {
    const cookie = await login();
    const imgBytes = await sharp({
      create: { width: 120, height: 80, channels: 3, background: '#ffd9e4' },
    })
      .png()
      .toBuffer();
    const up1 = await request(app)
      .post('/api/admin/media')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .attach('file', imgBytes, 'a.png');
    const up2 = await request(app)
      .post('/api/admin/media')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .attach('file', imgBytes, 'b.png');
    expect([up1.status, up2.status]).toEqual([201, 201]);

    // Tạo danh mục động
    const cat = await request(app)
      .post('/api/admin/categories')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({ name: 'Móc khóa xinh' });
    expect(cat.status).toBe(201);
    expect(cat.body.slug).toBe('moc-khoa-xinh');

    // Tạo sản phẩm KHÔNG gửi slug, nameEn, descEn và gắn 2 ảnh
    const created = await request(app)
      .post('/api/admin/products')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({
        nameVi: 'Móc khóa Cá Heo Bé',
        descVi: 'Móc khóa nhựa mica dễ thương',
        priceVnd: 55000,
        status: 'published',
        category: 'moc-khoa-xinh',
        mediaIds: [up1.body.id, up2.body.id],
      });
    expect(created.status).toBe(201);
    expect(created.body.slug).toBe('moc-khoa-ca-heo-be');
    expect(created.body.images).toEqual([up1.body.url, up2.body.url]);
    expect(created.body.imageUrl).toBe(up1.body.url);

    // Tạo sản phẩm trùng tên -> tự thêm hậu tố -2
    const dupName = await request(app)
      .post('/api/admin/products')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({
        nameVi: 'Móc khóa Cá Heo Bé',
        descVi: 'Phiên bản 2',
        priceVnd: 55000,
        status: 'draft',
        category: 'moc-khoa-xinh',
      });
    expect(dupName.status).toBe(201);
    expect(dupName.body.slug).toBe('moc-khoa-ca-heo-be-2');

    // Xóa danh mục đang có SP -> báo 409 trước, ?force=1 mới xóa
    const blockDel = await request(app)
      .delete('/api/admin/categories/moc-khoa-xinh')
      .set('Origin', origin)
      .set('Cookie', cookie);
    expect(blockDel.status).toBe(409);
    const forceDel = await request(app)
      .delete('/api/admin/categories/moc-khoa-xinh?force=1')
      .set('Origin', origin)
      .set('Cookie', cookie);
    expect(forceDel.status).toBe(204);

    // Upload ảnh Hero giữ nguyên tỷ lệ (purpose=hero) và lưu slot 1
    const heroUp = await request(app)
      .post('/api/admin/media?purpose=hero')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .attach('file', imgBytes, 'hero.png');
    expect(heroUp.status).toBe(201);
    expect(heroUp.body.width).toBe(120);
    expect(heroUp.body.height).toBe(80);
    const savedHero = await request(app)
      .put('/api/admin/hero-banners')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({
        slots: [{ slot: 1, mediaId: heroUp.body.id, alt: 'Banner mới' }],
      });
    expect(savedHero.status).toBe(200);
    expect(savedHero.body[0]).toMatchObject({
      slot: 1,
      imageUrl: heroUp.body.url,
      alt: 'Banner mới',
      isCustom: true,
    });
    const publicHero = await request(app).get('/api/hero-banners');
    expect(publicHero.status).toBe(200);
    expect(publicHero.body[0].imageUrl).toBe(heroUp.body.url);

    // Cập nhật cài đặt cửa hàng và đồng bộ ra /api/settings
    expect((await request(app).get('/api/admin/settings')).status).toBe(401);
    const badUrl = await request(app)
      .put('/api/admin/settings')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({ contactFacebookUrl: 'javascript:alert(1)' });
    expect(badUrl.status).toBe(400);
    const updatedSettings = await request(app)
      .put('/api/admin/settings')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({
        shopName: 'Tiệm Cá Heo Xinh ✨',
        contactFacebookName: 'Kim Diệu Official',
        contactFacebookUrl: 'https://facebook.com/kimdieu.shop',
        contactPhone: '0396.383.900',
      });
    expect(updatedSettings.status).toBe(200);
    const publicSettings = await request(app).get('/api/settings');
    expect(publicSettings.status).toBe(200);
    expect(publicSettings.body).toMatchObject({
      shopName: 'Tiệm Cá Heo Xinh ✨',
      contactFacebookName: 'Kim Diệu Official',
      contactFacebookUrl: 'https://facebook.com/kimdieu.shop',
    });

    // Kiểm tra /api/auth/session không trả 401 cho khách vãng lai
    const guestSession = await request(app).get('/api/auth/session');
    expect(guestSession.status).toBe(200);
    expect(guestSession.body).toEqual({ user: null });

    // Kiểm tra cập nhật FAQ + Về shop + Marquee
    const extendedSettings = await request(app)
      .put('/api/admin/settings')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({
        aboutTitle: 'Về Tiệm Cá Heo Mới',
        aboutBody: 'Giới thiệu mới cực dễ thương',
        marqueeText: 'Vẽ tay độc quyền · Giao toàn quốc',
        faq: [{ q: 'Giao hàng bao lâu?', a: '2-4 ngày làm việc.' }],
      });
    expect(extendedSettings.status).toBe(200);
    expect(extendedSettings.body.faq).toEqual([
      { q: 'Giao hàng bao lâu?', a: '2-4 ngày làm việc.' },
    ]);

    // Kiểm tra outOfStock chặn đặt hàng & Admin nhập phí ship + lọc/tìm đơn + tra cứu đơn
    const pRow = db
      .prepare("SELECT id FROM products WHERE status = 'published' LIMIT 1")
      .get();
    const orderRes = await request(app)
      .post('/api/orders')
      .set('Origin', origin)
      .send({
        items: [{ productId: pRow.id, quantity: 1 }],
        buyerName: 'Khách Tra Cứu',
        buyerPhone: '0396.383.900',
        deliveryAddress: 'Số 9 Đường Hoa',
        idempotencyKey: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      });
    expect(orderRes.status).toBe(201);

    // Tra cứu đơn vãng lai khớp mã + SĐT
    const lookupOk = await request(app)
      .post('/api/orders/lookup')
      .set('Origin', origin)
      .send({
        orderCode: orderRes.body.orderCode,
        buyerPhone: '0396383900',
      });
    expect(lookupOk.status).toBe(200);
    expect(lookupOk.body).toEqual({
      orderCode: orderRes.body.orderCode,
      status: 'PENDING_CONFIRMATION',
    });
    const lookupWrong = await request(app)
      .post('/api/orders/lookup')
      .set('Origin', origin)
      .send({
        orderCode: orderRes.body.orderCode,
        buyerPhone: '0999999999',
      });
    expect(lookupWrong.status).toBe(404);

    // Admin cập nhật phí ship tự tính tổng & lọc trạng thái + tìm đơn
    const patchShip = await request(app)
      .patch(`/api/admin/orders/${orderRes.body.id}`)
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({ shippingVnd: 25000 });
    expect(patchShip.status).toBe(200);
    expect(patchShip.body.shippingVnd).toBe(25000);
    expect(patchShip.body.totalVnd).toBe(orderRes.body.subtotalVnd + 25000);

    const filteredOrders = await request(app)
      .get('/api/admin/orders?status=PENDING_CONFIRMATION&q=0396')
      .set('Cookie', cookie);
    expect(filteredOrders.status).toBe(200);
    expect(filteredOrders.body.orders).toHaveLength(1);
    expect(filteredOrders.body.summary.pendingCount).toBe(1);

    // Đánh dấu hết hàng -> chặn đặt đơn
    const markOos = await request(app)
      .patch(`/api/admin/products/${pRow.id}`)
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({
        nameVi: 'Sản phẩm hết hàng',
        descVi: 'Mô tả tạm hết',
        priceVnd: 40000,
        status: 'published',
        outOfStock: true,
      });
    expect(markOos.status).toBe(200);
    expect(markOos.body.outOfStock).toBe(true);
    const oosOrder = await request(app)
      .post('/api/orders')
      .set('Origin', origin)
      .send({
        items: [{ productId: pRow.id, quantity: 1 }],
        buyerName: 'Khách Khác',
        buyerPhone: '0901234567',
        deliveryAddress: 'Số 10 Đường Hoa',
        idempotencyKey: '11111111-2222-4333-8444-555555555555',
      });
    expect(oosOrder.status).toBe(409);
  });

  it('lưu màu giao diện, phí ship mặc định, ngưỡng freeship và tự tính khi tạo đơn', async () => {
    const cookie = await login();

    const badTheme = await request(app)
      .put('/api/admin/settings')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({ themeBg: 'not-a-color' });
    expect(badTheme.status).toBe(400);

    const badShip = await request(app)
      .put('/api/admin/settings')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({ defaultShippingVnd: '-5000' });
    expect(badShip.status).toBe(400);

    const saved = await request(app)
      .put('/api/admin/settings')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({
        themeBg: '#F0F9FF',
        themeSurface: '#D4EEFC',
        themeAccent: '#2563EB',
        themeInk: '#1B2A4A',
        themeFooterBg: '#1E3359',
        defaultShippingVnd: '25000',
        freeShipMinVnd: '100000',
      });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({
      themeBg: '#f0f9ff',
      themeSurface: '#d4eefc',
      themeAccent: '#2563eb',
      themeInk: '#1b2a4a',
      themeFooterBg: '#1e3359',
      defaultShippingVnd: '25000',
      freeShipMinVnd: '100000',
    });

    const pRow = db
      .prepare(
        "SELECT id, price_vnd FROM products WHERE status = 'published' LIMIT 1",
      )
      .get();

    // Đơn dưới ngưỡng freeship -> tự cộng 25.000₫ phí ship
    const smallOrder = await request(app)
      .post('/api/orders')
      .set('Origin', origin)
      .send({
        items: [{ productId: pRow.id, quantity: 1 }],
        buyerName: 'Khách Ship',
        buyerPhone: '0911222333',
        deliveryAddress: 'Số 1 Phố Huế',
        idempotencyKey: '22222222-3333-4444-8555-666666666666',
      });
    expect(smallOrder.status).toBe(201);
    expect(smallOrder.body.shippingVnd).toBe(25000);
    expect(smallOrder.body.totalVnd).toBe(pRow.price_vnd + 25000);

    // Đơn đạt ngưỡng freeship -> phí ship tự động = 0
    const freeQty = Math.ceil(100000 / pRow.price_vnd);
    const freeOrder = await request(app)
      .post('/api/orders')
      .set('Origin', origin)
      .send({
        items: [{ productId: pRow.id, quantity: freeQty }],
        buyerName: 'Khách Freeship',
        buyerPhone: '0911222444',
        deliveryAddress: 'Số 2 Phố Huế',
        idempotencyKey: '33333333-4444-4555-8666-777777777777',
      });
    expect(freeOrder.status).toBe(201);
    expect(freeOrder.body.shippingVnd).toBe(0);
    expect(freeOrder.body.totalVnd).toBe(pRow.price_vnd * freeQty);

    // Xóa phí ship mặc định -> quay về NULL chờ tiệm báo
    const clearShip = await request(app)
      .put('/api/admin/settings')
      .set('Origin', origin)
      .set('Cookie', cookie)
      .send({ defaultShippingVnd: '', freeShipMinVnd: '' });
    expect(clearShip.status).toBe(200);
    const unsetOrder = await request(app)
      .post('/api/orders')
      .set('Origin', origin)
      .send({
        items: [{ productId: pRow.id, quantity: 1 }],
        buyerName: 'Khách Chờ Báo Ship',
        buyerPhone: '0911222555',
        deliveryAddress: 'Số 3 Phố Huế',
        idempotencyKey: '44444444-5555-4666-8777-888888888888',
      });
    expect(unsetOrder.status).toBe(201);
    expect(unsetOrder.body.shippingVnd).toBeNull();
    expect(unsetOrder.body.totalVnd).toBeNull();
  });
});
