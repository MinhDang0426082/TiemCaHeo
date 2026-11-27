import express from 'express';
import multer from 'multer';
import sharp from 'sharp';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { unlinkSync } from 'node:fs';
import { mkdir, open, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  COOKIE_NAME,
  createSession,
  createUser,
  getSessionUser,
  hashPassword,
  sessionCookie,
  tokenHash,
  verifyPassword,
} from './auth.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const MAX_UPLOAD = 10 * 1024 * 1024;
const DUMMY_PASSWORD_HASH = `${randomBytes(16).toString('hex')}:${randomBytes(64).toString('hex')}`;
const UPLOAD_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
]);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD, files: 1 },
});

function mimeFromBuffer(bytes) {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])))
    return 'image/jpeg';
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
    return 'image/png';
  if (
    bytes.subarray(0, 4).toString() === 'RIFF' &&
    bytes.subarray(8, 12).toString() === 'WEBP'
  )
    return 'image/webp';
  if (
    bytes.subarray(4, 8).toString() === 'ftyp' &&
    ['isom', 'iso2', 'mp41', 'mp42', 'avc1'].includes(
      bytes.subarray(8, 12).toString(),
    )
  )
    return 'video/mp4';
  return null;
}

function slugifyVi(text) {
  const base = String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100)
    .replace(/-+$/, '');
  return base || 'san-pham';
}

function sameOrigin(request, origin) {
  try {
    const allowed = new URL(origin);
    const check = (candidate) => {
      const parsed = new URL(candidate);
      if (parsed.origin === allowed.origin) return true;
      const loopback = new Set(['localhost', '127.0.0.1']);
      return (
        parsed.protocol === allowed.protocol &&
        parsed.port === allowed.port &&
        loopback.has(parsed.hostname) &&
        loopback.has(allowed.hostname)
      );
    };
    const source = request.get('origin');
    if (source) return check(source);
    const referer = request.get('referer');
    if (referer) return check(referer);
    return false;
  } catch {
    return false;
  }
}

