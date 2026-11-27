import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';
import { Window } from 'happy-dom';
import { describe, expect, it, vi } from 'vitest';

const root = resolve(import.meta.dirname, '..');
const sample = {
  id: 'mau',
  slug: 'mau',
  dbId: 10,
  nameVi: '<img src=x onerror=alert(1)>',
  nameEn: '',
  price: '42.000₫',
  priceVnd: 42000,
  taglineVi: '',
  descVi: 'Mô tả',
  descEn: '',
  specs: [],
  link: '',
  art: '',
  status: 'draft',
  mediaId: null,
};

describe('quản trị danh mục', () => {
  it.each(['login.html', 'index.html'])(
    'Pages: %s không nhận thông tin đăng nhập hoặc gọi API',
    (page) => {
      const window = new Window({
        url: `https://tiem.github.io/peachy/admin/${page}`,
      });
      const html = readFileSync(resolve(root, 'admin', page), 'utf8');
      const document = window.document;
      document.body.innerHTML = html.match(/<body[^>]*>([\s\S]*?)<\/body>/)[1];
      expect(
        document.querySelector('input[type=password]').closest('[inert]'),
      ).not.toBeNull();
      const fetch = vi.fn();
      const context = createContext({ window, document, fetch });
      for (const script of document.querySelectorAll('script[src]')) {
        runInContext(
          readFileSync(
            resolve(root, 'admin', script.getAttribute('src')),
            'utf8',
          ),
          context,
        );
      }
      expect(document.querySelector('input[type=password]').disabled).toBe(
        true,
      );
      if (page === 'index.html') {
        for (const key of [
          'categories',
          'hero',
          'orders',
          'settings',
          'products',
        ]) {
          document.querySelector(`[data-admin-nav="${key}"]`).click();
          expect(document.querySelector(`#${key}-section`).hidden).toBe(false);
        }
        expect(document.querySelector('#category-list').textContent).toContain(
          'Postcard',
        );
        document.querySelector('#category-add-toggle').click();
        expect(document.querySelector('#category-add-form').hidden).toBe(false);
      }
      expect(document.querySelector('main a').href).toBe(
        'https://tiem.github.io/peachy/',
      );
      expect(fetch).not.toHaveBeenCalled();
      window.happyDOM.abort();
    },
  );
  it('hiển thị tên như text, giữ form khi lưu lỗi, xác nhận trước khi xóa', async () => {
    const window = new Window({ url: 'http://localhost:3000/admin/' });
    const html = readFileSync(resolve(root, 'admin/index.html'), 'utf8');
    window.document.body.innerHTML = html.match(
      /<body[^>]*>([\s\S]*?)<\/body>/,
    )[1];
    const fetch = vi.fn(async (_url, options) =>
      options?.method
        ? {
            ok: false,
            status: 500,
            json: async () => ({ error: 'Lỗi máy chủ.' }),
          }
        : { ok: true, json: async () => [sample] },
    );
    window.confirm = vi.fn(() => false);
    runInContext(
      readFileSync(resolve(root, 'admin/products.js'), 'utf8'),
      createContext({
        window,
        document: window.document,
        fetch,
        FormData: window.FormData,
        __stryker__: globalThis.__stryker__,
      }),
    );
    const document = window.document;
    await vi.waitFor(() =>
      expect(document.querySelectorAll('.admin-product')).toHaveLength(1),
    );
    expect(document.querySelector('.admin-product span').textContent).toContain(
      sample.nameVi,
    );
    expect(document.querySelector('.admin-product img')).toBeNull();
    document.querySelector('[aria-label^="Sửa"]').click();
    const form = document.querySelector('#product-form');
    expect(form.elements.slug).toBeUndefined();
    expect(form.elements.nameEn).toBeUndefined();
    expect(form.elements.descEn).toBeUndefined();
    expect(form.elements.nameVi.value).toBe(sample.nameVi);
    form.elements.nameVi.value = 'Tên vừa nhập';
    form.dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() =>
      expect(document.querySelector('#message').textContent).toBe(
        'Lỗi máy chủ.',
      ),
    );
    expect(form.elements.nameVi.value).toBe('Tên vừa nhập');
    document.querySelector('[aria-label^="Xóa"]').click();
    expect(window.confirm).toHaveBeenCalledOnce();
    expect(
      fetch.mock.calls.filter(([, options]) => options?.method === 'DELETE'),
    ).toHaveLength(0);
    window.happyDOM.abort();
  });

  it('upload ảnh, lưu sản phẩm published và gỡ ảnh khi sửa', async () => {
    const window = new Window({ url: 'http://localhost:3000/admin/' });
    const html = readFileSync(resolve(root, 'admin/index.html'), 'utf8');
    window.document.body.innerHTML = html.match(
      /<body[^>]*>([\s\S]*?)<\/body>/,
    )[1];
    const mediaId = '12345678-1234-1234-1234-123456789abc';
    const uploaded = { id: mediaId, url: `/media/${mediaId}.webp` };
    const saved = {
      ...sample,
      nameVi: 'Thiệp mới',
      status: 'published',
      mediaId,
      imageUrl: uploaded.url,
    };
    let products = [];
    const fetch = vi.fn(async (url, options) => {
      if (url === '/api/admin/products' && !options)
        return { ok: true, json: async () => products };
      if (url === '/api/admin/media')
        return { ok: true, status: 201, json: async () => uploaded };
      if (options?.method === 'DELETE') {
        products = [];
        return { ok: true, status: 204 };
      }
      const body = JSON.parse(options.body);
      products = [
        {
          ...saved,
          ...body,
          dbId: 10,
          id: 'thiep-moi',
          slug: 'thiep-moi',
          imageUrl: body.mediaId ? uploaded.url : null,
          images: body.mediaIds?.length ? [uploaded.url] : [],
        },
      ];
      return {
        ok: true,
        status: options.method === 'POST' ? 201 : 200,
        json: async () => products[0],
      };
    });
    runInContext(
      readFileSync(resolve(root, 'admin/products.js'), 'utf8'),
      createContext({
        window,
        document: window.document,
        fetch,
        FormData: window.FormData,
        __stryker__: globalThis.__stryker__,
      }),
    );
    const document = window.document;
    const form = document.querySelector('#product-form');
    form.elements.nameVi.value = 'Thiệp mới';
    form.elements.descVi.value = 'Mô tả';
    form.elements.priceVnd.value = '42000';
    form.elements.status.value = 'published';
    const files = [
      new window.File(['image'], 'photo.png', { type: 'image/png' }),
    ];
    Object.defineProperty(form.elements.file, 'files', {
      configurable: true,
      get: () => (form.elements.file.value ? files : []),
    });
    Object.defineProperty(form.elements.file, 'value', {
      configurable: true,
      writable: true,
      value: 'photo.png',
    });
    form.dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() =>
      expect(document.querySelector('#message').textContent).toBe(
        'Đã lưu sản phẩm.',
      ),
    );
    expect(fetch.mock.calls.map(([url]) => url)).toContain('/api/admin/media');
    const create = fetch.mock.calls.find(
      ([url, options]) =>
        url === '/api/admin/products' && options?.method === 'POST',
    );
    expect(JSON.parse(create[1].body)).toMatchObject({
      nameVi: 'Thiệp mới',
      status: 'published',
      mediaId,
      mediaIds: [mediaId],
    });
    expect(document.querySelector('.admin-product').textContent).toContain(
      'Đang xuất bản',
    );
    document.querySelector('[aria-label^="Sửa"]').click();
    expect(form.elements.nameVi.value).toBe('Thiệp mới');
    document.querySelector('#remove-image').click();
    expect(form.elements.mediaId.value).toBe('');
    form.dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() =>
      expect(
        fetch.mock.calls.some(
          ([url, options]) =>
            url === '/api/admin/products/10' && options?.method === 'PATCH',
        ),
      ).toBe(true),
    );
    const patch = fetch.mock.calls.find(
      ([url, options]) =>
        url === '/api/admin/products/10' && options?.method === 'PATCH',
    );
    expect(JSON.parse(patch[1].body).mediaId).toBeNull();
    expect(JSON.parse(patch[1].body).mediaIds).toEqual([]);
    await vi.waitFor(() =>
      expect(form.querySelector('[type="submit"]').disabled).toBe(false),
    );
    window.confirm = vi.fn(() => false);
    document.querySelector('[aria-label^="Xóa"]').click();
    expect(
      fetch.mock.calls.filter(([, options]) => options?.method === 'DELETE'),
    ).toHaveLength(0);
    window.confirm = vi.fn(() => true);
    document.querySelector('[aria-label^="Xóa"]').click();
    await vi.waitFor(() =>
      expect(document.querySelector('#product-list').textContent).toBe(
        'Chưa có sản phẩm.',
      ),
    );
    expect(
      fetch.mock.calls.some(
        ([url, options]) =>
          url === '/api/admin/products/10' && options?.method === 'DELETE',
      ),
    ).toBe(true);
    window.happyDOM.abort();
  });

  it('lưu lỗi sau upload thì dọn ảnh mới, giữ mã ảnh cũ và preview ảnh đang chọn', async () => {
    const window = new Window({ url: 'http://localhost:3000/admin/' });
    const html = readFileSync(resolve(root, 'admin/index.html'), 'utf8');
    window.document.body.innerHTML = html.match(
      /<body[^>]*>([\s\S]*?)<\/body>/,
    )[1];
    const oldId = '00000000-0000-0000-0000-000000000001';
    const newId = '00000000-0000-0000-0000-000000000002';
    const fetch = vi.fn(async (url, options) => {
      if (!options)
        return {
          ok: true,
          json: async () => [
            { ...sample, mediaId: oldId, imageUrl: `/media/${oldId}.webp` },
          ],
        };
      if (url === '/api/admin/media')
        return {
          ok: true,
          status: 201,
          json: async () => ({ id: newId, url: `/media/${newId}.webp` }),
        };
      if (options.method === 'DELETE') return { ok: true, status: 204 };
      return {
        ok: false,
        status: 409,
        json: async () => ({ error: 'Slug đã tồn tại.' }),
      };
    });
    runInContext(
      readFileSync(resolve(root, 'admin/products.js'), 'utf8'),
      createContext({
        window,
        document: window.document,
        fetch,
        FormData: window.FormData,
        __stryker__: globalThis.__stryker__,
      }),
    );
    const document = window.document;
    await vi.waitFor(() =>
      expect(document.querySelectorAll('.admin-product')).toHaveLength(1),
    );
    document.querySelector('[aria-label^="Sửa"]').click();
    const form = document.querySelector('#product-form');
    form.elements.nameVi.value = 'Tên đang nhập';
    const files = [
      new window.File(['image'], 'photo.png', { type: 'image/png' }),
    ];
    Object.defineProperty(form.elements.file, 'files', {
      configurable: true,
      get: () => files,
    });
    window.URL.createObjectURL = vi.fn(() => 'blob:local-preview');
    window.URL.revokeObjectURL = vi.fn();
    form.elements.file.dispatchEvent(new window.Event('change'));
    expect(
      document.querySelectorAll('#image-slots img')[1].getAttribute('src'),
    ).toBe('blob:local-preview');
    form.dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() =>
      expect(document.querySelector('#message').textContent).toBe(
        'Slug đã tồn tại.',
      ),
    );
    expect(
      fetch.mock.calls.some(
        ([url, options]) =>
          url === `/api/admin/media/${newId}` && options?.method === 'DELETE',
      ),
    ).toBe(true);
    expect(form.elements.nameVi.value).toBe('Tên đang nhập');
    expect(form.elements.mediaId.value).toBe(oldId);
    expect(
      document.querySelectorAll('#image-slots img')[1].getAttribute('src'),
    ).toBe('blob:local-preview');
    expect(window.URL.revokeObjectURL).not.toHaveBeenCalled();
    window.happyDOM.abort();
  });

  it('không tải lại ảnh khi dọn ảnh lỗi; giữ mã ảnh để thử lưu lại', async () => {
    const window = new Window({ url: 'http://localhost:3000/admin/' });
    const html = readFileSync(resolve(root, 'admin/index.html'), 'utf8');
    window.document.body.innerHTML = html.match(
      /<body[^>]*>([\s\S]*?)<\/body>/,
    )[1];
    const mediaId = '00000000-0000-0000-0000-000000000003';
    const fetch = vi.fn(async (url, options) => {
      if (!options) return { ok: true, json: async () => [] };
      if (url === '/api/admin/media')
        return {
          ok: true,
          status: 201,
          json: async () => ({ id: mediaId, url: `/media/${mediaId}.webp` }),
        };
      if (options.method === 'DELETE')
        return {
          ok: false,
          status: 500,
          json: async () => ({ error: 'Không thể dọn ảnh.' }),
        };
      return {
        ok: false,
        status: 409,
        json: async () => ({ error: 'Slug đã tồn tại.' }),
      };
    });
    runInContext(
      readFileSync(resolve(root, 'admin/products.js'), 'utf8'),
      createContext({
        window,
        document: window.document,
        fetch,
        FormData: window.FormData,
        __stryker__: globalThis.__stryker__,
      }),
    );
    const form = window.document.querySelector('#product-form');
    form.elements.nameVi.value = 'Thiệp lỗi';
    form.elements.descVi.value = 'Mô tả';
    form.elements.priceVnd.value = '12000';
    const files = [
      new window.File(['image'], 'photo.png', { type: 'image/png' }),
    ];
    Object.defineProperty(form.elements.file, 'files', {
      configurable: true,
      get: () => (form.elements.file.value ? files : []),
    });
    Object.defineProperty(form.elements.file, 'value', {
      configurable: true,
      writable: true,
      value: 'photo.png',
    });
    form.dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() =>
      expect(window.document.querySelector('#message').textContent).toMatch(
        /Không dọn được ảnh/,
      ),
    );
    expect(form.elements.mediaId.value).toBe(mediaId);
    expect(form.elements.file.value).toBe('');
    expect(form.elements.nameVi.value).toBe('Thiệp lỗi');
    form.elements.nameVi.value = 'Thiệp mới';
    form.dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() =>
      expect(
        fetch.mock.calls.filter(
          ([url, options]) =>
            url === '/api/admin/products' && options?.method === 'POST',
        ),
      ).toHaveLength(2),
    );
    expect(
      fetch.mock.calls.filter(([url]) => url === '/api/admin/media'),
    ).toHaveLength(1);
    const posts = fetch.mock.calls.filter(
      ([url, options]) =>
        url === '/api/admin/products' && options?.method === 'POST',
    );
    expect(JSON.parse(posts[1][1].body).mediaId).toBe(mediaId);
    window.happyDOM.abort();
  });

  it('lọc danh sách và chọn hình vẽ thay ảnh đã lưu', async () => {
    const window = new Window({ url: 'http://localhost:3000/admin/' });
    const html = readFileSync(resolve(root, 'admin/index.html'), 'utf8');
    window.document.body.innerHTML = html.match(
      /<body[^>]*>([\s\S]*?)<\/body>/,
    )[1];
    const mediaId = '00000000-0000-0000-0000-000000000001';
    const records = [
      { ...sample, mediaId, imageUrl: `/media/${mediaId}.webp` },
      {
        ...sample,
        dbId: 11,
        slug: 'hoa',
        nameVi: 'Thiệp hoa',
        status: 'published',
      },
    ];
    const fetch = vi.fn(async (_url, options) =>
      options
        ? { ok: true, json: async () => ({ ...records[0], mediaId: null }) }
        : { ok: true, json: async () => records },
    );
    const context = createContext({
      window,
      document: window.document,
      fetch,
      FormData: window.FormData,
      Event: window.Event,
      __stryker__: globalThis.__stryker__,
    });
    runInContext(readFileSync(resolve(root, 'js/art.js'), 'utf8'), context);
    runInContext(
      readFileSync(resolve(root, 'admin/products.js'), 'utf8'),
      context,
    );
    const document = window.document;
    expect(
      document
        .querySelector('[data-art="xmasCouple"] image')
        .getAttribute('href'),
    ).toBe('/img/thiep-cap-doi-noel.jpg');
    await vi.waitFor(() =>
      expect(document.querySelectorAll('.admin-product')).toHaveLength(2),
    );
    expect(document.querySelector('#product-search')).toBeNull();
    document.querySelector('#product-filter').value = 'draft';
    document
      .querySelector('#product-filter')
      .dispatchEvent(new window.Event('change'));
    expect(document.querySelectorAll('.admin-product')).toHaveLength(1);
    expect(document.querySelector('#product-count').textContent).toBe(
      '1 / 2 sản phẩm',
    );
    document.querySelector('#product-filter').value = '';
    document
      .querySelector('#product-filter')
      .dispatchEvent(new window.Event('change'));
    expect(document.querySelectorAll('.admin-product')).toHaveLength(2);
    document.querySelector('[aria-label^="Sửa"]').click();
    const form = document.querySelector('#product-form');
    expect(form.elements.mediaId.value).toBe(mediaId);
    document.querySelector('[data-art="flowerJug"]').click();
    expect(form.elements.art.value).toBe('flowerJug');
    expect(form.elements.mediaId.value).toBe('');
    expect(
      document
        .querySelector('[data-art="flowerJug"]')
        .getAttribute('aria-pressed'),
    ).toBe('true');
    form.dispatchEvent(
      new window.Event('submit', { bubbles: true, cancelable: true }),
    );
    await vi.waitFor(() =>
      expect(
        fetch.mock.calls.some(([, options]) => options?.method === 'PATCH'),
      ).toBe(true),
    );
    expect(
      JSON.parse(
        fetch.mock.calls.find(([, options]) => options?.method === 'PATCH')[1]
          .body,
      ),
    ).toMatchObject({
      art: 'flowerJug',
      mediaId: null,
    });
    window.happyDOM.abort();
  });
});
