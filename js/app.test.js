import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { Window } from 'happy-dom';
import { describe, expect, it, vi } from 'vitest';

const source = (name) =>
  readFileSync(resolve(import.meta.dirname, name), 'utf8');
const product = (id, name, category = 'postcard') => ({
  id: `san-pham-${id}`,
  dbId: id,
  nameVi: name,
  nameEn: '',
  price: '35.000₫',
  priceVnd: 35000,
  category,
  taglineVi: '',
  descVi: '',
  descEn: '',
  specs: [],
  art: '',
});

function page(
  products,
  fetchProducts = products,
  respond,
  url = 'https://example.test/',
  recentHistory,
) {
  const window = new Window({ url });
  if (recentHistory !== undefined)
    window.localStorage.setItem('peachy-recent-orders', recentHistory);
  window.document.body.innerHTML = `<input id="shop-search"><select id="shop-category"><option value=""></option><option value="postcard"></option><option value="stickers"></option></select>
    <button data-shop-category="postcard"></button><button data-shop-category="stickers"></button>
    <form data-shop-filters></form><button data-shop-clear></button><p data-shop-status></p><div data-grid></div><button data-shop-more></button>
    <button data-cart-open></button><button data-account-open></button><button data-mobile-orders-open></button><span data-cart-count></span>
    <dialog id="shop-dialog"><h2 id="shop-dialog-title"></h2><button data-shop-close></button><p data-shop-message></p><div data-shop-content></div></dialog>
    <div id="modal-root" hidden></div>`;
  window.PeachyCap = { state: { tier: 'min' } };
  window.IntersectionObserver = undefined;
  const fetch = vi.fn(async (url, options) => {
    if (respond) return respond(url, options);
    if (url === '/api/auth/me')
      return { ok: false, status: 401, json: async () => ({}) };
    if (url === '/api/categories')
      return {
        ok: true,
        json: async () => [
          { slug: 'postcard', name: 'Postcard', sortOrder: 1 },
          { slug: 'stickers', name: 'Stickers', sortOrder: 2 },
        ],
      };
    if (url === '/api/hero-banners') return { ok: true, json: async () => [] };
    if (url === '/api/settings') return { ok: true, json: async () => ({}) };
    return { ok: true, json: async () => fetchProducts };
  });
  const context = createContext({
    window,
    document: window.document,
    fetch,
    localStorage: window.localStorage,
    CustomEvent: window.CustomEvent,
    FormData: window.FormData,
    Intl,
    crypto: { randomUUID: () => '12345678-1234-1234-1234-123456789abc' },
    setTimeout,
    requestAnimationFrame: window.requestAnimationFrame.bind(window),
    ART: {},
    MARK_SVG: '',
    __stryker__: globalThis.__stryker__,
  });
  runInContext(source('shop.js'), context);
  runInContext(source('app.js'), context);
  window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
  return { window, fetch };
}

