import Database from 'better-sqlite3';
import { closeSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { runInNewContext } from 'node:vm';

const source = readFileSync(
  new URL('../js/products.js', import.meta.url),
  'utf8',
);
const seedProducts = runInNewContext(
  `${source}\nPRODUCTS`,
  Object.create(null),
  {
    timeout: 1000,
  },
);

export function openDatabase(filename) {
  if (filename !== ':memory:') {
    mkdirSync(dirname(filename), { recursive: true, mode: 0o700 });
    closeSync(openSync(filename, 'a', 0o600));
  }
  const db = new Database(filename);
  try {
    db.pragma('trusted_schema = OFF');
    db.pragma('foreign_keys = ON');
    db.pragma('journal_mode = WAL');
    db.pragma('busy_timeout = 5000');
    db.exec(
      'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)',
    );
    const version =
      db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get()
        .version ?? 0;
    if (version > 6)
      throw new Error(
        'Cơ sở dữ liệu dùng migration mới hơn phiên bản ứng dụng.',
      );
    if (version < 1) {
      db.transaction(() => {
        db.exec(`
          CREATE TABLE users (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL UNIQUE COLLATE NOCASE,
            password_hash TEXT NOT NULL,
            role TEXT NOT NULL CHECK (role IN ('admin', 'customer')),
            created_at INTEGER NOT NULL
          );
          CREATE TABLE sessions (
            token_hash TEXT PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            expires_at INTEGER NOT NULL,
            created_at INTEGER NOT NULL
          );
          CREATE INDEX sessions_user_id_idx ON sessions(user_id);
          CREATE INDEX sessions_expires_at_idx ON sessions(expires_at);
          CREATE TABLE products (
            id INTEGER PRIMARY KEY,
            slug TEXT NOT NULL UNIQUE,
            name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
            tagline TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 3000),
            price_vnd INTEGER NOT NULL CHECK (price_vnd > 0),
            ship_fee_vnd INTEGER NOT NULL CHECK (ship_fee_vnd >= 0),
            stock_on_hand INTEGER NOT NULL DEFAULT 0 CHECK (stock_on_hand >= 0),
            stock_reserved INTEGER NOT NULL DEFAULT 0 CHECK (stock_reserved >= 0 AND stock_reserved <= stock_on_hand),
            status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          );
          CREATE TABLE product_media (
            id TEXT PRIMARY KEY,
            product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
            uploaded_by TEXT NOT NULL REFERENCES users(id),
            stored_name TEXT NOT NULL UNIQUE,
            kind TEXT NOT NULL CHECK (kind IN ('image', 'video')),
            mime_type TEXT NOT NULL CHECK (mime_type IN ('image/webp', 'video/mp4')),
            file_size INTEGER NOT NULL CHECK (file_size > 0),
            duration_ms INTEGER,
            created_at INTEGER NOT NULL
          );
          CREATE INDEX product_media_product_id_idx ON product_media(product_id);
          CREATE TABLE orders (
            id TEXT PRIMARY KEY,
            order_code TEXT NOT NULL UNIQUE,
            access_token_hash TEXT NOT NULL UNIQUE,
            user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
            status TEXT NOT NULL CHECK (status IN ('PENDING_PAYMENT', 'PAID', 'EXPIRED', 'CANCELLED')),
            buyer_name TEXT NOT NULL,
            buyer_phone TEXT NOT NULL,
            buyer_email TEXT,
            delivery_address TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT '',
            subtotal_vnd INTEGER NOT NULL CHECK (subtotal_vnd >= 0),
            shipping_vnd INTEGER NOT NULL CHECK (shipping_vnd >= 0),
            total_vnd INTEGER NOT NULL CHECK (total_vnd = subtotal_vnd + shipping_vnd),
            expires_at INTEGER NOT NULL,
            paid_at INTEGER,
            created_at INTEGER NOT NULL
          );
          CREATE INDEX orders_user_id_idx ON orders(user_id);
          CREATE INDEX orders_status_expires_idx ON orders(status, expires_at);
          CREATE TABLE order_items (
            id INTEGER PRIMARY KEY,
            order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
            product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
            product_name TEXT NOT NULL,
            unit_price_vnd INTEGER NOT NULL CHECK (unit_price_vnd > 0),
            shipping_vnd INTEGER NOT NULL CHECK (shipping_vnd >= 0),
            quantity INTEGER NOT NULL CHECK (quantity > 0)
          );
          CREATE INDEX order_items_order_id_idx ON order_items(order_id);
          CREATE TABLE payments (
            id TEXT PRIMARY KEY,
            order_id TEXT NOT NULL REFERENCES orders(id),
            provider TEXT NOT NULL,
            transaction_id TEXT NOT NULL,
            amount_vnd INTEGER NOT NULL CHECK (amount_vnd > 0),
            created_at INTEGER NOT NULL,
            UNIQUE (provider, transaction_id)
          );
          CREATE INDEX payments_order_id_idx ON payments(order_id);
          CREATE TABLE notification_logs (
            id TEXT PRIMARY KEY,
            order_id TEXT NOT NULL REFERENCES orders(id),
            channel TEXT NOT NULL,
            recipient TEXT NOT NULL,
            status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed')),
            error_message TEXT,
            attempts INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          );
          CREATE TABLE outbox (
            id TEXT PRIMARY KEY,
            order_id TEXT NOT NULL REFERENCES orders(id),
            kind TEXT NOT NULL,
            payload TEXT NOT NULL,
            attempts INTEGER NOT NULL DEFAULT 0,
            due_at INTEGER NOT NULL
          );
          CREATE TABLE audit_log (
            id INTEGER PRIMARY KEY,
            actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
            action TEXT NOT NULL,
            subject TEXT NOT NULL,
            detail TEXT NOT NULL DEFAULT '',
            created_at INTEGER NOT NULL
          );
          CREATE TABLE idempotency_keys (
            key TEXT PRIMARY KEY,
            request_hash TEXT NOT NULL,
            order_id TEXT NOT NULL REFERENCES orders(id),
            created_at INTEGER NOT NULL
          );
        `);
        db.prepare('INSERT INTO schema_migrations (version) VALUES (1)').run();
      })();
    }
    if (version < 2) {
      db.transaction(() => {
        db.exec(`
          ALTER TABLE products ADD COLUMN name_en TEXT NOT NULL DEFAULT '';
          ALTER TABLE products ADD COLUMN desc_en TEXT NOT NULL DEFAULT '';
          ALTER TABLE products ADD COLUMN specs TEXT NOT NULL DEFAULT '[]';
          ALTER TABLE products ADD COLUMN art TEXT NOT NULL DEFAULT '';
          ALTER TABLE products ADD COLUMN link TEXT NOT NULL DEFAULT '';
          ALTER TABLE products ADD COLUMN media_id TEXT REFERENCES product_media(id) ON DELETE SET NULL;
        `);
        if (!db.prepare('SELECT 1 FROM products LIMIT 1').get()) {
          const products = seedProducts;
          const insert = db.prepare(`INSERT INTO products
            (slug, name, name_en, tagline, description, desc_en, specs, art, link,
             price_vnd, ship_fee_vnd, status, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'published', ?, ?)`);
          const now = Date.now();
          for (const item of products)
            insert.run(
              item.id,
              item.nameVi,
              item.nameEn,
              item.taglineVi,
              item.descVi,
              item.descEn,
              JSON.stringify(item.specs ?? []),
              item.art,
              item.link,
              Number(item.price.replace(/\D/g, '')),
              now,
              now,
            );
        }
        db.prepare('INSERT INTO schema_migrations (version) VALUES (2)').run();
      })();
    }
    if (version < 3) {
      db.pragma('foreign_keys = OFF');
      try {
        db.transaction(() => {
          db.exec(`
            ALTER TABLE products ADD COLUMN category TEXT NOT NULL DEFAULT ''
              CHECK (category IN ('', 'postcard', 'lot-ly', 'stickers', 'phu-kien'));
            CREATE TABLE orders_new (
              id TEXT PRIMARY KEY,
              order_code TEXT NOT NULL UNIQUE,
              access_token_hash TEXT NOT NULL UNIQUE,
              user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
              status TEXT NOT NULL CHECK (status IN ('PENDING_PAYMENT', 'PAID', 'EXPIRED', 'CANCELLED', 'PENDING_CONFIRMATION', 'CONFIRMED', 'COMPLETED')),
              buyer_name TEXT NOT NULL,
              buyer_phone TEXT NOT NULL,
              buyer_email TEXT,
              delivery_address TEXT NOT NULL,
              note TEXT NOT NULL DEFAULT '',
              subtotal_vnd INTEGER NOT NULL CHECK (subtotal_vnd >= 0),
              shipping_vnd INTEGER CHECK (shipping_vnd >= 0),
              total_vnd INTEGER CHECK (total_vnd = subtotal_vnd + shipping_vnd),
              expires_at INTEGER,
              paid_at INTEGER,
              created_at INTEGER NOT NULL,
              CHECK (status NOT IN ('PENDING_CONFIRMATION', 'CONFIRMED', 'COMPLETED') OR
                (shipping_vnd IS NULL AND total_vnd IS NULL AND expires_at IS NULL)),
              CHECK (status IN ('PENDING_CONFIRMATION', 'CONFIRMED', 'COMPLETED') OR
                (shipping_vnd IS NOT NULL AND total_vnd IS NOT NULL AND expires_at IS NOT NULL))
            );
            INSERT INTO orders_new SELECT * FROM orders;
            DROP TABLE orders;
            ALTER TABLE orders_new RENAME TO orders;
            CREATE INDEX orders_user_id_idx ON orders(user_id);
            CREATE INDEX orders_status_expires_idx ON orders(status, expires_at);
            CREATE TABLE order_items_new (
              id INTEGER PRIMARY KEY,
              order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
              product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
              product_name TEXT NOT NULL,
              unit_price_vnd INTEGER NOT NULL CHECK (unit_price_vnd > 0),
              shipping_vnd INTEGER CHECK (shipping_vnd >= 0),
              quantity INTEGER NOT NULL CHECK (quantity > 0)
            );
            INSERT INTO order_items_new SELECT * FROM order_items;
            DROP TABLE order_items;
            ALTER TABLE order_items_new RENAME TO order_items;
            CREATE INDEX order_items_order_id_idx ON order_items(order_id);
          `);
          if (version === 0) {
            const classify = db.prepare(
              'UPDATE products SET category = ? WHERE slug = ?',
            );
            for (const item of seedProducts)
              if (item.category) classify.run(item.category, item.id);
          }
          if (db.pragma('foreign_key_check').length)
            throw new Error('Migration làm hỏng khóa ngoại.');
          db.prepare(
            'INSERT INTO schema_migrations (version) VALUES (3)',
          ).run();
        })();
      } finally {
        db.pragma('foreign_keys = ON');
      }
    }
    if (version < 4) {
      db.pragma('foreign_keys = OFF');
      try {
        db.transaction(() => {
          const now = Date.now();
          const hasTable = (name) =>
            Boolean(
              db
                .prepare(
                  "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
                )
                .get(name),
            );
          const prodCols = new Set(
            db.pragma('table_info(products)').map((column) => column.name),
          );
          const hasProductMedia = hasTable('product_media');

          db.exec(`
            CREATE TABLE categories (
              slug TEXT PRIMARY KEY,
              name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
              sort_order INTEGER NOT NULL DEFAULT 0,
              created_at INTEGER NOT NULL
            );
            CREATE TABLE products_v4 (
              id INTEGER PRIMARY KEY,
              slug TEXT NOT NULL UNIQUE,
              name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
              tagline TEXT NOT NULL DEFAULT '',
              description TEXT NOT NULL CHECK (length(description) BETWEEN 1 AND 3000),
              price_vnd INTEGER NOT NULL CHECK (price_vnd > 0),
              ship_fee_vnd INTEGER NOT NULL CHECK (ship_fee_vnd >= 0),
              stock_on_hand INTEGER NOT NULL DEFAULT 0 CHECK (stock_on_hand >= 0),
              stock_reserved INTEGER NOT NULL DEFAULT 0 CHECK (stock_reserved >= 0 AND stock_reserved <= stock_on_hand),
              status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
              created_at INTEGER NOT NULL,
              updated_at INTEGER NOT NULL,
              name_en TEXT NOT NULL DEFAULT '',
              desc_en TEXT NOT NULL DEFAULT '',
              specs TEXT NOT NULL DEFAULT '[]',
              art TEXT NOT NULL DEFAULT '',
              link TEXT NOT NULL DEFAULT '',
              media_id TEXT REFERENCES product_media(id) ON DELETE SET NULL,
              category TEXT NOT NULL DEFAULT ''
            );
          `);
          const colSpec = [
            ['id', 'id'],
            ['slug', "COALESCE(slug, 'san-pham-' || id)"],
            ['name', "'Sản phẩm'"],
            ['tagline', "''"],
            ['description', "'Đang cập nhật'"],
            ['price_vnd', '1'],
            ['ship_fee_vnd', '0'],
            ['stock_on_hand', '0'],
            ['stock_reserved', '0'],
            ['status', "'draft'"],
            ['created_at', String(now)],
            ['updated_at', String(now)],
            ['name_en', "''"],
            ['desc_en', "''"],
            ['specs', "'[]'"],
            ['art', "''"],
            ['link', "''"],
            ['media_id', 'NULL'],
            ['category', "''"],
          ];
          const targetCols = colSpec.map(([name]) => name).join(', ');
          const selectCols = colSpec
            .map(([name, fallback]) => (prodCols.has(name) ? name : fallback))
            .join(', ');
          db.exec(`
            INSERT INTO products_v4 (${targetCols})
            SELECT ${selectCols} FROM products;
            DROP TABLE products;
            ALTER TABLE products_v4 RENAME TO products;

            CREATE TABLE product_images (
              product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
              media_id TEXT NOT NULL REFERENCES product_media(id) ON DELETE CASCADE,
              sort_order INTEGER NOT NULL DEFAULT 0,
              PRIMARY KEY (product_id, media_id)
            );
            CREATE INDEX product_images_product_sort_idx
              ON product_images(product_id, sort_order);

            CREATE TABLE hero_banners (
              slot INTEGER PRIMARY KEY CHECK (slot BETWEEN 1 AND 3),
              media_id TEXT REFERENCES product_media(id) ON DELETE SET NULL,
              default_url TEXT NOT NULL,
              alt TEXT NOT NULL DEFAULT '',
              updated_at INTEGER NOT NULL
            );

            CREATE TABLE orders_v4 (
              id TEXT PRIMARY KEY,
              order_code TEXT NOT NULL UNIQUE,
              access_token_hash TEXT NOT NULL UNIQUE,
              user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
              status TEXT NOT NULL CHECK (status IN ('PENDING_PAYMENT', 'PAID', 'EXPIRED', 'CANCELLED', 'PENDING_CONFIRMATION', 'CONFIRMED', 'SHIPPING', 'COMPLETED')),
              buyer_name TEXT NOT NULL,
              buyer_phone TEXT NOT NULL,
              buyer_email TEXT,
              delivery_address TEXT NOT NULL,
              note TEXT NOT NULL DEFAULT '',
              subtotal_vnd INTEGER NOT NULL CHECK (subtotal_vnd >= 0),
              shipping_vnd INTEGER CHECK (shipping_vnd >= 0),
              total_vnd INTEGER CHECK (total_vnd = subtotal_vnd + shipping_vnd),
              expires_at INTEGER,
              paid_at INTEGER,
              created_at INTEGER NOT NULL,
              CHECK (status NOT IN ('PENDING_CONFIRMATION', 'CONFIRMED', 'SHIPPING', 'COMPLETED') OR
                (shipping_vnd IS NULL AND total_vnd IS NULL AND expires_at IS NULL)),
              CHECK (status IN ('PENDING_CONFIRMATION', 'CONFIRMED', 'SHIPPING', 'COMPLETED', 'CANCELLED') OR
                (shipping_vnd IS NOT NULL AND total_vnd IS NOT NULL AND expires_at IS NOT NULL))
            );
            INSERT INTO orders_v4 SELECT * FROM orders;
            DROP TABLE orders;
            ALTER TABLE orders_v4 RENAME TO orders;
            CREATE INDEX orders_user_id_idx ON orders(user_id);
            CREATE INDEX orders_status_expires_idx ON orders(status, expires_at);
          `);
          if (hasProductMedia) {
            db.exec(`
              INSERT OR IGNORE INTO product_images (product_id, media_id, sort_order)
              SELECT id, media_id, 0 FROM products WHERE media_id IS NOT NULL;
            `);
          }
          const insertCategory = db.prepare(
            'INSERT INTO categories (slug, name, sort_order, created_at) VALUES (?, ?, ?, ?)',
          );
          for (const [slug, name, order] of [
            ['postcard', 'Postcard', 1],
            ['lot-ly', 'Lót ly', 2],
            ['stickers', 'Stickers', 3],
            ['phu-kien', 'Phụ kiện', 4],
          ])
            insertCategory.run(slug, name, order, now);

          const insertHero = db.prepare(
            'INSERT INTO hero_banners (slot, media_id, default_url, alt, updated_at) VALUES (?, NULL, ?, ?, ?)',
          );
          for (const [slot, url, alt] of [
            [1, 'img/thiep-cap-doi-noel.jpg', 'Thiệp Cặp Đôi Giáng Sinh'],
            [2, 'img/thiep-cun-hop-qua.jpg', 'Thiệp Cún Giáng Sinh An Lành'],
            [3, 'img/thiep-anh-em-cot-cheo.jpg', 'Thiệp Cụng Ly Giáng Sinh'],
          ])
            insertHero.run(slot, url, alt, now);

          if (db.pragma('foreign_key_check').length)
            throw new Error('Migration v4 làm hỏng khóa ngoại.');
          db.prepare(
            'INSERT INTO schema_migrations (version) VALUES (4)',
          ).run();
        })();
      } finally {
        db.pragma('foreign_keys = ON');
      }
    }
    if (version < 5) {
      db.transaction(() => {
        const now = Date.now();
        db.exec(`
          CREATE TABLE site_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL DEFAULT '',
            updated_at INTEGER NOT NULL
          );
        `);
        const insertSetting = db.prepare(
          'INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)',
        );
        for (const [key, value] of [
          ['shop_name', 'Tiệm Cá Heo✨'],
          ['hero_title', 'Tiệm Cá Heo xin chào!'],
          [
            'hero_subtitle',
            'Chào mừng bạn ghé thăm cửa hàng. Hãy thêm vào giỏ hàng nếu đã chọn được sản phẩm ưng ý nhaaa ♡',
          ],
          ['contact_facebook_name', 'Kim Diệu'],
          ['contact_facebook_url', ''],
          ['contact_instagram_name', 'dolphin.printies'],
          [
            'contact_instagram_url',
            'https://www.instagram.com/dolphin.printies/',
          ],
          ['contact_phone', '0396.383.900'],
        ])
          insertSetting.run(key, value, now);
        db.prepare('INSERT INTO schema_migrations (version) VALUES (5)').run();
      })();
    }
    if (version < 6) {
      db.pragma('foreign_keys = OFF');
      try {
        db.transaction(() => {
          const now = Date.now();
          const prodCols = new Set(
            db.pragma('table_info(products)').map((column) => column.name),
          );
          if (!prodCols.has('out_of_stock')) {
            db.exec(
              'ALTER TABLE products ADD COLUMN out_of_stock INTEGER NOT NULL DEFAULT 0 CHECK (out_of_stock IN (0, 1));',
            );
          }

          db.exec(`
            CREATE TABLE orders_v6 (
              id TEXT PRIMARY KEY,
              order_code TEXT NOT NULL UNIQUE,
              access_token_hash TEXT NOT NULL UNIQUE,
              user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
              status TEXT NOT NULL CHECK (status IN ('PENDING_PAYMENT', 'PAID', 'EXPIRED', 'CANCELLED', 'PENDING_CONFIRMATION', 'CONFIRMED', 'SHIPPING', 'COMPLETED')),
              buyer_name TEXT NOT NULL,
              buyer_phone TEXT NOT NULL,
              buyer_email TEXT,
              delivery_address TEXT NOT NULL,
              note TEXT NOT NULL DEFAULT '',
              subtotal_vnd INTEGER NOT NULL CHECK (subtotal_vnd >= 0),
              shipping_vnd INTEGER CHECK (shipping_vnd >= 0),
              total_vnd INTEGER CHECK (total_vnd = subtotal_vnd + shipping_vnd),
              expires_at INTEGER,
              paid_at INTEGER,
              created_at INTEGER NOT NULL,
              CHECK ((shipping_vnd IS NULL AND total_vnd IS NULL) OR
                (shipping_vnd IS NOT NULL AND total_vnd = subtotal_vnd + shipping_vnd)),
              CHECK (status NOT IN ('PENDING_PAYMENT', 'PAID', 'EXPIRED') OR
                (shipping_vnd IS NOT NULL AND total_vnd IS NOT NULL AND expires_at IS NOT NULL))
            );
            INSERT INTO orders_v6 SELECT * FROM orders;
            DROP TABLE orders;
            ALTER TABLE orders_v6 RENAME TO orders;
            CREATE INDEX orders_user_id_idx ON orders(user_id);
            CREATE INDEX orders_status_expires_idx ON orders(status, expires_at);
          `);

          const defaultFaq = JSON.stringify([
            {
              q: 'Tôi mua bằng cách nào?',
              a: 'Thêm sản phẩm vào giỏ hàng và chọn thanh toán -> nhập thông tin và hoàn thành đơn hàng',
            },
            {
              q: 'Hình in có giống hình trên web không?',
              a: 'Các sản phẩm khi giao đến sẽ đảm bảo giống như mẫu trên web.',
            },
            {
              q: 'Các sản phẩm được in trên chất liệu gì?',
              a: 'Giấy mỹ thuật, decal, gốm và nhiều chất liệu khác tùy vào từng sản phẩm',
            },
          ]);
          const seedSetting = db.prepare(
            'INSERT OR IGNORE INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)',
          );
          for (const [key, value] of [
            ['about_title', 'Về Tiệm Cá Heo✨'],
            [
              'about_body',
              'Tiệm Cá Heo là một cửa hàng nhỏ bán các sản phẩm quà tặng dễ thương. Được vẽ tay độc quyền với những hình ảnh minh họa ngộ nghĩnh và ý nghĩa ✨',
            ],
            ['about_media_id', ''],
            ['faq_json', defaultFaq],
            [
              'marquee_text',
              'Vẽ tay độc quyền · Quà tặng dễ thương · Đóng gói cẩn thận · Tiệm Cá Heo ✨ · Giao hàng toàn quốc',
            ],
          ])
            seedSetting.run(key, value, now);

          if (db.pragma('foreign_key_check').length)
            throw new Error('Migration v6 làm hỏng khóa ngoại.');
          db.prepare(
            'INSERT INTO schema_migrations (version) VALUES (6)',
          ).run();
        })();
      } finally {
        db.pragma('foreign_keys = ON');
      }
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