export function createApp({ db, mediaDir, origin, secureCookies = false }) {
  if (!origin || new URL(origin).origin !== origin)
    throw new Error('APP_ORIGIN phải là origin hợp lệ.');
  const app = express();
  const orderEvents = new EventEmitter();
  orderEvents.setMaxListeners(50);
  const audit = db.prepare(
    'INSERT INTO audit_log (actor_id, action, subject, created_at) VALUES (?, ?, ?, ?)',
  );
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  app.use((request, response, next) => {
    response.set('X-Content-Type-Options', 'nosniff');
    response.set('Referrer-Policy', 'same-origin');
    response.set('X-Frame-Options', 'DENY');
    if (secureCookies)
      response.set('Strict-Transport-Security', 'max-age=31536000');
    if (request.path.startsWith('/api/') || request.path.startsWith('/admin'))
      response.set('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', express.json({ limit: '32kb' }));

  app.use((request, response, next) => {
    const cookies = request.get('cookie')?.split('; ') ?? [];
    const session = cookies.find((cookie) =>
      cookie.startsWith(`${COOKIE_NAME}=`),
    );
    const token = session?.slice(COOKIE_NAME.length + 1) ?? '';
    request.sessionToken = token;
    request.user = getSessionUser(db, token);
    next();
  });

  function requireUser(request, response, next) {
    if (!request.user)
      return response.status(401).json({ error: 'Cần đăng nhập.' });
    next();
  }

  function requireAdmin(request, response, next) {
    if (!request.user)
      return response.status(401).json({ error: 'Cần đăng nhập.' });
    if (request.user.role !== 'admin')
      return response.status(403).json({ error: 'Không có quyền quản trị.' });
    next();
  }

  function requireOrigin(request, response, next) {
    if (!sameOrigin(request, origin))
      return response
        .status(403)
        .json({ error: 'Nguồn yêu cầu không hợp lệ.' });
    next();
  }

  function throttle(request, response, next) {
    const key = `${request.route.path}:${request.ip}`;
    const now = Date.now();
    // Fixed windows expire in insertion order; never evict an active limit.
    for (const [address, value] of throttle.attempts) {
      if (value.until > now) break;
      throttle.attempts.delete(address);
    }
    const state = throttle.attempts.get(key);
    if (state ? state.count >= 10 : throttle.attempts.size >= 10000)
      return response.status(429).json({ error: 'Thử lại sau.' });
    if (!state)
      throttle.attempts.set(key, { count: 1, until: now + 15 * 60_000 });
    else state.count++;
    next();
  }
  throttle.attempts = new Map();

  app.post(
    '/api/auth/register',
    requireOrigin,
    throttle,
    async (request, response, next) => {
      try {
        const { email, password } = request.body ?? {};
        if (
          typeof email !== 'string' ||
          !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
          email.length > 254
        ) {
          return response.status(400).json({ error: 'Email không hợp lệ.' });
        }
        const passwordHash = await hashPassword(password);
        const id = createUser(db, email.trim().toLowerCase(), passwordHash);
        const token = createSession(db, id);
        audit.run(id, 'auth.register', id, Date.now());
        response.cookie(
          COOKIE_NAME,
          token,
          sessionCookie(token, secureCookies),
        );
        response
          .status(201)
          .json({ email: email.trim().toLowerCase(), role: 'customer' });
      } catch (error) {
        if (error.code === 'SQLITE_CONSTRAINT_UNIQUE')
          return response.status(409).json({ error: 'Email đã được đăng ký.' });
        if (error.message === 'Mật khẩu cần từ 12 đến 1024 ký tự.')
          return response.status(400).json({ error: error.message });
        next(error);
      }
    },
  );

  app.post(
    '/api/auth/login',
    requireOrigin,
    throttle,
    async (request, response, next) => {
      try {
        const { email, password } = request.body ?? {};
        if (
          typeof email !== 'string' ||
          email.length > 254 ||
          typeof password !== 'string'
        )
          return response
            .status(401)
            .json({ error: 'Thông tin đăng nhập không đúng.' });
        const user = db
          .prepare(
            'SELECT id, email, password_hash, role FROM users WHERE email = ?',
          )
          .get(email.trim());
        const valid = await verifyPassword(
          password,
          user?.password_hash ?? DUMMY_PASSWORD_HASH,
        );
        // Verification is asynchronous; a password change may have won the race.
        const token =
          user &&
          valid &&
          db
            .transaction(() => {
              const current = db
                .prepare('SELECT password_hash FROM users WHERE id = ?')
                .get(user.id);
              return (
                current?.password_hash === user.password_hash &&
                createSession(db, user.id)
              );
            })
            .immediate();
        if (!token) {
          audit.run(
            user?.id ?? null,
            'auth.login.failed',
            user?.id ?? '',
            Date.now(),
          );
          return response
            .status(401)
            .json({ error: 'Thông tin đăng nhập không đúng.' });
        }
        audit.run(user.id, 'auth.login', user.id, Date.now());
        response.cookie(
          COOKIE_NAME,
          token,
          sessionCookie(token, secureCookies),
        );
        response.json({ email: user.email, role: user.role });
      } catch (error) {
        next(error);
      }
    },
  );

  app.get('/api/auth/me', requireUser, (request, response) => {
    response.json(request.user);
  });

  app.get('/api/auth/session', (request, response) => {
    response.json({ user: request.user ?? null });
  });

  app.post(
    '/api/auth/logout',
    requireOrigin,
    requireUser,
    (request, response) => {
      db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(
        tokenHash(request.sessionToken),
      );
      audit.run(request.user.id, 'auth.logout', request.user.id, Date.now());
      response.clearCookie(COOKIE_NAME, {
        httpOnly: true,
        secure: secureCookies,
        sameSite: 'lax',
        path: '/',
      });
      response.status(204).end();
    },
  );

  const productSelect = `SELECT p.*, m.stored_name FROM products p
    LEFT JOIN product_media m ON m.id = p.media_id`;
  const productImagesStmt =
    db.prepare(`SELECT pi.product_id, pi.media_id, m.stored_name
    FROM product_images pi
    JOIN product_media m ON m.id = pi.media_id
    WHERE pi.product_id = ?
    ORDER BY pi.sort_order ASC, pi.rowid ASC`);
  const allProductImagesStmt =
    db.prepare(`SELECT pi.product_id, pi.media_id, m.stored_name
    FROM product_images pi
    JOIN product_media m ON m.id = pi.media_id
    ORDER BY pi.product_id ASC, pi.sort_order ASC, pi.rowid ASC`);

  function imagesMapForAll() {
    const map = new Map();
    for (const row of allProductImagesStmt.all()) {
      const list = map.get(row.product_id) ?? [];
      list.push(row);
      map.set(row.product_id, list);
    }
    return map;
  }

  function productJson(row, admin = false, imageRows = null) {
    const mediaList = imageRows ?? productImagesStmt.all(row.id);
    const images = mediaList.length
      ? mediaList.map((item) => `/media/${item.stored_name}`)
      : row.stored_name
        ? [`/media/${row.stored_name}`]
        : [];
    const mediaIds = mediaList.length
      ? mediaList.map((item) => item.media_id)
      : row.media_id
        ? [row.media_id]
        : [];
    const product = {
      id: row.slug,
      nameVi: row.name,
      nameEn: row.name_en,
      price: `${row.price_vnd.toLocaleString('vi-VN')}₫`,
      taglineVi: row.tagline,
      descVi: row.description,
      descEn: row.desc_en,
      specs: JSON.parse(row.specs),
      art: row.art,
      link: row.link,
      imageUrl: images[0] ?? null,
      images,
      dbId: row.id,
      priceVnd: row.price_vnd,
      category: row.category,
      outOfStock: Boolean(row.out_of_stock),
      createdAt: row.created_at,
    };
    if (admin)
      Object.assign(product, {
        slug: row.slug,
        dbId: row.id,
        priceVnd: row.price_vnd,
        status: row.status,
        mediaId: mediaIds[0] ?? null,
        mediaIds,
      });
    return product;
  }

  app.get('/api/products', (_request, response) => {
    const imageMap = imagesMapForAll();
    const rows = db
      .prepare(
        `${productSelect} WHERE p.status = 'published' ORDER BY p.created_at DESC, p.id DESC`,
      )
      .all();
    response.json(
      rows.map((row) => productJson(row, false, imageMap.get(row.id) ?? [])),
    );
  });

  const publicCategoriesStmt = db.prepare(
    'SELECT slug, name, sort_order AS sortOrder FROM categories ORDER BY sort_order ASC, created_at ASC',
  );
  app.get('/api/categories', (_request, response) => {
    response.json(publicCategoriesStmt.all());
  });

  const heroBannersStmt = db.prepare(`SELECT hb.slot, hb.media_id AS mediaId,
    hb.default_url AS defaultUrl, hb.alt, hb.updated_at AS updatedAt,
    m.stored_name AS storedName
    FROM hero_banners hb
    LEFT JOIN product_media m ON m.id = hb.media_id
    ORDER BY hb.slot ASC`);
  function heroBannerList() {
    return heroBannersStmt.all().map((row) => ({
      slot: row.slot,
      mediaId: row.mediaId,
      imageUrl: row.storedName ? `/media/${row.storedName}` : row.defaultUrl,
      defaultUrl: row.defaultUrl,
      alt: row.alt,
      isCustom: Boolean(row.storedName),
      updatedAt: row.updatedAt,
    }));
  }
  app.get('/api/hero-banners', (_request, response) => {
    response.json(heroBannerList());
  });

  const DEFAULT_THEME = {
    themeBg: '#fff0f5',
    themeSurface: '#ffd9e4',
    themeAccent: '#d92d4c',
    themeInk: '#1f2a55',
    themeFooterBg: '#24294a',
  };
  const hexColorRegex = /^#[0-9a-fA-F]{6}$/;
  const settingMap = [
    ['shop_name', 'shopName', 120],
    ['hero_title', 'heroTitle', 160],
    ['hero_subtitle', 'heroSubtitle', 500],
    ['contact_facebook_name', 'contactFacebookName', 120],
    ['contact_facebook_url', 'contactFacebookUrl', 500],
    ['contact_instagram_name', 'contactInstagramName', 120],
    ['contact_instagram_url', 'contactInstagramUrl', 500],
    ['contact_phone', 'contactPhone', 40],
    ['about_title', 'aboutTitle', 120],
    ['about_body', 'aboutBody', 1500],
    ['about_media_id', 'aboutMediaId', 64],
    ['marquee_text', 'marqueeText', 300],
    ['theme_bg', 'themeBg', 7],
    ['theme_surface', 'themeSurface', 7],
    ['theme_accent', 'themeAccent', 7],
    ['theme_ink', 'themeInk', 7],
    ['theme_footer_bg', 'themeFooterBg', 7],
    ['default_shipping_vnd', 'defaultShippingVnd', 12],
    ['free_ship_min_vnd', 'freeShipMinVnd', 12],
  ];
  const settingRowsStmt = db.prepare('SELECT key, value FROM site_settings');
  const mediaStoredStmt = db.prepare(
    'SELECT stored_name FROM product_media WHERE id = ?',
  );
  function parseOptionalVnd(raw, max) {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || !/^\d+$/.test(trimmed)) return null;
    const value = Number(trimmed);
    return Number.isSafeInteger(value) && value >= 0 && value <= max
      ? value
      : null;
  }
  function computeDefaultOrderShipping(subtotal) {
    const raw = Object.fromEntries(
      settingRowsStmt.all().map((row) => [row.key, row.value]),
    );
    const defaultShip = parseOptionalVnd(raw.default_shipping_vnd, 50_000_000);
    if (defaultShip === null) return { shippingVnd: null, totalVnd: null };
    const freeMin = parseOptionalVnd(raw.free_ship_min_vnd, 500_000_000);
    const shippingVnd =
      freeMin !== null && freeMin > 0 && subtotal >= freeMin ? 0 : defaultShip;
    return { shippingVnd, totalVnd: subtotal + shippingVnd };
  }
  function siteSettingsJson() {
    const raw = Object.fromEntries(
      settingRowsStmt.all().map((row) => [row.key, row.value]),
    );
    const result = {};
    for (const [dbKey, apiKey] of settingMap) {
      const value = raw[dbKey] ?? '';
      if (Object.hasOwn(DEFAULT_THEME, apiKey)) {
        result[apiKey] = hexColorRegex.test(value)
          ? value.toLowerCase()
          : DEFAULT_THEME[apiKey];
      } else {
        result[apiKey] = value;
      }
    }
    let faq = [];
    try {
      const parsed = JSON.parse(raw.faq_json || '[]');
      if (Array.isArray(parsed)) faq = parsed;
    } catch {
      faq = [];
    }
    result.faq = faq;
    const aboutMedia = result.aboutMediaId
      ? mediaStoredStmt.get(result.aboutMediaId)
      : null;
    result.aboutImageUrl = aboutMedia?.stored_name
      ? `/media/${aboutMedia.stored_name}`
      : 'img/logo-tiem-ca-heo.png';
    return result;
  }
  app.get('/api/settings', (_request, response) => {
    response.json(siteSettingsJson());
  });

  const orderProduct = db.prepare(
    "SELECT id, name, price_vnd, out_of_stock FROM products WHERE id = ? AND status = 'published'",
  );
  const orderByKey = db.prepare(
    'SELECT order_id, request_hash FROM idempotency_keys WHERE key = ?',
  );
  const orderCode = db.prepare(
    'SELECT id, order_code, subtotal_vnd, shipping_vnd, total_vnd, created_at FROM orders WHERE id = ?',
  );
  const insertOrder = db.prepare(`INSERT INTO orders
    (id, order_code, access_token_hash, user_id, status, buyer_name, buyer_phone,
     buyer_email, delivery_address, note, subtotal_vnd, shipping_vnd, total_vnd, expires_at, created_at)
    VALUES (?, ?, ?, ?, 'PENDING_CONFIRMATION', ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`);
  const insertOrderItem = db.prepare(`INSERT INTO order_items
    (order_id, product_id, product_name, unit_price_vnd, shipping_vnd, quantity)
    VALUES (?, ?, ?, ?, NULL, ?)`);
  const insertOrderKey = db.prepare(
    'INSERT INTO idempotency_keys (key, request_hash, order_id, created_at) VALUES (?, ?, ?, ?)',
  );

  app.post(
    '/api/orders',
    requireOrigin,
    throttle,
    (request, response, next) => {
      const body = request.body;
      if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        !Array.isArray(body.items) ||
        body.items.length < 1 ||
        body.items.length > 20 ||
        body.items.some(
          (item) =>
            !item ||
            !Number.isSafeInteger(item.productId) ||
            item.productId < 1 ||
            !Number.isSafeInteger(item.quantity) ||
            item.quantity < 1 ||
            item.quantity > 99,
        ) ||
        new Set(body.items.map((item) => item.productId)).size !==
          body.items.length ||
        typeof body.buyerName !== 'string' ||
        !body.buyerName.trim() ||
        body.buyerName.length > 120 ||
        typeof body.buyerPhone !== 'string' ||
        !/^[+\d\s().-]{9,30}$/.test(body.buyerPhone) ||
        typeof body.deliveryAddress !== 'string' ||
        !body.deliveryAddress.trim() ||
        body.deliveryAddress.length > 500 ||
        (body.note !== undefined &&
          (typeof body.note !== 'string' || body.note.length > 1000)) ||
        typeof body.idempotencyKey !== 'string' ||
        !/^[\da-f-]{36}$/i.test(body.idempotencyKey)
      )
        return response
          .status(400)
          .json({ error: 'Thông tin đơn hàng không hợp lệ.' });
      const userId = request.user?.id ?? null;
      const buyerEmail = request.user?.email ?? null;
      const details = {
        items: body.items.map(({ productId, quantity }) => ({
          productId,
          quantity,
        })),
        buyerName: body.buyerName.trim(),
        buyerPhone: body.buyerPhone.trim(),
        deliveryAddress: body.deliveryAddress.trim(),
        note: body.note?.trim() ?? '',
      };
      const keyScope = userId ?? 'guest';
      const key = createHash('sha256')
        .update(`${keyScope}:${body.idempotencyKey}`)
        .digest('hex');
      const hash = createHash('sha256')
        .update(JSON.stringify(details))
        .digest('hex');
      try {
        const result = db.transaction(() => {
          const prior = orderByKey.get(key);
          if (prior) {
            if (prior.request_hash !== hash) return { conflict: true };
            const existing = orderCode.get(prior.order_id);
            return {
              id: existing.id,
              orderCode: existing.order_code,
              subtotalVnd: existing.subtotal_vnd,
              shippingVnd: existing.shipping_vnd,
              totalVnd: existing.total_vnd,
              createdAt: existing.created_at,
              repeated: true,
            };
          }
          let subtotal = 0;
          const items = details.items.map(({ productId, quantity }) => {
            const product = orderProduct.get(productId);
            if (!product || product.out_of_stock) return null;
            const lineTotal = product.price_vnd * quantity;
            if (
              !Number.isSafeInteger(lineTotal) ||
              !Number.isSafeInteger(subtotal + lineTotal)
            )
              return null;
            subtotal += lineTotal;
            return { ...product, quantity };
          });
          if (items.includes(null)) return { unavailable: true };
          const id = randomUUID();
          const code = `DH-${id.slice(0, 8).toUpperCase()}`;
          const now = Date.now();
          const { shippingVnd, totalVnd } =
            computeDefaultOrderShipping(subtotal);
          insertOrder.run(
            id,
            code,
            createHash('sha256').update(randomBytes(32)).digest('hex'),
            userId,
            details.buyerName,
            details.buyerPhone,
            buyerEmail,
            details.deliveryAddress,
            details.note,
            subtotal,
            shippingVnd,
            totalVnd,
            now,
          );
          for (const item of items)
            insertOrderItem.run(
              id,
              item.id,
              item.name,
              item.price_vnd,
              item.quantity,
            );
          insertOrderKey.run(key, hash, id, now);
          audit.run(userId, 'order.create', id, now);
          return {
            id,
            orderCode: code,
            subtotalVnd: subtotal,
            shippingVnd,
            totalVnd,
            createdAt: now,
          };
        })();
        if (result.conflict)
          return response
            .status(409)
            .json({ error: 'Khóa gửi đơn đã dùng cho nội dung khác.' });
        if (result.unavailable)
          return response
            .status(409)
            .json({ error: 'Sản phẩm đã thay đổi hoặc không còn bán.' });
        if (!result.repeated) {
          orderEvents.emit('order:new', {
            id: result.id,
            orderCode: result.orderCode,
            buyerName: details.buyerName,
            buyerPhone: details.buyerPhone,
            subtotalVnd: result.subtotalVnd,
            shippingVnd: result.shippingVnd,
            totalVnd: result.totalVnd,
            status: 'PENDING_CONFIRMATION',
            createdAt: result.createdAt,
          });
        }
        response
          .status(result.repeated ? 200 : 201)
          .json({ ...result, status: 'PENDING_CONFIRMATION' });
      } catch (error) {
        next(error);
      }
    },
  );

  const userOrdersStmt = db.prepare(`SELECT id, order_code AS orderCode, status,
    buyer_name AS buyerName, buyer_phone AS buyerPhone, delivery_address AS deliveryAddress,
    note, subtotal_vnd AS subtotalVnd, shipping_vnd AS shippingVnd,
    total_vnd AS totalVnd, created_at AS createdAt
    FROM orders WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 30`);
  const lookupOrderStmt =
    db.prepare(`SELECT order_code AS orderCode, status, buyer_phone AS buyerPhone
    FROM orders WHERE UPPER(order_code) = ?`);
  const orderLines = db.prepare(`SELECT oi.product_id AS productId,
    oi.product_name AS productName, oi.unit_price_vnd AS unitPriceVnd,
    oi.shipping_vnd AS shippingVnd, oi.quantity,
    p.art AS art, m.stored_name AS storedName
    FROM order_items oi
    LEFT JOIN products p ON p.id = oi.product_id
    LEFT JOIN product_media m ON m.id = p.media_id
    WHERE oi.order_id = ? ORDER BY oi.id`);

  function mapOrderItems(orderId) {
    return orderLines.all(orderId).map((line) => ({
      productId: line.productId,
      productName: line.productName,
      unitPriceVnd: line.unitPriceVnd,
      shippingVnd: line.shippingVnd,
      quantity: line.quantity,
      art: line.art || '',
      imageUrl: line.storedName ? `/media/${line.storedName}` : null,
    }));
  }

  app.get('/api/orders/mine', requireUser, (request, response) => {
    const rows = userOrdersStmt.all(request.user.id);
    response.json(
      rows.map((order) => ({ ...order, items: mapOrderItems(order.id) })),
    );
  });

  app.post(
    '/api/orders/lookup',
    requireOrigin,
    throttle,
    (request, response) => {
      const code =
        typeof request.body?.orderCode === 'string'
          ? request.body.orderCode.trim().toUpperCase()
          : '';
      const phoneDigits =
        typeof request.body?.buyerPhone === 'string'
          ? request.body.buyerPhone.replace(/\D/g, '')
          : '';
      if (!code || code.length > 64 || phoneDigits.length < 9)
        return response.status(400).json({
          error: 'Vui lòng nhập đầy đủ Mã đơn hàng và Số điện thoại đặt hàng.',
        });
      const order = lookupOrderStmt.get(code);
      if (!order || order.buyerPhone.replace(/\D/g, '') !== phoneDigits)
        return response.status(404).json({
          error:
            'Không tìm thấy đơn hàng khớp với mã đơn và số điện thoại này.',
        });
      response.json({
        orderCode: order.orderCode,
        status: order.status,
      });
    },
  );

  app.get('/api/admin/me', requireAdmin, (request, response) =>
    response.json(request.user),
  );
  app.use('/api/admin', requireAdmin);
  app.use('/api/admin', (request, response, next) =>
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)
      ? requireOrigin(request, response, next)
      : next(),
  );

  const pendingOrdersCount = db.prepare(
    "SELECT COUNT(*) AS count FROM orders WHERE status = 'PENDING_CONFIRMATION'",
  );
  const orderSummaryStmt = db.prepare(`SELECT
    SUM(CASE WHEN status = 'PENDING_CONFIRMATION' THEN 1 ELSE 0 END) AS pendingCount,
    SUM(CASE WHEN status = 'CONFIRMED' THEN 1 ELSE 0 END) AS confirmedCount,
    SUM(CASE WHEN status = 'SHIPPING' THEN 1 ELSE 0 END) AS shippingCount,
    SUM(CASE WHEN status = 'COMPLETED' THEN 1 ELSE 0 END) AS completedCount,
    SUM(CASE WHEN status = 'CANCELLED' THEN 1 ELSE 0 END) AS cancelledCount,
    COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN COALESCE(total_vnd, subtotal_vnd) ELSE 0 END), 0) AS completedRevenueVnd
    FROM orders`);
  const orderDetail = db.prepare(`SELECT id, order_code AS orderCode, status,
    buyer_name AS buyerName, buyer_phone AS buyerPhone, buyer_email AS buyerEmail,
    delivery_address AS deliveryAddress, note, subtotal_vnd AS subtotalVnd,
    shipping_vnd AS shippingVnd, total_vnd AS totalVnd, created_at AS createdAt
    FROM orders WHERE id = ?`);

  app.get('/api/admin/orders/stream', (request, response) => {
    response.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
    });
    response.flushHeaders?.();
    const pendingCount = pendingOrdersCount.get().count;
    response.write(
      `event: ready\ndata: ${JSON.stringify({ pendingCount })}\n\n`,
    );
    const stillAdmin = () => {
      if (response.writableEnded) return false;
      if (getSessionUser(db, request.sessionToken)?.role === 'admin')
        return true;
      response.end();
      return false;
    };
    const onNewOrder = (order) => {
      if (!stillAdmin()) return;
      const nextPending = pendingOrdersCount.get().count;
      response.write(
        `event: order\ndata: ${JSON.stringify({ order, pendingCount: nextPending })}\n\n`,
      );
    };
    orderEvents.on('order:new', onNewOrder);
    const heartbeat = setInterval(() => {
      if (stillAdmin()) response.write(': ping\n\n');
    }, 25_000);
    heartbeat.unref?.();
    request.on('close', () => {
      clearInterval(heartbeat);
      orderEvents.off('order:new', onNewOrder);
    });
  });

  app.get('/api/admin/orders', (request, response) => {
    const page = Number(request.query.page ?? 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000)
      return response.status(400).json({ error: 'Trang không hợp lệ.' });
    const statusFilter =
      typeof request.query.status === 'string'
        ? request.query.status.trim()
        : '';
    const allowedStatuses = new Set([
      'PENDING_CONFIRMATION',
      'CONFIRMED',
      'SHIPPING',
      'COMPLETED',
      'CANCELLED',
      'PENDING_PAYMENT',
      'PAID',
      'EXPIRED',
    ]);
    if (statusFilter && !allowedStatuses.has(statusFilter))
      return response
        .status(400)
        .json({ error: 'Trạng thái lọc không hợp lệ.' });
    const q =
      typeof request.query.q === 'string'
        ? request.query.q.trim().slice(0, 100)
        : '';
    const clauses = [];
    const params = [];
    if (statusFilter) {
      clauses.push('status = ?');
      params.push(statusFilter);
    }
    if (q) {
      const like = `%${q}%`;
      clauses.push(
        '(order_code LIKE ? COLLATE NOCASE OR buyer_name LIKE ? COLLATE NOCASE OR buyer_phone LIKE ?)',
      );
      params.push(like, like, like);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const limit = 20;
    const orders = db
      .prepare(
        `SELECT id, order_code AS orderCode, status,
        buyer_name AS buyerName, buyer_phone AS buyerPhone, note,
        subtotal_vnd AS subtotalVnd, shipping_vnd AS shippingVnd,
        total_vnd AS totalVnd, created_at AS createdAt
        FROM orders ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
      )
      .all(...params, limit, (page - 1) * limit);
    const total = db
      .prepare(`SELECT COUNT(*) AS count FROM orders ${where}`)
      .get(...params).count;
    const rawSummary = orderSummaryStmt.get();
    const summary = {
      pendingCount: rawSummary.pendingCount ?? 0,
      confirmedCount: rawSummary.confirmedCount ?? 0,
      shippingCount: rawSummary.shippingCount ?? 0,
      completedCount: rawSummary.completedCount ?? 0,
      cancelledCount: rawSummary.cancelledCount ?? 0,
      completedRevenueVnd: rawSummary.completedRevenueVnd ?? 0,
    };
    response.json({
      orders,
      page,
      total,
      pendingCount: summary.pendingCount,
      summary,
    });
  });
  app.get('/api/admin/orders/:id', (request, response) => {
    const order = orderDetail.get(request.params.id);
    if (!order)
      return response.status(404).json({ error: 'Không tìm thấy đơn.' });
    response.json({ ...order, items: mapOrderItems(order.id) });
  });
  const transitions = {
    PENDING_CONFIRMATION: ['CONFIRMED', 'CANCELLED'],
    CONFIRMED: ['SHIPPING', 'COMPLETED', 'CANCELLED'],
    SHIPPING: ['COMPLETED', 'CANCELLED'],
  };
  app.patch('/api/admin/orders/:id', (request, response) => {
    const status = request.body?.status;
    const hasStatus = status !== undefined;
    const hasShipping = request.body?.shippingVnd !== undefined;
    if (!hasStatus && !hasShipping)
      return response
        .status(400)
        .json({ error: 'Không có thông tin cập nhật.' });
    if (
      hasStatus &&
      (typeof status !== 'string' ||
        !['CONFIRMED', 'SHIPPING', 'COMPLETED', 'CANCELLED'].includes(status))
    )
      return response.status(400).json({ error: 'Trạng thái không hợp lệ.' });
    const shippingVnd = request.body?.shippingVnd;
    if (
      hasShipping &&
      shippingVnd !== null &&
      (!Number.isSafeInteger(shippingVnd) ||
        shippingVnd < 0 ||
        shippingVnd > 50_000_000)
    )
      return response
        .status(400)
        .json({ error: 'Phí vận chuyển phải là số nguyên VND không âm.' });
    const result = db.transaction(() => {
      const current = orderDetail.get(request.params.id);
      if (!current) return { missing: true };
      if (hasStatus && !transitions[current.status]?.includes(status))
        return { conflict: true };
      if (
        hasShipping &&
        !hasStatus &&
        ['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(current.status)
      )
        return { conflict: true };
      const nextStatus = hasStatus ? status : current.status;
      const nextShipping = hasShipping ? shippingVnd : current.shippingVnd;
      const nextTotal =
        nextShipping == null ? null : current.subtotalVnd + nextShipping;
      db.prepare(
        'UPDATE orders SET status = ?, shipping_vnd = ?, total_vnd = ? WHERE id = ?',
      ).run(nextStatus, nextShipping, nextTotal, current.id);
      if (hasStatus)
        audit.run(request.user.id, 'order.status', current.id, Date.now());
      else audit.run(request.user.id, 'order.shipping', current.id, Date.now());
      return { order: orderDetail.get(current.id) };
    })();
    if (result.missing)
      return response.status(404).json({ error: 'Không tìm thấy đơn.' });
    if (result.conflict)
      return response
        .status(409)
        .json({ error: 'Không thể cập nhật trạng thái đơn.' });
    response.json(result.order);
  });

  const uuidRegex = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
  const slugRegex = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

  function uniqueSlug(baseSlug, table = 'products', excludeId = null) {
    let candidate = baseSlug;
    let suffix = 2;
    const exists =
      table === 'products'
        ? (value) =>
            Boolean(
              excludeId == null
                ? db.prepare('SELECT 1 FROM products WHERE slug = ?').get(value)
                : db
                    .prepare(
                      'SELECT 1 FROM products WHERE slug = ? AND id != ?',
                    )
                    .get(value, excludeId),
            )
        : (value) =>
            Boolean(
              db.prepare('SELECT 1 FROM categories WHERE slug = ?').get(value),
            );
    while (exists(candidate)) {
      candidate = `${baseSlug.slice(0, 110)}-${suffix}`;
      suffix++;
    }
    return candidate;
  }

  function extractMediaIds(body) {
    if (Array.isArray(body.mediaIds)) return body.mediaIds;
    if (body.mediaId) return [body.mediaId];
    return [];
  }

  function validateProduct(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return 'Sản phẩm không hợp lệ.';
    if (typeof body.nameVi !== 'string' || typeof body.descVi !== 'string')
      return 'Tên và mô tả không hợp lệ.';
    if (
      body.slug !== undefined &&
      body.slug !== '' &&
      (typeof body.slug !== 'string' ||
        !slugRegex.test(body.slug) ||
        body.slug.length > 120)
    )
      return 'Slug không hợp lệ.';
    if (!body.nameVi.trim() || body.nameVi.length > 120)
      return 'Tên sản phẩm không hợp lệ.';
    if (!body.descVi.trim() || body.descVi.length > 3000)
      return 'Mô tả không hợp lệ.';
    if (!Number.isSafeInteger(body.priceVnd) || body.priceVnd <= 0)
      return 'Giá phải là số nguyên VND dương.';
    for (const key of ['nameEn', 'taglineVi', 'descEn', 'art', 'link'])
      if (
        body[key] !== undefined &&
        body[key] !== null &&
        (typeof body[key] !== 'string' || body[key].length > 3000)
      )
        return `${key} không hợp lệ.`;
    if (body.status !== 'draft' && body.status !== 'published')
      return 'Trạng thái không hợp lệ.';
    if (body.outOfStock !== undefined && typeof body.outOfStock !== 'boolean')
      return 'Trạng thái hết hàng không hợp lệ.';
    const categorySlug = body.category ?? '';
    if (typeof categorySlug !== 'string') return 'Danh mục không hợp lệ.';
    if (
      categorySlug !== '' &&
      !db.prepare('SELECT 1 FROM categories WHERE slug = ?').get(categorySlug)
    )
      return 'Danh mục không hợp lệ.';
    if (body.art && !/^[a-zA-Z][a-zA-Z0-9]*$/.test(body.art))
      return 'Mã hình minh họa không hợp lệ.';
    if (
      body.specs !== undefined &&
      (!Array.isArray(body.specs) ||
        body.specs.length > 20 ||
        body.specs.some(
          (line) => typeof line !== 'string' || line.length > 300,
        ))
    )
      return 'Thông số không hợp lệ.';
    if (body.mediaIds !== undefined) {
      if (
        !Array.isArray(body.mediaIds) ||
        body.mediaIds.length > 3 ||
        body.mediaIds.some(
          (id) => typeof id !== 'string' || !uuidRegex.test(id),
        ) ||
        new Set(body.mediaIds).size !== body.mediaIds.length
      )
        return 'Danh sách ảnh không hợp lệ (tối đa 3 ảnh).';
    } else if (
      body.mediaId !== null &&
      body.mediaId !== undefined &&
      (typeof body.mediaId !== 'string' || !uuidRegex.test(body.mediaId))
    ) {
      return 'Ảnh không hợp lệ.';
    }
    if (body.link) {
      try {
        const url = new URL(body.link);
        if (
          url.protocol !== 'https:' ||
          !url.hostname ||
          url.username ||
          url.password
        )
          return 'Liên kết mua không hợp lệ.';
      } catch {
        return 'Liên kết mua không hợp lệ.';
      }
    }
    return null;
  }

  function mediaError(id, productId = null) {
    if (!id) return null;
    const media = db
      .prepare('SELECT kind, product_id FROM product_media WHERE id = ?')
      .get(id);
    if (!media) return [404, 'Không tìm thấy ảnh.'];
    if (media.kind !== 'image') return [400, 'Chỉ chọn được ảnh.'];
    if (media.product_id !== null && media.product_id !== productId)
      return [409, 'Ảnh đã thuộc sản phẩm khác.'];
    return null;
  }

  const columns = `(slug, name, name_en, tagline, description, desc_en, specs,
    art, link, price_vnd, ship_fee_vnd, status, media_id, updated_at, category, out_of_stock, created_at)`;
  function productValues(body, slug, mediaIds, now, existing = null) {
    return [
      slug,
      body.nameVi.trim(),
      body.nameEn !== undefined
        ? (body.nameEn ?? '')
        : (existing?.name_en ?? ''),
      body.taglineVi ?? '',
      body.descVi.trim(),
      body.descEn !== undefined
        ? (body.descEn ?? '')
        : (existing?.desc_en ?? ''),
      JSON.stringify(body.specs ?? []),
      body.art ?? '',
      body.link ?? '',
      body.priceVnd,
      body.status,
      mediaIds[0] ?? null,
      now,
      body.category ?? '',
      body.outOfStock !== undefined
        ? body.outOfStock
          ? 1
          : 0
        : (existing?.out_of_stock ?? 0),
    ];
  }
  function productFailure(error, response, next) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE')
      return response.status(409).json({ error: 'Slug đã tồn tại.' });
    next(error);
  }
  app.get('/api/admin/products', (_request, response) => {
    const imageMap = imagesMapForAll();
    response.json(
      db
        .prepare(`${productSelect} ORDER BY p.id`)
        .all()
        .map((row) => productJson(row, true, imageMap.get(row.id) ?? [])),
    );
  });
  app.post('/api/admin/products', (request, response, next) => {
    const body = request.body;
    const error = validateProduct(body);
    if (error) return response.status(400).json({ error });
    const mediaIds = extractMediaIds(body);
    for (const mid of mediaIds) {
      const issue = mediaError(mid);
      if (issue) return response.status(issue[0]).json({ error: issue[1] });
    }
    const slug =
      body.slug && body.slug.trim()
        ? body.slug.trim()
        : uniqueSlug(slugifyVi(body.nameVi), 'products');
    try {
      const id = db.transaction(() => {
        const now = Date.now();
        const result = db
          .prepare(
            `INSERT INTO products ${columns}
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
          )
          .run(...productValues(body, slug, mediaIds, now), now);
        const productId = result.lastInsertRowid;
        const insertImage = db.prepare(
          'INSERT INTO product_images (product_id, media_id, sort_order) VALUES (?, ?, ?)',
        );
        const attachMedia = db.prepare(
          'UPDATE product_media SET product_id = ? WHERE id = ?',
        );
        mediaIds.forEach((mid, index) => {
          insertImage.run(productId, mid, index);
          attachMedia.run(productId, mid);
        });
        return productId;
      })();
      const row = db.prepare(`${productSelect} WHERE p.id = ?`).get(id);
      response.status(201).json(productJson(row, true));
    } catch (failure) {
      productFailure(failure, response, next);
    }
  });
  app.patch('/api/admin/products/:id', (request, response, next) => {
    const id = Number(request.params.id);
    if (!Number.isSafeInteger(id) || id < 1)
      return response.status(400).json({ error: 'ID không hợp lệ.' });
    const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    if (!existing)
      return response.status(404).json({ error: 'Không tìm thấy sản phẩm.' });
    const body = request.body;
    const error = validateProduct(body);
    if (error) return response.status(400).json({ error });
    const mediaIds = extractMediaIds(body);
    for (const mid of mediaIds) {
      const issue = mediaError(mid, id);
      if (issue) return response.status(issue[0]).json({ error: issue[1] });
    }
    const slug =
      body.slug && body.slug.trim() ? body.slug.trim() : existing.slug;
    try {
      db.transaction(() => {
        db.prepare(
          `UPDATE products SET slug = ?, name = ?, name_en = ?, tagline = ?,
          description = ?, desc_en = ?, specs = ?, art = ?, link = ?, price_vnd = ?,
          status = ?, media_id = ?, updated_at = ?, category = ?, out_of_stock = ? WHERE id = ?`,
        ).run(...productValues(body, slug, mediaIds, Date.now(), existing), id);
        db.prepare('DELETE FROM product_images WHERE product_id = ?').run(id);
        db.prepare(
          'UPDATE product_media SET product_id = NULL WHERE product_id = ?',
        ).run(id);
        const insertImage = db.prepare(
          'INSERT INTO product_images (product_id, media_id, sort_order) VALUES (?, ?, ?)',
        );
        const attachMedia = db.prepare(
          'UPDATE product_media SET product_id = ? WHERE id = ?',
        );
        mediaIds.forEach((mid, index) => {
          insertImage.run(id, mid, index);
          attachMedia.run(id, mid);
        });
      })();
      response.json(
        productJson(
          db.prepare(`${productSelect} WHERE p.id = ?`).get(id),
          true,
        ),
      );
    } catch (failure) {
      productFailure(failure, response, next);
    }
  });
  app.delete('/api/admin/products/:id', (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isSafeInteger(id) || id < 1)
      return response.status(400).json({ error: 'ID không hợp lệ.' });
    const deleted = db.prepare('DELETE FROM products WHERE id = ?').run(id);
    if (!deleted.changes)
      return response.status(404).json({ error: 'Không tìm thấy sản phẩm.' });
    response.status(204).end();
  });

  // Quản lý danh mục động
  const adminCategoriesStmt =
    db.prepare(`SELECT c.slug, c.name, c.sort_order AS sortOrder,
    COUNT(p.id) AS productCount
    FROM categories c
    LEFT JOIN products p ON p.category = c.slug
    GROUP BY c.slug
    ORDER BY c.sort_order ASC, c.created_at ASC`);

  app.get('/api/admin/categories', (_request, response) => {
    response.json(adminCategoriesStmt.all());
  });
  app.post('/api/admin/categories', (request, response) => {
    const name =
      typeof request.body?.name === 'string' ? request.body.name.trim() : '';
    if (!name || name.length > 80)
      return response.status(400).json({ error: 'Tên danh mục không hợp lệ.' });
    const rawSlug =
      typeof request.body?.slug === 'string' ? request.body.slug.trim() : '';
    if (rawSlug && (!slugRegex.test(rawSlug) || rawSlug.length > 80))
      return response
        .status(400)
        .json({ error: 'Slug danh mục không hợp lệ.' });
    const slug = rawSlug || uniqueSlug(slugifyVi(name), 'categories');
    const maxOrder =
      db.prepare('SELECT MAX(sort_order) AS maxOrder FROM categories').get()
        .maxOrder ?? 0;
    try {
      db.prepare(
        'INSERT INTO categories (slug, name, sort_order, created_at) VALUES (?, ?, ?, ?)',
      ).run(slug, name, maxOrder + 1, Date.now());
      response
        .status(201)
        .json({ slug, name, sortOrder: maxOrder + 1, productCount: 0 });
    } catch (error) {
      if (error.code === 'SQLITE_CONSTRAINT_PRIMARYKEY')
        return response.status(409).json({ error: 'Danh mục đã tồn tại.' });
      throw error;
    }
  });
  app.put('/api/admin/categories/reorder', (request, response) => {
    const slugs = request.body?.slugs;
    if (
      !Array.isArray(slugs) ||
      !slugs.length ||
      slugs.some((s) => typeof s !== 'string')
    )
      return response
        .status(400)
        .json({ error: 'Thứ tự danh mục không hợp lệ.' });
    db.transaction(() => {
      const update = db.prepare(
        'UPDATE categories SET sort_order = ? WHERE slug = ?',
      );
      slugs.forEach((slug, index) => update.run(index + 1, slug));
    })();
    response.json(adminCategoriesStmt.all());
  });
  app.patch('/api/admin/categories/:slug', (request, response) => {
    const slug = request.params.slug;
    const existing = db
      .prepare('SELECT * FROM categories WHERE slug = ?')
      .get(slug);
    if (!existing)
      return response.status(404).json({ error: 'Không tìm thấy danh mục.' });
    const name =
      request.body?.name !== undefined
        ? typeof request.body.name === 'string'
          ? request.body.name.trim()
          : ''
        : existing.name;
    if (!name || name.length > 80)
      return response.status(400).json({ error: 'Tên danh mục không hợp lệ.' });
    const sortOrder =
      request.body?.sortOrder !== undefined
        ? Number(request.body.sortOrder)
        : existing.sort_order;
    if (!Number.isSafeInteger(sortOrder) || sortOrder < 0)
      return response.status(400).json({ error: 'Thứ tự không hợp lệ.' });
    db.prepare(
      'UPDATE categories SET name = ?, sort_order = ? WHERE slug = ?',
    ).run(name, sortOrder, slug);
    const updated = adminCategoriesStmt
      .all()
      .find((item) => item.slug === slug);
    response.json(updated);
  });
  app.delete('/api/admin/categories/:slug', (request, response) => {
    const slug = request.params.slug;
    const existing = db
      .prepare('SELECT 1 FROM categories WHERE slug = ?')
      .get(slug);
    if (!existing)
      return response.status(404).json({ error: 'Không tìm thấy danh mục.' });
    const productCount = db
      .prepare('SELECT COUNT(*) AS count FROM products WHERE category = ?')
      .get(slug).count;
    if (productCount > 0 && request.query.force !== '1')
      return response.status(409).json({
        error: `Danh mục đang có ${productCount} sản phẩm. Xác nhận xóa sẽ chuyển các sản phẩm này về "Chưa phân loại".`,
        productCount,
        requiresConfirm: true,
      });
    db.transaction(() => {
      db.prepare("UPDATE products SET category = '' WHERE category = ?").run(
        slug,
      );
      db.prepare('DELETE FROM categories WHERE slug = ?').run(slug);
    })();
    response.status(204).end();
  });

  // Quản lý 3 ảnh nổi bật Hero
  app.get('/api/admin/hero-banners', (_request, response) => {
    response.json(heroBannerList());
  });
  app.put('/api/admin/hero-banners', (request, response) => {
    const slots = request.body?.slots;
    if (!Array.isArray(slots) || !slots.length || slots.length > 3)
      return response
        .status(400)
        .json({ error: 'Danh sách ảnh Hero không hợp lệ.' });
    for (const item of slots) {
      if (
        !item ||
        !Number.isSafeInteger(item.slot) ||
        item.slot < 1 ||
        item.slot > 3
      )
        return response
          .status(400)
          .json({ error: 'Vị trí ảnh Hero không hợp lệ.' });
      if (
        item.mediaId !== null &&
        item.mediaId !== undefined &&
        (typeof item.mediaId !== 'string' || !uuidRegex.test(item.mediaId))
      )
        return response
          .status(400)
          .json({ error: 'Mã ảnh Hero không hợp lệ.' });
      if (
        item.alt !== undefined &&
        (typeof item.alt !== 'string' || item.alt.length > 200)
      )
        return response
          .status(400)
          .json({ error: 'Mô tả ảnh Hero không hợp lệ.' });
      if (item.mediaId) {
        const media = db
          .prepare('SELECT kind, product_id FROM product_media WHERE id = ?')
          .get(item.mediaId);
        if (!media)
          return response.status(404).json({ error: 'Không tìm thấy ảnh.' });
        if (media.kind !== 'image')
          return response.status(400).json({ error: 'Chỉ chọn được ảnh.' });
        if (media.product_id !== null)
          return response
            .status(409)
            .json({ error: 'Ảnh đang thuộc sản phẩm khác.' });
      }
    }
    db.transaction(() => {
      const now = Date.now();
      const update = db.prepare(
        'UPDATE hero_banners SET media_id = ?, alt = COALESCE(?, alt), updated_at = ? WHERE slot = ?',
      );
      for (const item of slots)
        update.run(
          item.mediaId ?? null,
          item.alt !== undefined ? item.alt.trim() : null,
          now,
          item.slot,
        );
    })();
    response.json(heroBannerList());
  });

  // Quản lý cài đặt cửa hàng & đổi mật khẩu quản trị
  app.get('/api/admin/settings', (_request, response) => {
    response.json(siteSettingsJson());
  });
  app.put('/api/admin/settings', (request, response) => {
    const body = request.body;
    if (!body || typeof body !== 'object' || Array.isArray(body))
      return response
        .status(400)
        .json({ error: 'Dữ liệu cài đặt không hợp lệ.' });
    const updates = [];
    for (const [dbKey, apiKey, maxLen] of settingMap) {
      if (body[apiKey] === undefined) continue;
      if (typeof body[apiKey] !== 'string')
        return response
          .status(400)
          .json({ error: `Trường ${apiKey} không hợp lệ.` });
      const value = body[apiKey].trim();
      if (value.length > maxLen)
        return response
          .status(400)
          .json({ error: `Trường ${apiKey} quá dài.` });
      if (apiKey.endsWith('Url') && value) {
        try {
          const parsed = new URL(value);
          if (
            parsed.protocol !== 'https:' ||
            !parsed.hostname ||
            parsed.username ||
            parsed.password
          )
            return response.status(400).json({
              error: 'Liên kết mạng xã hội phải bắt đầu bằng https://.',
            });
        } catch {
          return response
            .status(400)
            .json({ error: 'Liên kết mạng xã hội không hợp lệ.' });
        }
      }
      if (Object.hasOwn(DEFAULT_THEME, apiKey)) {
        if (value && !hexColorRegex.test(value))
          return response.status(400).json({
            error: 'Mã màu giao diện phải đúng định dạng Hex (#RRGGBB).',
          });
        updates.push([dbKey, value ? value.toLowerCase() : '']);
        continue;
      }
      if (apiKey === 'defaultShippingVnd' || apiKey === 'freeShipMinVnd') {
        const limit =
          apiKey === 'defaultShippingVnd' ? 50_000_000 : 500_000_000;
        if (value !== '') {
          const parsed = parseOptionalVnd(value, limit);
          if (parsed === null)
            return response.status(400).json({
              error:
                apiKey === 'defaultShippingVnd'
                  ? 'Phí ship mặc định phải là số nguyên VND từ 0 đến 50.000.000.'
                  : 'Ngưỡng miễn phí ship phải là số nguyên VND từ 0 đến 500.000.000.',
            });
          updates.push([dbKey, String(parsed)]);
        } else {
          updates.push([dbKey, '']);
        }
        continue;
      }
      if (apiKey === 'aboutMediaId' && value) {
        if (!uuidRegex.test(value))
          return response
            .status(400)
            .json({ error: 'Mã ảnh Về shop không hợp lệ.' });
        const media = db
          .prepare('SELECT kind, product_id FROM product_media WHERE id = ?')
          .get(value);
        if (!media)
          return response.status(404).json({ error: 'Không tìm thấy ảnh.' });
        if (media.kind !== 'image')
          return response.status(400).json({ error: 'Chỉ chọn được ảnh.' });
        if (media.product_id !== null)
          return response
            .status(409)
            .json({ error: 'Ảnh đang thuộc sản phẩm khác.' });
      }
      updates.push([dbKey, value]);
    }
    if (body.faq !== undefined) {
      if (
        !Array.isArray(body.faq) ||
        body.faq.length > 10 ||
        body.faq.some(
          (item) =>
            !item ||
            typeof item.q !== 'string' ||
            typeof item.a !== 'string' ||
            !item.q.trim() ||
            !item.a.trim() ||
            item.q.length > 240 ||
            item.a.length > 1000,
        )
      )
        return response
          .status(400)
          .json({ error: 'Danh sách câu hỏi thường gặp không hợp lệ.' });
      updates.push([
        'faq_json',
        JSON.stringify(
          body.faq.map((item) => ({ q: item.q.trim(), a: item.a.trim() })),
        ),
      ]);
    }
    if (!updates.length)
      return response
        .status(400)
        .json({ error: 'Không có thay đổi nào để lưu.' });
    db.transaction(() => {
      const now = Date.now();
      const upsert = db.prepare(
        `INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      );
      for (const [key, value] of updates) upsert.run(key, value, now);
      audit.run(request.user.id, 'settings.update', 'site_settings', now);
    })();
    response.json(siteSettingsJson());
  });

  app.post('/api/admin/password', async (request, response, next) => {
    try {
      const { currentPassword, newPassword } = request.body ?? {};
      if (
        typeof currentPassword !== 'string' ||
        typeof newPassword !== 'string'
      )
        return response.status(400).json({
          error: 'Vui lòng nhập đầy đủ mật khẩu hiện tại và mật khẩu mới.',
        });
      const user = db
        .prepare('SELECT id, password_hash FROM users WHERE id = ?')
        .get(request.user.id);
      if (!user || !(await verifyPassword(currentPassword, user.password_hash)))
        return response
          .status(400)
          .json({ error: 'Mật khẩu hiện tại không đúng.' });
      const nextHash = await hashPassword(newPassword);
      const token = db.transaction(() => {
        if (getSessionUser(db, request.sessionToken)?.role !== 'admin')
          return null;
        const changed = db
          .prepare(
            'UPDATE users SET password_hash = ? WHERE id = ? AND password_hash = ?',
          )
          .run(nextHash, user.id, user.password_hash);
        if (!changed.changes) return null;
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
        audit.run(user.id, 'auth.password.change', user.id, Date.now());
        return createSession(db, user.id);
      })();
      if (!token) return response.status(401).json({ error: 'Cần đăng nhập.' });
      response.cookie(COOKIE_NAME, token, sessionCookie(token, secureCookies));
      response.json({ ok: true });
    } catch (error) {
      if (error.message === 'Mật khẩu cần từ 12 đến 1024 ký tự.')
        return response.status(400).json({ error: error.message });
      next(error);
    }
  });

  app.delete('/api/admin/media/:id', (request, response, next) => {
    const id = request.params.id;
    if (!uuidRegex.test(id))
      return response.status(400).json({ error: 'Ảnh không hợp lệ.' });
    const media = db
      .prepare(
        'SELECT stored_name, product_id, uploaded_by FROM product_media WHERE id = ?',
      )
      .get(id);
    if (!media)
      return response.status(404).json({ error: 'Không tìm thấy ảnh.' });
    const usedInHero = Boolean(
      db.prepare('SELECT 1 FROM hero_banners WHERE media_id = ?').get(id),
    );
    const usedInAbout = Boolean(
      db
        .prepare(
          "SELECT 1 FROM site_settings WHERE key = 'about_media_id' AND value = ?",
        )
        .get(id),
    );
    if (
      media.product_id !== null ||
      usedInHero ||
      usedInAbout ||
      media.uploaded_by !== request.user.id
    )
      return response
        .status(409)
        .json({ error: 'Không thể xóa ảnh đang sử dụng.' });
    try {
      db.transaction(() => {
        const deleted = db
          .prepare(
            'DELETE FROM product_media WHERE id = ? AND product_id IS NULL AND uploaded_by = ?',
          )
          .run(id, request.user.id);
        if (!deleted.changes) throw new Error('Ảnh đã thay đổi trạng thái.');
        try {
          unlinkSync(join(mediaDir, media.stored_name));
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      })();
      response.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  app.post(
    '/api/admin/media',
    upload.single('file'),
    async (request, response, next) => {
      let path;
      let created = false;
      try {
        const file = request.file;
        if (
          !file ||
          !UPLOAD_TYPES.has(file.mimetype) ||
          file.mimetype !== mimeFromBuffer(file.buffer)
        ) {
          return response
            .status(400)
            .json({ error: 'Chỉ nhận JPEG, PNG, WebP hoặc MP4 hợp lệ.' });
        }
        if (file.mimetype === 'video/mp4')
          return response
            .status(400)
            .json({ error: 'Chưa hỗ trợ kiểm tra và xử lý video an toàn.' });
        const isHero = request.query.purpose === 'hero';
        let bytes;
        let width = 800;
        let height = 800;
        try {
          const pipeline = sharp(file.buffer, {
            limitInputPixels: 40_000_000,
          }).rotate();
          if (isHero) {
            const out = await pipeline
              .resize(1400, 1400, { fit: 'inside', withoutEnlargement: true })
              .webp({ quality: 88 })
              .toBuffer({ resolveWithObject: true });
            bytes = out.data;
            width = out.info.width;
            height = out.info.height;
          } else {
            bytes = await pipeline
              .resize(800, 800, { fit: 'cover', position: 'attention' })
              .webp({ quality: 85 })
              .toBuffer();
          }
        } catch {
          return response
            .status(400)
            .json({ error: 'Ảnh lỗi hoặc kích thước không hợp lệ.' });
        }
        const id = randomUUID();
        const storedName = `${id}.webp`;
        await mkdir(mediaDir, { recursive: true });
        path = join(mediaDir, storedName);
        const handle = await open(path, 'wx');
        created = true;
        try {
          await handle.writeFile(bytes);
        } finally {
          await handle.close();
        }
        db.prepare(
          `INSERT INTO product_media
        (id, product_id, uploaded_by, stored_name, kind, mime_type, file_size, created_at)
        VALUES (?, NULL, ?, ?, 'image', 'image/webp', ?, ?)`,
        ).run(id, request.user.id, storedName, bytes.length, Date.now());
        response
          .status(201)
          .json({ id, url: `/media/${storedName}`, width, height });
      } catch (error) {
        if (created) await unlink(path).catch(() => {});
        next(error);
      }
    },
  );

  app.use(
    '/media',
    express.static(resolve(mediaDir), {
      fallthrough: false,
      immutable: true,
      maxAge: '1y',
    }),
  );
  app.get(['/admin/login', '/admin/login.html'], (_request, response) =>
    response.sendFile(join(root, 'admin', 'login.html')),
  );
  for (const asset of ['admin.css', 'login.js']) {
    app.get(`/admin/${asset}`, (_request, response) =>
      response.sendFile(join(root, 'admin', asset)),
    );
  }
  app.use('/admin', (request, response, next) => {
    if (!request.user) return response.redirect('/admin/login');
    if (request.user.role !== 'admin')
      return response.status(403).send('Không có quyền quản trị.');
    next();
  });
  app.get('/admin', (request, response, next) =>
    request.path === '/admin' ? response.redirect('/admin/') : next(),
  );
  app.get(['/admin/', '/admin/index.html'], (_request, response) =>
    response.sendFile(join(root, 'admin', 'index.html')),
  );
  for (const asset of ['logout.js', 'products.js', 'orders.js', 'cms.js'])
    app.get(`/admin/${asset}`, (_request, response) =>
      response.sendFile(join(root, 'admin', asset)),
    );
  app.get(['/', '/index.html'], (_request, response) =>
    response.sendFile(join(root, 'index.html')),
  );
  app.get('/favicon.svg', (_request, response) =>
    response.sendFile(join(root, 'favicon.svg')),
  );
  app.get('/favicon.ico', (_request, response) =>
    response.sendFile(join(root, 'img', 'logo-tiem-ca-heo.png')),
  );
  app.get('/css/styles.css', (_request, response) =>
    response.sendFile(join(root, 'css', 'styles.css')),
  );
  for (const script of [
    'art.js',
    'capability.js',
    'app.js',
    'shop.js',
    'three-scene.js',
  ]) {
    app.get(`/js/${script}`, (_request, response) =>
      response.sendFile(join(root, 'js', script)),
    );
  }
  for (const folder of ['img', 'fonts']) {
    app.use(
      `/${folder}`,
      express.static(join(root, folder), {
        fallthrough: false,
        dotfiles: 'deny',
      }),
    );
  }
  app.use((error, _request, response, _next) => {
    if (error instanceof multer.MulterError)
      return response
        .status(413)
        .json({ error: 'Tệp vượt giới hạn 10 MB hoặc quá nhiều tệp.' });
    if (error.status === 404)
      return response.status(404).send('Không tìm thấy.');
    if (error.status >= 400 && error.status < 500)
      return response
        .status(error.status)
        .json({ error: 'Yêu cầu không hợp lệ.' });
    console.error(error);
    response.status(500).json({ error: 'Lỗi máy chủ.' });
  });
  return app;
}