describe('cửa hàng', () => {
  it('tab đơn hàng GitHub Pages chọn được bốn trạng thái mẫu, không gọi API tra cứu', async () => {
    const { window, fetch } = page(
      [],
      [],
      undefined,
      'https://tiem.github.io/peachy/',
    );
    const document = window.document;
    document.querySelector('[data-mobile-orders-open]').click();
    expect(document.querySelector('#shop-dialog-title').textContent).toBe(
      'Theo dõi đơn hàng',
    );
    const statuses = [...document.querySelectorAll('.demo-orders__status')];
    expect(statuses.map((item) => item.textContent)).toEqual([
      'Đã xác nhận',
      'Chuẩn bị hàng',
      'Đang giao',
      'Đã giao',
    ]);
    statuses.forEach((status, index) => {
      status.click();
      expect(status.getAttribute('aria-pressed')).toBe('true');
      expect(
        document.querySelector('.demo-orders__detail').textContent,
      ).toContain(`TCH-DEMO-00${index + 1}`);
      expect(
        document.querySelector('.demo-orders__item img').getAttribute('src'),
      ).toMatch(/^img\//);
    });
    document.querySelector('[data-account-open]').click();
    expect(document.querySelector('[data-shop-content] form')).toBeNull();
    document.querySelector('[data-cart-open]').click();
    expect(document.querySelector('[data-shop-content] form')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
  it('hiện tám sản phẩm, lọc không dấu, xem thêm và xóa bộ lọc', async () => {
    const products = Array.from({ length: 9 }, (_, i) =>
      product(
        i + 1,
        i ? `Tấm ${i}` : 'đàn cá heo',
        i ? 'postcard' : 'stickers',
      ),
    );
    const { window } = page(products);
    const document = window.document;
    await vi.waitFor(() =>
      expect(document.querySelectorAll('.card')).toHaveLength(8),
    );
    document.querySelector('[data-shop-more]').click();
    expect(document.querySelectorAll('.card')).toHaveLength(9);
    const search = document.querySelector('#shop-search');
    search.value = 'ca heo';
    search.dispatchEvent(new window.Event('input'));
    expect(document.querySelectorAll('.card')).toHaveLength(1);
    search.value = 'ĐÀN CÁ HEO';
    search.dispatchEvent(new window.Event('input'));
    expect(document.querySelectorAll('.card')).toHaveLength(1);
    document.querySelector('#shop-category').value = 'postcard';
    document
      .querySelector('#shop-category')
      .dispatchEvent(new window.Event('change'));
    expect(document.querySelectorAll('.card')).toHaveLength(0);
    document.querySelector('[data-shop-clear]').click();
    expect(document.querySelectorAll('.card')).toHaveLength(8);
    const categoryTile = document.querySelector(
      '[data-shop-category="stickers"]',
    );
    categoryTile.click();
    expect(document.querySelectorAll('.card')).toHaveLength(1);
    expect(categoryTile.getAttribute('aria-pressed')).toBe('true');
    window.happyDOM.abort();
  });

  it('hiển thị dữ liệu như text, ảnh media và thêm giỏ trước đăng nhập', async () => {
    const item = {
      ...product(1, '<img src=x onerror=alert(1)>'),
      imageUrl: '/media/12345678-1234-1234-1234-123456789abc.webp',
    };
    const { window } = page([item]);
    const document = window.document;
    await vi.waitFor(() =>
      expect(document.querySelectorAll('.card')).toHaveLength(1),
    );
    expect(document.querySelector('.card__name').textContent).toBe(item.nameVi);
    expect(document.querySelector('.card__name img')).toBeNull();
    const image = document.querySelector('.card__art img');
    expect(image.getAttribute('src')).toBe(item.imageUrl);
    image.dispatchEvent(new window.Event('error'));
    expect(document.querySelector('.card__art img')).toBeNull();
    document.querySelector('.card__buy').click();
    expect(document.querySelector('[data-cart-count]').textContent).toBe('1');
    expect(JSON.parse(window.localStorage.getItem('peachy-cart'))).toEqual([
      [1, 1],
    ]);
    document.querySelector('[data-cart-open]').click();
    expect(
      document.querySelector('[data-shop-content] .cart-row__thumb'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-shop-content] .shop-submit').textContent,
    ).toBe('Đặt hàng');
    document.querySelector('[aria-label^="Tăng số lượng"]').click();
    expect(document.querySelector('[data-cart-count]').textContent).toBe('2');
    document.querySelector('[aria-label^="Giảm số lượng"]').click();
    expect(document.querySelector('[data-cart-count]').textContent).toBe('1');
    window.happyDOM.abort();
  });

  it('giữ giỏ khi gửi lỗi, thử lại cùng khóa và xóa giỏ sau xác nhận', async () => {
    const item = product(1, 'Cá heo');
    const orders = [];
    let attempt = 0;
    const respond = async (url, options) => {
      if (url === '/api/auth/me')
        return {
          ok: true,
          json: async () => ({ email: 'khach@example.test' }),
        };
      if (url === '/api/categories') return { ok: true, json: async () => [] };
      if (url === '/api/hero-banners')
        return { ok: true, json: async () => [] };
      if (url === '/api/settings') return { ok: true, json: async () => ({}) };
      if (url === '/api/products')
        return { ok: true, json: async () => [item] };
      if (url === '/api/orders') {
        orders.push(JSON.parse(options.body));
        attempt++;
        if (attempt === 1) throw new Error('Mất kết nối');
        return {
          ok: true,
          status: 200,
          json: async () => ({ orderCode: 'DH-1', subtotalVnd: 35000 }),
        };
      }
      throw new Error(`Unexpected ${url}`);
    };
    const { window } = page([item], [item], respond);
    const document = window.document;
    await vi.waitFor(() =>
      expect(document.querySelectorAll('.card')).toHaveLength(1),
    );
    document.querySelector('.card__buy').click();
    document.querySelector('[data-cart-open]').click();
    await vi.waitFor(() =>
      expect(document.querySelector('[data-shop-content] form')).not.toBeNull(),
    );
    const form = document.querySelector('[data-shop-content] form');
    form.elements.buyerName.value = 'Khách thử';
    form.elements.buyerPhone.value = '0912345678';
    form.elements.deliveryAddress.value = '123 Đường thử';
    form.dispatchEvent(new window.Event('submit', { cancelable: true }));
    await vi.waitFor(() =>
      expect(document.querySelector('[data-shop-message]').textContent).toBe(
        'Mất kết nối',
      ),
    );
    expect(document.querySelector('[data-cart-count]').textContent).toBe('1');
    form.dispatchEvent(new window.Event('submit', { cancelable: true }));
    await vi.waitFor(() =>
      expect(
        document.querySelector('[data-shop-content]').textContent,
      ).toContain('DH-1'),
    );
    expect(orders).toHaveLength(2);
    expect(orders[0].idempotencyKey).toBe(orders[1].idempotencyKey);
    expect(orders[1].items).toEqual([{ productId: 1, quantity: 1 }]);
    expect(document.querySelector('[data-cart-count]').textContent).toBe('0');
    window.happyDOM.abort();
  });

  it('không dùng dữ liệu mẫu khi danh mục rỗng hoặc lỗi mạng', async () => {
    const { window } = page([], []);
    await vi.waitFor(() =>
      expect(window.document.querySelector('[data-grid]').textContent).toMatch(
        /chưa có sản phẩm/,
      ),
    );
    expect(window.document.querySelectorAll('.card')).toHaveLength(0);
    window.happyDOM.abort();
  });

  it('giữ nguyên thông tin form giỏ hàng khi tăng giảm số lượng sản phẩm', async () => {
    const item = product(1, 'Cá heo bông');
    const { window } = page([item]);
    const document = window.document;
    await vi.waitFor(() =>
      expect(document.querySelectorAll('.card')).toHaveLength(1),
    );
    document.querySelector('.card__buy').click();
    document.querySelector('[data-cart-open]').click();
    await vi.waitFor(() =>
      expect(document.querySelector('.cart-order-form')).not.toBeNull(),
    );

    const values = {
      buyerName: 'Nguyễn Minh',
      buyerPhone: '0987654321',
      deliveryAddress: '45 Lê Lợi, Quận 1, TP.HCM',
      note: 'Giao giờ hành chính',
    };
    const initialForm = document.querySelector('.cart-order-form');
    Object.entries(values).forEach(([field, val]) => {
      const input = initialForm.elements[field];
      input.value = val;
      input.dispatchEvent(new window.Event('input'));
    });

    document.querySelector('[aria-label^="Tăng số lượng"]').click();
    expect(document.querySelector('[data-cart-count]').textContent).toBe('2');
    expect(document.querySelector('.cart-summary').textContent).toContain(
      '70.000₫',
    );
    const afterIncForm = document.querySelector('.cart-order-form');
    Object.entries(values).forEach(([field, val]) => {
      expect(afterIncForm.elements[field].value).toBe(val);
    });

    document.querySelector('[aria-label^="Giảm số lượng"]').click();
    expect(document.querySelector('[data-cart-count]').textContent).toBe('1');
    expect(document.querySelector('.cart-summary').textContent).toContain(
      '35.000₫',
    );
    const afterDecForm = document.querySelector('.cart-order-form');
    Object.entries(values).forEach(([field, val]) => {
      expect(afterDecForm.elements[field].value).toBe(val);
    });
    window.happyDOM.abort();
  });

  it('hiển thị màn hình đặt hàng thành công, lưu đơn gần đây và mở theo dõi đơn hàng', async () => {
    const item = product(1, 'Sticker cá heo');
    const lookupCalls = [];
    const respond = async (url, options) => {
      if (url === '/api/auth/me')
        return { ok: false, status: 401, json: async () => ({}) };
      if (url === '/api/categories') return { ok: true, json: async () => [] };
      if (url === '/api/hero-banners')
        return { ok: true, json: async () => [] };
      if (url === '/api/settings') return { ok: true, json: async () => ({}) };
      if (url === '/api/products')
        return { ok: true, json: async () => [item] };
      if (url === '/api/orders')
        return {
          ok: true,
          status: 201,
          json: async () => ({
            orderCode: 'DH-ABC12345',
            subtotalVnd: 35000,
            status: 'PENDING_CONFIRMATION',
          }),
        };
      if (url === '/api/orders/lookup') {
        lookupCalls.push(JSON.parse(options.body));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            orderCode: 'DH-ABC12345',
            status: 'CONFIRMED',
            createdAt: 1700000000000,
            buyerName: 'Nguyễn Minh',
            deliveryAddress: '45 Lê Lợi',
            subtotalVnd: 35000,
            shippingVnd: 20000,
            totalVnd: 55000,
            items: [
              {
                productName: 'Sticker cá heo',
                quantity: 1,
                unitPriceVnd: 35000,
              },
            ],
          }),
        };
      }
      throw new Error(`Unexpected ${url}`);
    };
    const { window } = page([item], [item], respond);
    const document = window.document;
    await vi.waitFor(() =>
      expect(document.querySelectorAll('.card')).toHaveLength(1),
    );
    document.querySelector('.card__buy').click();
    document.querySelector('[data-cart-open]').click();
    await vi.waitFor(() =>
      expect(document.querySelector('.cart-order-form')).not.toBeNull(),
    );

    const form = document.querySelector('.cart-order-form');
    form.elements.buyerName.value = 'Nguyễn Minh';
    form.elements.buyerPhone.value = '0987654321';
    form.elements.deliveryAddress.value = '45 Lê Lợi';
    form.dispatchEvent(new window.Event('submit', { cancelable: true }));

    await vi.waitFor(() =>
      expect(document.querySelector('.cart-success__title')).not.toBeNull(),
    );
    expect(document.querySelector('.cart-success__title').textContent).toBe(
      'Đặt hàng thành công!',
    );
    expect(document.querySelector('.cart-success__code').textContent).toBe(
      'DH-ABC12345',
    );
    expect(
      document.querySelector('.cart-success .order-progress'),
    ).not.toBeNull();
    expect(
      document.querySelector('.cart-success__tracker').textContent,
    ).toContain('Sticker cá heo × 1');

    const recentOrders = JSON.parse(
      window.localStorage.getItem('peachy-recent-orders'),
    );
    expect(recentOrders).toEqual(['DH-ABC12345']);

    document.querySelector('.cart-success__track-btn').click();
    expect(document.querySelector('#shop-dialog-title').textContent).toBe(
      'Theo dõi đơn hàng',
    );
    expect(
      document.querySelector('.account-section--standalone'),
    ).not.toBeNull();
    expect(document.querySelector('.recent-order-chip').textContent).toBe(
      'DH-ABC12345',
    );

    await vi.waitFor(() => expect(lookupCalls).toHaveLength(1));
    expect(lookupCalls[0]).toEqual({
      orderCode: 'DH-ABC12345',
      buyerPhone: '0987654321',
    });
    await vi.waitFor(() =>
      expect(
        document.querySelector('.lookup-result .order-status-badge'),
      ).not.toBeNull(),
    );
    expect(
      document.querySelector('.lookup-result .order-status-badge').textContent,
    ).toBe('Đã xác nhận');
    expect(document.querySelector('.lookup-result').textContent).not.toContain(
      '45 Lê Lợi',
    );
    expect(
      document.querySelector('.lookup-result .order-refresh-btn'),
    ).not.toBeNull();
    window.happyDOM.abort();
  });

  it('xóa thông tin cá nhân từ lịch sử cũ khi tải trang; chọn mã vẫn phải nhập SĐT', () => {
    const { window, fetch } = page(
      [],
      [],
      undefined,
      undefined,
      JSON.stringify([
        {
          orderCode: 'DH-ABC12345',
          buyerPhone: '0987654321',
          subtotalVnd: 35000,
        },
        { orderCode: '0987654321' },
      ]),
    );
    expect(
      JSON.parse(window.localStorage.getItem('peachy-recent-orders')),
    ).toEqual(['DH-ABC12345']);
    const document = window.document;
    document.querySelector('[data-mobile-orders-open]').click();
    document.querySelector('.recent-order-chip').click();
    const form = document.querySelector('.lookup-form');
    expect(form.elements.orderCode.value).toBe('DH-ABC12345');
    expect(form.elements.buyerPhone.value).toBe('');
    expect(fetch.mock.calls.some(([url]) => url === '/api/orders/lookup')).toBe(
      false,
    );
    window.happyDOM.abort();
  });

  it('áp dụng màu giao diện và tính phí ship mặc định + freeship trong giỏ hàng', async () => {
    const item = product(1, 'Thiệp xanh', 'postcard');
    const respond = async (url) => {
      if (url === '/api/auth/session')
        return { ok: true, json: async () => ({ user: null }) };
      if (url === '/api/auth/me')
        return { ok: false, status: 401, json: async () => ({}) };
      if (url === '/api/categories') return { ok: true, json: async () => [] };
      if (url === '/api/hero-banners')
        return { ok: true, json: async () => [] };
      if (url === '/api/settings')
        return {
          ok: true,
          json: async () => ({
            themeBg: '#f0f9ff',
            themeSurface: '#d4eefc',
            themeAccent: '#2563eb',
            themeInk: '#1b2a4a',
            themeFooterBg: '#1e3359',
            defaultShippingVnd: '25000',
            freeShipMinVnd: '70000',
          }),
        };
      return { ok: true, json: async () => [item] };
    };
    const { window } = page([item], [item], respond);
    const document = window.document;
    await vi.waitFor(() =>
      expect(document.documentElement.style.getPropertyValue('--bg')).toBe(
        '#f0f9ff',
      ),
    );
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe(
      '#2563eb',
    );
    expect(document.documentElement.style.getPropertyValue('--footer-bg')).toBe(
      '#1e3359',
    );

    document.querySelector('.card__buy').click();
    document.querySelector('[data-cart-open]').click();
    await vi.waitFor(() =>
      expect(document.querySelector('.cart-summary--breakdown')).not.toBeNull(),
    );
    expect(document.querySelector('.cart-summary').textContent).toContain(
      '25.000₫',
    );
    expect(document.querySelector('.cart-summary').textContent).toContain(
      '60.000₫',
    );
    expect(document.querySelector('.cart-summary__hint').textContent).toContain(
      '35.000₫',
    );

    // Tăng lên 2 món (70.000₫) -> đạt ngưỡng freeship
    document.querySelector('[aria-label^="Tăng số lượng"]').click();
    expect(document.querySelector('.cart-summary__free').textContent).toBe(
      'Miễn phí',
    );
    expect(
      document.querySelector('.cart-summary__total').textContent,
    ).toContain('70.000₫');
    window.happyDOM.abort();
  });
});
