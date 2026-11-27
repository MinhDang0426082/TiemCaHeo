(() => {
  'use strict';
  const demo = window.location.hostname.endsWith('.github.io');
  const categoryList = document.querySelector('#category-list');
  const categoryCount = document.querySelector('#category-count');
  const categoryMessage = document.querySelector('#category-message');
  const categoryAddForm = document.querySelector('#category-add-form');
  const heroStage = document.querySelector('#hero-preview-stage');
  const heroControls = document.querySelector('#hero-controls');
  const heroMessage = document.querySelector('#hero-message');
  const heroSaveBtn = document.querySelector('#hero-save');
  if (!categoryList || (!heroStage && !demo)) return;

  const MAX_FAQ = 10;
  const DEFAULT_ABOUT_IMAGE = '/img/logo-tiem-ca-heo.png';
  let categories = [];
  let heroSlots = [];
  let faqItems = [];
  let pendingAboutFile = null;
  let aboutPreviewBlobUrl = '';

  async function api(path, options) {
    const response = await fetch(path, options);
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      const error = new Error(
        data.error || `Yêu cầu thất bại (${response.status}).`,
      );
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return response.status === 204 ? null : response.json();
  }

  function broadcastCategories() {
    document.dispatchEvent(
      new CustomEvent('admin:categories-updated', { detail: categories }),
    );
  }

  function renderCategories() {
    categoryList.replaceChildren();
    if (categoryCount)
      categoryCount.textContent = `${categories.length} danh mục`;
    if (!categories.length) {
      categoryList.textContent = 'Chưa có danh mục nào.';
      return;
    }
    categories.forEach((cat, index) => {
      const row = document.createElement('div');
      row.className = 'admin-category-row';

      const input = document.createElement('input');
      input.type = 'text';
      input.value = cat.name;
      input.hidden = true;
      const label = document.createElement('strong');
      label.textContent = cat.name;
      input.maxLength = 80;
      input.setAttribute('aria-label', `Tên danh mục ${cat.name}`);

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.textContent = 'Sửa';
      saveBtn.addEventListener('click', async () => {
        if (input.hidden) {
          label.hidden = true;
          input.hidden = false;
          saveBtn.textContent = 'Lưu';
          input.focus();
          return;
        }
        const nextName = input.value.trim();
        if (!nextName) {
          categoryMessage.textContent = 'Tên danh mục không được để trống.';
          return;
        }
        saveBtn.disabled = true;
        try {
          if (demo) cat.name = nextName;
          else
            await api(`/api/admin/categories/${encodeURIComponent(cat.slug)}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ name: nextName }),
            });
          await loadCategories();
          categoryMessage.textContent = `Đã cập nhật danh mục "${nextName}".`;
        } catch (error) {
          categoryMessage.textContent = error.message;
        } finally {
          saveBtn.disabled = false;
        }
      });

      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          saveBtn.click();
        }
      });

      const upBtn = document.createElement('button');
      upBtn.type = 'button';
      upBtn.className = 'category-move';
      upBtn.textContent = '↑';
      upBtn.disabled = index === 0;
      upBtn.setAttribute('aria-label', `Đưa ${cat.name} lên trên`);
      upBtn.addEventListener('click', () => moveCategory(index, -1));

      const downBtn = document.createElement('button');
      downBtn.type = 'button';
      downBtn.className = 'category-move';
      downBtn.textContent = '↓';
      downBtn.disabled = index === categories.length - 1;
      downBtn.setAttribute('aria-label', `Đưa ${cat.name} xuống dưới`);
      downBtn.addEventListener('click', () => moveCategory(index, 1));

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.textContent = 'Gỡ';
      deleteBtn.setAttribute('aria-label', `Xóa danh mục ${cat.name}`);
      deleteBtn.addEventListener('click', async () => {
        const hasProducts = (cat.productCount || 0) > 0;
        const promptText = hasProducts
          ? `Danh mục "${cat.name}" đang có ${cat.productCount} sản phẩm. Xóa sẽ chuyển các sản phẩm này về "Chưa phân loại". Tiếp tục?`
          : `Xóa danh mục "${cat.name}"?`;
        if (!window.confirm(promptText)) return;
        if (demo) {
          categories.splice(index, 1);
          renderCategories();
          return;
        }
        try {
          await api(
            `/api/admin/categories/${encodeURIComponent(cat.slug)}${hasProducts ? '?force=1' : ''}`,
            { method: 'DELETE' },
          );
          await loadCategories();
          categoryMessage.textContent = `Đã xóa danh mục "${cat.name}".`;
        } catch (error) {
          if (error.status === 409 && error.data?.requiresConfirm) {
            if (window.confirm(error.message)) {
              await api(
                `/api/admin/categories/${encodeURIComponent(cat.slug)}?force=1`,
                { method: 'DELETE' },
              );
              await loadCategories();
              categoryMessage.textContent = `Đã xóa danh mục "${cat.name}".`;
            }
          } else {
            categoryMessage.textContent = error.message;
          }
        }
      });

      const controls = document.createElement('div');
      controls.className = 'admin-category-actions';
      controls.append(saveBtn);
      if (!demo) controls.append(upBtn, downBtn);
      controls.append(deleteBtn);

      row.append(label, input, controls);
      categoryList.appendChild(row);
    });
  }

  async function moveCategory(index, delta) {
    const next = categories.slice();
    const target = index + delta;
    if (target < 0 || target >= next.length) return;
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    try {
      categories = await api('/api/admin/categories/reorder', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slugs: next.map((entry) => entry.slug) }),
      });
      renderCategories();
      broadcastCategories();
      categoryMessage.textContent = 'Đã cập nhật thứ tự danh mục.';
    } catch (error) {
      categoryMessage.textContent = error.message;
    }
  }

  async function loadCategories() {
    if (!demo) categories = await api('/api/admin/categories');
    renderCategories();
    if (!demo) broadcastCategories();
  }

  const toggle = document.querySelector('#category-add-toggle');
  toggle?.addEventListener('click', () => {
    categoryAddForm.hidden = !categoryAddForm.hidden;
    toggle.setAttribute('aria-expanded', String(!categoryAddForm.hidden));
    if (!categoryAddForm.hidden) categoryAddForm.elements.name.focus();
  });
  categoryAddForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = categoryAddForm.elements.name;
    const name = input.value.trim();
    if (!name) return;
    const submit = categoryAddForm.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      if (demo) categories.push({ name });
      else
        await api('/api/admin/categories', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name }),
        });
      input.value = '';
      await loadCategories();
      categoryMessage.textContent = `Đã thêm danh mục "${name}".`;
      categoryAddForm.hidden = true;
      toggle.setAttribute('aria-expanded', 'false');
      toggle.focus();
    } catch (error) {
      categoryMessage.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });

  if (demo) {
    categories = ['Postcard', 'Lót ly', 'Stickers', 'Phụ kiện'].map((name) => ({
      name,
    }));
    renderCategories();
  }

  // Quản lý 3 ảnh nổi bật Hero
  const slotLabels = {
    1: 'Ảnh lớn bên trái (Vị trí 1)',
    2: 'Ảnh phụ trên bên phải (Vị trí 2)',
    3: 'Ảnh phụ dưới bên phải (Vị trí 3)',
  };

  function resolveUrl(url) {
    if (!url) return '';
    if (url.startsWith('/') || url.startsWith('blob:')) return url;
    return `/${url}`;
  }

  function renderHero() {
    heroStage.replaceChildren();
    heroControls.replaceChildren();
    for (const item of heroSlots) {
      const previewBox = document.createElement('div');
      previewBox.className = `admin-hero-shot admin-hero-shot--${item.slot}`;
      const badge = document.createElement('span');
      badge.className = 'admin-hero-badge';
      badge.textContent = `Vị trí ${item.slot}`;
      const img = document.createElement('img');
      img.src = resolveUrl(item.previewUrl || item.imageUrl);
      img.alt = item.alt || slotLabels[item.slot];
      previewBox.append(badge, img);
      heroStage.appendChild(previewBox);

      const card = document.createElement('div');
      card.className = 'admin-hero-control';
      const title = document.createElement('strong');
      title.textContent = slotLabels[item.slot];
      const fileLabel = document.createElement('label');
      fileLabel.textContent = 'Chọn ảnh mới';
      const fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = 'image/jpeg,image/png,image/webp';
      fileInput.addEventListener('change', () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        if (
          !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
          file.size > 10 * 1024 * 1024
        ) {
          heroMessage.textContent =
            'Ảnh phải là JPEG, PNG hoặc WebP và không quá 10 MB.';
          return;
        }
        if (item.previewUrl?.startsWith('blob:'))
          window.URL?.revokeObjectURL?.(item.previewUrl);
        item.pendingFile = file;
        item.previewUrl = window.URL?.createObjectURL?.(file) || '';
        heroMessage.textContent =
          'Đã chọn ảnh xem trước. Bấm "Lưu 3 ảnh Hero" để áp dụng ra trang khách.';
        renderHero();
      });
      fileLabel.appendChild(fileInput);

      const altLabel = document.createElement('label');
      altLabel.textContent = 'Mô tả ảnh (alt)';
      const altInput = document.createElement('input');
      altInput.type = 'text';
      altInput.maxLength = 200;
      altInput.value = item.alt || '';
      altInput.addEventListener('input', () => {
        item.alt = altInput.value;
      });
      altLabel.appendChild(altInput);

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.textContent = 'Dùng ảnh mặc định';
      resetBtn.addEventListener('click', () => {
        if (item.previewUrl?.startsWith('blob:'))
          window.URL?.revokeObjectURL?.(item.previewUrl);
        item.pendingFile = null;
        item.previewUrl = null;
        item.mediaId = null;
        item.imageUrl = item.defaultUrl;
        heroMessage.textContent =
          'Đã chọn ảnh mặc định. Bấm "Lưu 3 ảnh Hero" để xác nhận.';
        renderHero();
      });

      card.append(title, fileLabel, altLabel, resetBtn);
      heroControls.appendChild(card);
    }
  }

  async function loadHero() {
    heroSlots = await api('/api/admin/hero-banners');
    renderHero();
  }

  heroSaveBtn?.addEventListener('click', async () => {
    heroSaveBtn.disabled = true;
    heroMessage.textContent = 'Đang lưu ảnh nổi bật…';
    try {
      for (const item of heroSlots) {
        if (!item.pendingFile) continue;
        const data = new FormData();
        data.append('file', item.pendingFile);
        const uploaded = await api('/api/admin/media?purpose=hero', {
          method: 'POST',
          body: data,
        });
        if (item.previewUrl?.startsWith('blob:'))
          window.URL?.revokeObjectURL?.(item.previewUrl);
        item.pendingFile = null;
        item.previewUrl = null;
        item.mediaId = uploaded.id;
        item.imageUrl = uploaded.url;
      }
      heroSlots = await api('/api/admin/hero-banners', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slots: heroSlots.map((item) => ({
            slot: item.slot,
            mediaId: item.mediaId || null,
            alt: item.alt || '',
          })),
        }),
      });
      renderHero();
      heroMessage.textContent =
        'Đã lưu 3 ảnh nổi bật trang chủ và đồng bộ ra trang khách.';
    } catch (error) {
      heroMessage.textContent = error.message;
    } finally {
      heroSaveBtn.disabled = false;
    }
  });

  loadCategories().catch((error) => {
    categoryList.textContent = 'Không tải được danh mục.';
    if (categoryMessage) categoryMessage.textContent = error.message;
  });
  if (!demo)
    loadHero().catch((error) => {
      heroStage.textContent = 'Không tải được ảnh Hero.';
      if (heroMessage) heroMessage.textContent = error.message;
    });

  // Điều hướng 5 Tab độc lập (Sidebar, Mobile Tabs & Cài đặt cửa hàng)
  const mainSections = document.querySelector('#admin-main-sections');
  const productsSection = document.querySelector('#products-section');
  const categoriesSection = document.querySelector('#categories-section');
  const heroSection = document.querySelector('#hero-section');
  const ordersSection = document.querySelector('#orders-section');
  const settingsSection = document.querySelector('#settings-section');
  const pageTitle = document.querySelector('#admin-page-title');
  const topbarFilters = document.querySelector('#admin-topbar-filters');
  const settingsForm = document.querySelector('#settings-form');
  const settingsMessage = document.querySelector('#settings-message');
  const passwordForm = document.querySelector('#password-form');
  const passwordMessage = document.querySelector('#password-message');
  const aboutPreviewImg = document.querySelector('#about-image-preview');
  const aboutFileInput = document.querySelector('#about-image-file');
  const aboutResetBtn = document.querySelector('#about-image-reset');
  const faqList = document.querySelector('#faq-list');
  const faqAddBtn = document.querySelector('#faq-add');
  const faqCount = document.querySelector('#faq-count');
  const mobileTabsBar = document.querySelector('.admin-mobile-tabs');
  const themePreview = document.querySelector('#theme-live-preview');
  const themePreviewBrand = document.querySelector('#theme-preview-brand');
  const themeResetBtn = document.querySelector('#theme-reset-btn');
  const themePresetButtons = document.querySelectorAll('[data-theme-preset]');
  const defaultShipPreview = document.querySelector('#default-ship-preview');
  const freeShipPreview = document.querySelector('#free-ship-preview');

  const currency = new Intl.NumberFormat('vi-VN');
  const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
  const THEME_DEFAULTS = {
    themeBg: '#fff0f5',
    themeSurface: '#ffd9e4',
    themeAccent: '#d92d4c',
    themeInk: '#1f2a55',
    themeFooterBg: '#24294a',
  };
  const THEME_FIELDS = [
    'themeBg',
    'themeSurface',
    'themeAccent',
    'themeInk',
    'themeFooterBg',
  ];
  const THEME_CSS_VARS = {
    themeBg: '--pv-bg',
    themeSurface: '--pv-surface',
    themeAccent: '--pv-accent',
    themeInk: '--pv-ink',
    themeFooterBg: '--pv-footer',
  };

  const tabSections = {
    products: productsSection,
    categories: categoriesSection,
    hero: heroSection,
    orders: ordersSection,
  };
  const tabTitles = {
    products: 'Quản lí shop',
    categories: 'Quản lý danh mục',
    hero: 'Ảnh nổi bật trang chủ',
    orders: 'Quản lý & Xác nhận đơn hàng',
    settings: 'Cài đặt cửa hàng',
  };

  function setActiveNav(key, options = {}) {
    const activeKey = Object.hasOwn(tabTitles, key) ? key : 'products';
    document
      .querySelectorAll(
        '.admin-sidebar [data-admin-nav], .admin-mobile-tabs [data-admin-nav]',
      )
      .forEach((link) => {
        const active = link.dataset.adminNav === activeKey;
        link.classList.toggle('is-active', active);
        if (active) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
        if (
          active &&
          mobileTabsBar &&
          link.classList.contains('admin-mobile-tab')
        ) {
          const offsetLeft =
            link.offsetLeft -
            (mobileTabsBar.clientWidth - link.clientWidth) / 2;
          mobileTabsBar.scrollTo?.({
            left: Math.max(0, offsetLeft),
            behavior: 'smooth',
          });
        }
      });

    const isSettings = activeKey === 'settings';
    if (mainSections) mainSections.hidden = isSettings;
    if (settingsSection) settingsSection.hidden = !isSettings;
    for (const [sectionKey, sectionEl] of Object.entries(tabSections)) {
      if (sectionEl) sectionEl.hidden = sectionKey !== activeKey;
    }
    if (topbarFilters) topbarFilters.hidden = activeKey !== 'products';
    if (pageTitle) pageTitle.textContent = tabTitles[activeKey];

    if (!demo && activeKey === 'settings') {
      loadSettings().catch((error) => {
        if (settingsMessage) settingsMessage.textContent = error.message;
      });
    } else if (!demo && activeKey === 'orders') {
      document.dispatchEvent(new CustomEvent('admin:orders-activated'));
    }

    if (options?.scroll !== false) {
      window.scrollTo?.({ top: 0, behavior: 'smooth' });
    }
  }

  document.querySelectorAll('[data-admin-nav]').forEach((link) => {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      setActiveNav(link.dataset.adminNav);
    });
  });

  document.addEventListener('admin:open-tab', (event) => {
    if (event.detail) setActiveNav(event.detail);
  });

  if (demo) {
    setActiveNav('products', { scroll: false });
    return;
  }

  function syncThemePreview() {
    if (!settingsForm) return;
    const current = {};
    for (const field of THEME_FIELDS) {
      const raw = (settingsForm.elements[field]?.value || '').trim();
      const validHex = HEX_COLOR_RE.test(raw)
        ? raw.toLowerCase()
        : THEME_DEFAULTS[field];
      current[field] = validHex;
      if (themePreview) {
        themePreview.style.setProperty(THEME_CSS_VARS[field], validHex);
      }
    }
    if (themePreviewBrand && settingsForm.elements.shopName) {
      const shopTitle = settingsForm.elements.shopName.value.trim();
      themePreviewBrand.textContent = shopTitle || 'Tiệm Cá Heo ✨';
    }
    themePresetButtons.forEach((btn) => {
      const matches =
        (btn.dataset.bg || '').toLowerCase() === current.themeBg &&
        (btn.dataset.surface || '').toLowerCase() === current.themeSurface &&
        (btn.dataset.accent || '').toLowerCase() === current.themeAccent &&
        (btn.dataset.ink || '').toLowerCase() === current.themeInk &&
        (btn.dataset.footer || '').toLowerCase() === current.themeFooterBg;
      btn.classList.toggle('is-active', matches);
      btn.setAttribute('aria-pressed', String(matches));
    });
  }

  function applyThemeValues(values) {
    if (!settingsForm) return;
    for (const field of THEME_FIELDS) {
      const raw = (values?.[field] || '').trim();
      const hex = HEX_COLOR_RE.test(raw)
        ? raw.toLowerCase()
        : THEME_DEFAULTS[field];
      const textInput = settingsForm.elements[field];
      const colorInput = settingsForm.querySelector(
        `[data-color-picker="${field}"]`,
      );
      if (textInput) {
        textInput.value = hex;
        textInput.classList.remove('is-invalid');
      }
      if (colorInput) colorInput.value = hex;
    }
    syncThemePreview();
  }

  for (const field of THEME_FIELDS) {
    const textInput = settingsForm?.elements[field];
    const colorInput = settingsForm?.querySelector(
      `[data-color-picker="${field}"]`,
    );
    colorInput?.addEventListener('input', () => {
      if (textInput) {
        textInput.value = colorInput.value.toLowerCase();
        textInput.classList.remove('is-invalid');
      }
      syncThemePreview();
    });
    textInput?.addEventListener('input', () => {
      const val = textInput.value.trim();
      if (HEX_COLOR_RE.test(val)) {
        textInput.classList.remove('is-invalid');
        if (colorInput) colorInput.value = val.toLowerCase();
      } else {
        textInput.classList.add('is-invalid');
      }
      syncThemePreview();
    });
    textInput?.addEventListener('blur', () => {
      const val = textInput.value.trim();
      if (HEX_COLOR_RE.test(val)) {
        textInput.value = val.toLowerCase();
        textInput.classList.remove('is-invalid');
      }
    });
  }

  themePresetButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      applyThemeValues({
        themeBg: btn.dataset.bg,
        themeSurface: btn.dataset.surface,
        themeAccent: btn.dataset.accent,
        themeInk: btn.dataset.ink,
        themeFooterBg: btn.dataset.footer,
      });
      if (settingsMessage)
        settingsMessage.textContent =
          'Đã chọn bảng màu xem trước. Bấm "Lưu cài đặt" để áp dụng ra trang khách.';
    });
  });

  themeResetBtn?.addEventListener('click', () => {
    applyThemeValues(THEME_DEFAULTS);
    if (settingsMessage)
      settingsMessage.textContent =
        'Đã khôi phục màu mặc định Hồng Cá Heo. Bấm "Lưu cài đặt" để xác nhận.';
  });

  settingsForm?.elements.shopName?.addEventListener('input', syncThemePreview);

  function parseNonNegativeInt(raw, max) {
    const trimmed = String(raw ?? '').trim();
    if (trimmed === '') return { ok: true, value: '' };
    if (!/^\d+$/.test(trimmed)) return { ok: false };
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > max)
      return { ok: false };
    return { ok: true, value: String(parsed) };
  }

  function updateShippingPreviews() {
    if (!settingsForm) return;
    if (defaultShipPreview && settingsForm.elements.defaultShippingVnd) {
      const res = parseNonNegativeInt(
        settingsForm.elements.defaultShippingVnd.value,
        50_000_000,
      );
      if (!res.ok) {
        defaultShipPreview.textContent =
          'Nhập số nguyên VND từ 0 đến 50.000.000.';
      } else if (res.value === '') {
        defaultShipPreview.textContent =
          'Để trống: đơn mới hiển thị "Chờ tiệm báo phí ship".';
      } else if (Number(res.value) === 0) {
        defaultShipPreview.textContent = 'Miễn phí vận chuyển mặc định (0₫).';
      } else {
        defaultShipPreview.textContent = `Phí ship mặc định: ${currency.format(Number(res.value))}₫`;
      }
    }
    if (freeShipPreview && settingsForm.elements.freeShipMinVnd) {
      const res = parseNonNegativeInt(
        settingsForm.elements.freeShipMinVnd.value,
        500_000_000,
      );
      if (!res.ok) {
        freeShipPreview.textContent =
          'Nhập số nguyên VND từ 0 đến 500.000.000.';
      } else if (res.value === '') {
        freeShipPreview.textContent =
          'Để trống: không tự động miễn phí ship theo giá trị đơn.';
      } else {
        freeShipPreview.textContent = `Miễn phí ship cho đơn từ ${currency.format(Number(res.value))}₫ trở lên.`;
      }
    }
  }

  settingsForm?.elements.defaultShippingVnd?.addEventListener(
    'input',
    updateShippingPreviews,
  );
  settingsForm?.elements.freeShipMinVnd?.addEventListener(
    'input',
    updateShippingPreviews,
  );

  function revokeAboutBlob() {
    if (aboutPreviewBlobUrl) {
      window.URL?.revokeObjectURL?.(aboutPreviewBlobUrl);
      aboutPreviewBlobUrl = '';
    }
  }

  function renderAboutPreview(url) {
    if (!aboutPreviewImg) return;
    aboutPreviewImg.src = resolveUrl(url || DEFAULT_ABOUT_IMAGE);
  }

  aboutFileInput?.addEventListener('change', () => {
    const file = aboutFileInput.files?.[0];
    aboutFileInput.value = '';
    if (!file) return;
    if (
      !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
      file.size > 10 * 1024 * 1024
    ) {
      if (settingsMessage)
        settingsMessage.textContent =
          'Ảnh phải là JPEG, PNG hoặc WebP và không quá 10 MB.';
      return;
    }
    revokeAboutBlob();
    pendingAboutFile = file;
    aboutPreviewBlobUrl = window.URL?.createObjectURL?.(file) || '';
    renderAboutPreview(aboutPreviewBlobUrl || DEFAULT_ABOUT_IMAGE);
    if (settingsMessage)
      settingsMessage.textContent =
        'Đã chọn ảnh đại diện mới. Bấm "Lưu cài đặt" để áp dụng.';
  });

  aboutResetBtn?.addEventListener('click', () => {
    revokeAboutBlob();
    pendingAboutFile = null;
    if (settingsForm?.elements.aboutMediaId)
      settingsForm.elements.aboutMediaId.value = '';
    renderAboutPreview(DEFAULT_ABOUT_IMAGE);
    if (settingsMessage)
      settingsMessage.textContent =
        'Đã chọn ảnh mặc định. Bấm "Lưu cài đặt" để xác nhận.';
  });

  function renderFaqList() {
    if (!faqList) return;
    faqList.replaceChildren();
    if (faqCount)
      faqCount.textContent = `${faqItems.length} / ${MAX_FAQ} câu hỏi`;
    if (faqAddBtn) faqAddBtn.disabled = faqItems.length >= MAX_FAQ;

    if (!faqItems.length) {
      const empty = document.createElement('p');
      empty.className = 'admin-hint';
      empty.textContent =
        'Chưa có câu hỏi nào. Bấm "+ Thêm câu hỏi" để tạo mới.';
      faqList.appendChild(empty);
      return;
    }

    faqItems.forEach((item, index) => {
      const card = document.createElement('div');
      card.className = 'admin-faq-item';

      const topBar = document.createElement('div');
      topBar.className = 'admin-faq-item__head';
      const title = document.createElement('strong');
      title.textContent = `Câu hỏi ${index + 1}`;
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'admin-faq-remove';
      removeBtn.textContent = 'Xóa';
      removeBtn.setAttribute('aria-label', `Xóa câu hỏi ${index + 1}`);
      removeBtn.addEventListener('click', () => {
        faqItems.splice(index, 1);
        renderFaqList();
      });
      topBar.append(title, removeBtn);

      const qLabel = document.createElement('label');
      qLabel.textContent = 'Câu hỏi';
      const qInput = document.createElement('input');
      qInput.type = 'text';
      qInput.maxLength = 240;
      qInput.required = true;
      qInput.placeholder = 'VD: Thời gian giao hàng mất bao lâu?';
      qInput.value = item.q;
      qInput.addEventListener('input', () => {
        faqItems[index].q = qInput.value;
      });
      qLabel.appendChild(qInput);

      const aLabel = document.createElement('label');
      aLabel.textContent = 'Câu trả lời';
      const aInput = document.createElement('textarea');
      aInput.maxLength = 1000;
      aInput.rows = 2;
      aInput.required = true;
      aInput.placeholder = 'Nhập câu trả lời rõ ràng cho khách hàng…';
      aInput.value = item.a;
      aInput.addEventListener('input', () => {
        faqItems[index].a = aInput.value;
      });
      aLabel.appendChild(aInput);

      card.append(topBar, qLabel, aLabel);
      faqList.appendChild(card);
    });
  }

  faqAddBtn?.addEventListener('click', () => {
    if (faqItems.length >= MAX_FAQ) return;
    faqItems.push({ q: '', a: '' });
    renderFaqList();
    const inputs = faqList?.querySelectorAll('.admin-faq-item input');
    inputs?.[inputs.length - 1]?.focus();
  });

  async function loadSettings() {
    if (!settingsForm) return;
    const data = await api('/api/admin/settings');
    revokeAboutBlob();
    pendingAboutFile = null;
    for (const key of [
      'shopName',
      'heroTitle',
      'heroSubtitle',
      'contactFacebookName',
      'contactFacebookUrl',
      'contactInstagramName',
      'contactInstagramUrl',
      'contactPhone',
      'aboutTitle',
      'aboutBody',
      'aboutMediaId',
    ]) {
      if (settingsForm.elements[key])
        settingsForm.elements[key].value = data[key] || '';
    }
    if (settingsForm.elements.defaultShippingVnd) {
      settingsForm.elements.defaultShippingVnd.value =
        data.defaultShippingVnd == null ? '' : String(data.defaultShippingVnd);
    }
    if (settingsForm.elements.freeShipMinVnd) {
      settingsForm.elements.freeShipMinVnd.value =
        data.freeShipMinVnd == null ? '' : String(data.freeShipMinVnd);
    }
    applyThemeValues(data);
    updateShippingPreviews();
    renderAboutPreview(data.aboutImageUrl || DEFAULT_ABOUT_IMAGE);
    faqItems = Array.isArray(data.faq)
      ? data.faq
          .slice(0, MAX_FAQ)
          .map((item) => ({ q: item?.q || '', a: item?.a || '' }))
      : [];
    renderFaqList();
  }

  settingsForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const normalizedFaq = faqItems.map((item) => ({
      q: item.q.trim(),
      a: item.a.trim(),
    }));
    if (normalizedFaq.some((item) => !item.q || !item.a)) {
      if (settingsMessage)
        settingsMessage.textContent =
          'Mỗi câu hỏi FAQ cần nhập đủ cả Câu hỏi và Câu trả lời (hoặc xóa dòng trống).';
      return;
    }

    const themePayload = {};
    for (const field of THEME_FIELDS) {
      const input = settingsForm.elements[field];
      const raw = (input?.value || '').trim();
      if (!HEX_COLOR_RE.test(raw)) {
        input?.classList.add('is-invalid');
        input?.focus();
        if (settingsMessage)
          settingsMessage.textContent =
            'Mã màu giao diện phải theo định dạng #RRGGBB (VD: #fff0f5).';
        return;
      }
      input?.classList.remove('is-invalid');
      themePayload[field] = raw.toLowerCase();
    }

    const defaultShipCheck = parseNonNegativeInt(
      settingsForm.elements.defaultShippingVnd?.value,
      50_000_000,
    );
    if (!defaultShipCheck.ok) {
      settingsForm.elements.defaultShippingVnd?.focus();
      if (settingsMessage)
        settingsMessage.textContent =
          'Phí ship mặc định phải là số nguyên VND từ 0 đến 50.000.000 (hoặc để trống).';
      return;
    }

    const freeShipCheck = parseNonNegativeInt(
      settingsForm.elements.freeShipMinVnd?.value,
      500_000_000,
    );
    if (!freeShipCheck.ok) {
      settingsForm.elements.freeShipMinVnd?.focus();
      if (settingsMessage)
        settingsMessage.textContent =
          'Ngưỡng miễn phí ship phải là số nguyên VND từ 0 đến 500.000.000 (hoặc để trống).';
      return;
    }

    const submitBtns = document.querySelectorAll(
      'button[form="settings-form"][type="submit"], #settings-form button[type="submit"]',
    );
    submitBtns.forEach((btn) => {
      btn.disabled = true;
    });
    if (settingsMessage) settingsMessage.textContent = 'Đang lưu cài đặt…';
    let newlyUploadedId = null;
    try {
      if (pendingAboutFile) {
        const formData = new FormData();
        formData.append('file', pendingAboutFile);
        const uploaded = await api('/api/admin/media?purpose=hero', {
          method: 'POST',
          body: formData,
        });
        newlyUploadedId = uploaded.id;
        revokeAboutBlob();
        pendingAboutFile = null;
        if (settingsForm.elements.aboutMediaId)
          settingsForm.elements.aboutMediaId.value = uploaded.id;
        renderAboutPreview(uploaded.url);
      }

      const payload = {};
      for (const key of [
        'shopName',
        'heroTitle',
        'heroSubtitle',
        'contactFacebookName',
        'contactFacebookUrl',
        'contactInstagramName',
        'contactInstagramUrl',
        'contactPhone',
        'aboutTitle',
        'aboutBody',
        'aboutMediaId',
      ]) {
        if (settingsForm.elements[key])
          payload[key] = settingsForm.elements[key].value.trim();
      }
      Object.assign(payload, themePayload);
      payload.defaultShippingVnd = defaultShipCheck.value;
      payload.freeShipMinVnd = freeShipCheck.value;
      payload.faq = normalizedFaq;

      const updated = await api('/api/admin/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (settingsForm.elements.aboutMediaId)
        settingsForm.elements.aboutMediaId.value = updated.aboutMediaId || '';
      if (settingsForm.elements.defaultShippingVnd) {
        settingsForm.elements.defaultShippingVnd.value =
          updated.defaultShippingVnd == null
            ? ''
            : String(updated.defaultShippingVnd);
      }
      if (settingsForm.elements.freeShipMinVnd) {
        settingsForm.elements.freeShipMinVnd.value =
          updated.freeShipMinVnd == null ? '' : String(updated.freeShipMinVnd);
      }
      applyThemeValues(updated);
      updateShippingPreviews();
      renderAboutPreview(updated.aboutImageUrl || DEFAULT_ABOUT_IMAGE);
      faqItems = Array.isArray(updated.faq)
        ? updated.faq
            .slice(0, MAX_FAQ)
            .map((item) => ({ q: item?.q || '', a: item?.a || '' }))
        : normalizedFaq;
      renderFaqList();
      if (settingsMessage)
        settingsMessage.textContent =
          'Đã lưu cài đặt cửa hàng và đồng bộ ra trang khách.';
    } catch (error) {
      if (newlyUploadedId) {
        try {
          await api(`/api/admin/media/${newlyUploadedId}`, {
            method: 'DELETE',
          });
          if (settingsForm.elements.aboutMediaId)
            settingsForm.elements.aboutMediaId.value = '';
        } catch {
          // Giữ mediaId vừa upload để thử lại mà không tải trùng
        }
      }
      if (settingsMessage) settingsMessage.textContent = error.message;
    } finally {
      submitBtns.forEach((btn) => {
        btn.disabled = false;
      });
    }
  });

  passwordForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submitBtn = passwordForm.querySelector('[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    if (passwordMessage)
      passwordMessage.textContent = 'Đang cập nhật mật khẩu…';
    try {
      await api('/api/admin/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword: passwordForm.elements.currentPassword.value,
          newPassword: passwordForm.elements.newPassword.value,
        }),
      });
      passwordForm.reset();
      if (passwordMessage)
        passwordMessage.textContent = 'Đã cập nhật mật khẩu quản trị.';
    } catch (error) {
      if (passwordMessage) passwordMessage.textContent = error.message;
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  setActiveNav('products', { scroll: false });
  loadSettings().catch(() => {});
})();
