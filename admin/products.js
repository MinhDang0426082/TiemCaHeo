(() => {
  'use strict';
  const form = document.querySelector('#product-form');
  if (!form || window.location.hostname.endsWith('.github.io')) return;
  const list = document.querySelector('#product-list');
  const message = document.querySelector('#message');
  const preview = document.querySelector('#image-preview');
  const slotsRoot = document.querySelector('#image-slots');
  const filter = document.querySelector('#product-filter');
  const title = document.querySelector('#form-title');
  const count = document.querySelector('#product-count');
  const artChoices = document.querySelector('#art-choices');
  const validImage = /^\/media\/[a-f0-9-]{36}\.webp$/;
  const MAX_IMAGES = 3;
  let products = [];
  // Mỗi phần tử trong slots: { mediaId: string|null, url: string, file: File|null }
  let slots = [];

  function notify(text) {
    message.textContent = text;
  }

  async function api(path, options) {
    const response = await fetch(path, options);
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.error || `Yêu cầu thất bại (${response.status}).`);
    }
    return response.status === 204 ? null : response.json();
  }

  function revokeSlotUrl(slot) {
    if (slot?.file && slot.url?.startsWith('blob:')) {
      window.URL?.revokeObjectURL?.(slot.url);
    }
  }

  function clearSlots() {
    for (const slot of slots) revokeSlotUrl(slot);
    slots = [];
    syncMediaHidden();
  }

  function syncMediaHidden() {
    form.elements.mediaId.value = slots[0]?.mediaId || '';
  }

  function artPreview(key, target) {
    if (!key || typeof ART === 'undefined' || !Object.hasOwn(ART, key)) return;
    const template = document.createElement('template');
    template.innerHTML = ART[key];
    const drawing = template.content.firstElementChild;
    if (!drawing) return;
    for (const image of drawing.querySelectorAll('image')) {
      const src = image.getAttribute('href');
      if (src?.startsWith('img/')) {
        image.setAttribute('href', `/${src}`);
        image.setAttribute('xlink:href', `/${src}`);
      }
    }
    target.appendChild(drawing);
  }

  function renderSlots() {
    if (!slotsRoot) return;
    slotsRoot.replaceChildren();
    for (let i = 0; i < MAX_IMAGES; i++) {
      const slot = slots[i];
      const box = document.createElement('div');
      box.className = 'image-slot' + (i === 0 ? ' is-primary' : '');
      const label = document.createElement('span');
      label.className = 'image-slot__badge';
      label.textContent = i === 0 ? 'Ảnh chính' : `Ảnh phụ ${i}`;
      box.appendChild(label);

      const thumb = document.createElement('div');
      thumb.className = 'image-slot__thumb';
      if (slot) {
        const img = document.createElement('img');
        img.src = slot.url;
        img.alt = i === 0 ? 'Ảnh đại diện chính' : `Ảnh phụ ${i}`;
        thumb.appendChild(img);
      } else {
        const addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'image-slot__add';
        addBtn.textContent = '+';
        addBtn.setAttribute('aria-label', `Thêm ảnh vào vị trí ${i + 1}`);
        addBtn.addEventListener('click', () => form.elements.file.click());
        thumb.appendChild(addBtn);
      }
      box.appendChild(thumb);

      if (slot) {
        const controls = document.createElement('div');
        controls.className = 'image-slot__actions';
        if (i > 0) {
          const promote = document.createElement('button');
          promote.type = 'button';
          promote.textContent = 'Đặt chính';
          promote.setAttribute('aria-label', `Đặt ảnh ${i + 1} làm ảnh chính`);
          promote.addEventListener('click', () => {
            const [picked] = slots.splice(i, 1);
            slots.unshift(picked);
            syncMediaHidden();
            updatePreview();
          });
          controls.appendChild(promote);
        }
        const del = document.createElement('button');
        del.type = 'button';
        del.textContent = '×';
        del.setAttribute('aria-label', `Xóa ảnh vị trí ${i + 1}`);
        del.addEventListener('click', () => {
          revokeSlotUrl(slot);
          slots.splice(i, 1);
          syncMediaHidden();
          updatePreview();
        });
        controls.appendChild(del);
        box.appendChild(controls);
      }
      slotsRoot.appendChild(box);
    }
  }

  function updatePreview() {
    preview.replaceChildren();
    if (slots[0]) {
      const img = document.createElement('img');
      img.src = slots[0].url;
      img.alt = form.elements.nameVi.value
        ? `Ảnh hiện tại của ${form.elements.nameVi.value}`
        : 'Ảnh mới đang chọn';
      preview.appendChild(img);
    } else {
      artPreview(form.elements.art.value, preview);
    }
    renderSlots();
    for (const button of artChoices.querySelectorAll('[data-art]'))
      button.setAttribute(
        'aria-pressed',
        String(button.dataset.art === form.elements.art.value),
      );
  }

  function updateTitle() {
    title.textContent = form.elements.dbId.value
      ? `Đang sửa: ${form.elements.nameVi.value}`
      : 'Thêm sản phẩm mới';
  }

  function updatePrice() {
    const value = Number(form.elements.priceVnd.value);
    document.querySelector('#price-preview').textContent =
      value > 0 ? `${new Intl.NumberFormat('vi-VN').format(value)}đ` : '';
  }

  function populateCategories(categories) {
    const select = form.elements.category;
    if (!select || !Array.isArray(categories)) return;
    const current = select.value;
    select.replaceChildren();
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = 'Chưa phân loại';
    select.appendChild(empty);
    for (const cat of categories) {
      const option = document.createElement('option');
      option.value = cat.slug;
      option.textContent = cat.name;
      select.appendChild(option);
    }
    if (categories.some((cat) => cat.slug === current)) select.value = current;
  }

  function edit(product) {
    clearSlots();
    form.elements.dbId.value = product.dbId;
    const mediaIds = Array.isArray(product.mediaIds)
      ? product.mediaIds
      : product.mediaId
        ? [product.mediaId]
        : [];
    const urls = Array.isArray(product.images)
      ? product.images
      : product.imageUrl
        ? [product.imageUrl]
        : [];
    slots = mediaIds
      .slice(0, MAX_IMAGES)
      .map((id, index) => ({
        mediaId: id,
        url: urls[index] || `/media/${id}.webp`,
        file: null,
      }))
      .filter((item) => validImage.test(item.url));
    syncMediaHidden();
    for (const key of [
      'nameVi',
      'taglineVi',
      'descVi',
      'art',
      'link',
      'status',
      'category',
    ])
      if (form.elements[key]) form.elements[key].value = product[key] || '';
    if (form.elements.outOfStock)
      form.elements.outOfStock.checked = Boolean(product.outOfStock);
    form.elements.priceVnd.value = product.priceVnd;
    form.elements.specs.value = (product.specs || []).join('\n');
    form.elements.file.value = '';
    updatePreview();
    updateTitle();
    updatePrice();
    render();
    notify('');
    form.elements.nameVi.focus();
    if (window.matchMedia?.('(min-width: 1024px)').matches)
      form.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function render() {
    list.replaceChildren();
    const published = products.filter(
      (product) => product.status === 'published',
    ).length;
    document.querySelector('#overview-count').textContent =
      `${products.length} sản phẩm`;
    document.querySelector('#overview-status').textContent =
      `${published} xuất bản · ${products.length - published} nháp`;
    const filterStatus = filter ? filter.value : '';
    const visible = products.filter(
      (product) => !filterStatus || product.status === filterStatus,
    );
    count.textContent = `${visible.length} / ${products.length} sản phẩm`;
    if (!visible.length) {
      list.textContent = products.length
        ? 'Không tìm thấy sản phẩm.'
        : 'Chưa có sản phẩm.';
      return;
    }
    for (const product of visible) {
      const row = document.createElement('div');
      row.className = 'admin-product';
      if (String(product.dbId) === form.elements.dbId.value)
        row.classList.add('is-editing');
      const photo = document.createElement('div');
      photo.className = 'product-photo';
      const cover = product.images?.[0] || product.imageUrl;
      if (cover && validImage.test(cover)) {
        const img = document.createElement('img');
        img.src = cover;
        img.alt = '';
        photo.appendChild(img);
      } else artPreview(product.art, photo);
      const details = document.createElement('div');
      details.className = 'product-meta';
      const name = document.createElement('strong');
      name.textContent = product.nameVi;
      const metaSub = document.createElement('small');
      const imgCount = product.images?.length || (product.imageUrl ? 1 : 0);
      metaSub.textContent = imgCount
        ? `${imgCount} ảnh · ${product.slug}`
        : product.slug;
      details.append(name, metaSub);
      const price = document.createElement('div');
      price.className = 'product-price';
      price.textContent =
        product.price ||
        `${new Intl.NumberFormat('vi-VN').format(product.priceVnd)}đ`;
      const statusWrap = document.createElement('div');
      statusWrap.className = 'product-status-wrap';
      const status = document.createElement('span');
      status.className = 'product-status';
      status.dataset.status = product.status;
      status.textContent =
        product.status === 'published' ? 'Đang xuất bản' : 'Đang ẩn';
      statusWrap.appendChild(status);
      if (product.outOfStock) {
        const oos = document.createElement('span');
        oos.className = 'product-oos-badge';
        oos.textContent = 'Hết hàng';
        statusWrap.appendChild(oos);
      }
      const label = document.createElement('span');
      label.textContent = product.outOfStock
        ? `${product.nameVi} · ${price.textContent} · ${status.textContent} · Hết hàng`
        : `${product.nameVi} · ${price.textContent} · ${status.textContent}`;
      const actions = document.createElement('div');
      actions.className = 'product-actions';
      const select = document.createElement('button');
      select.type = 'button';
      select.textContent = 'Sửa';
      select.setAttribute('aria-label', `Sửa ${product.nameVi}`);
      select.addEventListener('click', () => edit(product));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Xóa';
      remove.setAttribute('aria-label', `Xóa ${product.nameVi}`);
      remove.addEventListener('click', async () => {
        if (!window.confirm(`Xóa ${product.nameVi}?`)) return;
        try {
          await api(`/api/admin/products/${product.dbId}`, {
            method: 'DELETE',
          });
          if (form.elements.dbId.value === String(product.dbId)) reset();
          await load();
          notify('Đã xóa sản phẩm.');
        } catch (error) {
          notify(error.message);
        }
      });
      actions.append(select, remove);
      row.append(label, photo, details, price, statusWrap, actions);
      list.appendChild(row);
    }
  }

  async function load() {
    products = await api('/api/admin/products');
    render();
  }

  function reset() {
    clearSlots();
    form.reset();
    form.elements.dbId.value = '';
    form.elements.mediaId.value = '';
    if (form.elements.outOfStock) form.elements.outOfStock.checked = false;
    updatePreview();
    updateTitle();
    updatePrice();
    render();
    notify('');
    form.elements.nameVi.focus();
  }

  function appendFiles(fileList) {
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;
    let skipped = 0;
    for (const file of incoming) {
      if (slots.length >= MAX_IMAGES) {
        skipped++;
        continue;
      }
      if (
        !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
        file.size > 10 * 1024 * 1024
      ) {
        notify('Ảnh phải là JPEG, PNG hoặc WebP và không quá 10 MB.');
        continue;
      }
      const previewUrl =
        typeof window.URL?.createObjectURL === 'function'
          ? window.URL.createObjectURL(file)
          : '';
      slots.push({ mediaId: null, url: previewUrl, file });
    }
    if (skipped > 0) notify(`Mỗi sản phẩm chỉ lưu tối đa ${MAX_IMAGES} ảnh.`);
    updatePreview();
  }

  document.querySelector('#new-product').addEventListener('click', reset);
  document.querySelector('#remove-image').addEventListener('click', () => {
    clearSlots();
    form.elements.file.value = '';
    updatePreview();
    notify('Ảnh sẽ được gỡ khi lưu sản phẩm.');
  });
  filter?.addEventListener('change', render);
  document.addEventListener('admin:categories-updated', (event) => {
    populateCategories(event.detail);
  });
  form.elements.nameVi.addEventListener('input', updateTitle);
  form.elements.priceVnd.addEventListener('input', updatePrice);
  form.elements.art.addEventListener('change', () => {
    clearSlots();
    form.elements.file.value = '';
    updatePreview();
  });
  form.elements.file.addEventListener('change', () => {
    appendFiles(form.elements.file.files);
    form.elements.file.value = '';
  });

  for (const option of form.elements.art.options) {
    if (!option.value) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'admin-thumbnail';
    button.dataset.art = option.value;
    button.setAttribute('aria-label', `Chọn hình ${option.textContent}`);
    artPreview(option.value, button);
    button.addEventListener('click', () => {
      form.elements.art.value = option.value;
      form.elements.art.dispatchEvent(new Event('change', { bubbles: true }));
    });
    artChoices.appendChild(button);
  }
  const addImage = document.createElement('button');
  addImage.type = 'button';
  addImage.className = 'admin-thumbnail';
  addImage.textContent = '+';
  addImage.setAttribute('aria-label', 'Chọn ảnh mới');
  addImage.addEventListener('click', () => form.elements.file.click());
  artChoices.appendChild(addImage);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submit = form.querySelector('[type="submit"]');
    submit.disabled = true;
    notify('Đang lưu sản phẩm…');
    // Hỗ trợ trường hợp test gán file trực tiếp mà không bắn sự kiện change
    if (form.elements.file.files?.length) {
      appendFiles(form.elements.file.files);
      form.elements.file.value = '';
    }
    const newlyUploaded = [];
    const previousSlots = slots.map((slot) => ({ ...slot }));
    try {
      for (const slot of slots) {
        if (slot.mediaId || !slot.file) continue;
        if (
          !['image/jpeg', 'image/png', 'image/webp'].includes(slot.file.type) ||
          slot.file.size > 10 * 1024 * 1024
        )
          throw new Error(
            'Ảnh phải là JPEG, PNG hoặc WebP và không quá 10 MB.',
          );
        const data = new FormData();
        data.append('file', slot.file);
        const uploaded = await api('/api/admin/media', {
          method: 'POST',
          body: data,
        });
        newlyUploaded.push({ slot, uploaded });
        slot.mediaId = uploaded.id;
        slot.uploadedUrl = uploaded.url;
      }
      syncMediaHidden();
      const id = form.elements.dbId.value;
      const payload = {};
      for (const key of [
        'nameVi',
        'taglineVi',
        'descVi',
        'art',
        'link',
        'status',
        'category',
      ])
        if (form.elements[key]) payload[key] = form.elements[key].value.trim();
      payload.priceVnd = Number(form.elements.priceVnd.value);
      if (form.elements.outOfStock)
        payload.outOfStock = Boolean(form.elements.outOfStock.checked);
      payload.specs = form.elements.specs.value
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const mediaIds = slots
        .map((slot) => slot.mediaId)
        .filter(Boolean)
        .slice(0, MAX_IMAGES);
      payload.mediaIds = mediaIds;
      payload.mediaId = mediaIds[0] || null;
      const saved = await api(
        id ? `/api/admin/products/${id}` : '/api/admin/products',
        {
          method: id ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
      );
      for (const { slot, uploaded } of newlyUploaded) {
        revokeSlotUrl(slot);
        slot.file = null;
        slot.url = uploaded.url;
      }
      form.elements.dbId.value = saved.dbId;
      syncMediaHidden();
      await load();
      updatePreview();
      updateTitle();
      notify('Đã lưu sản phẩm.');
    } catch (error) {
      if (newlyUploaded.length) {
        let cleanupFailed = false;
        for (const { slot, uploaded } of newlyUploaded) {
          try {
            await api(`/api/admin/media/${uploaded.id}`, { method: 'DELETE' });
            slot.mediaId = null;
            delete slot.uploadedUrl;
          } catch {
            cleanupFailed = true;
            revokeSlotUrl(slot);
            slot.file = null;
            slot.url = uploaded.url;
          }
        }
        syncMediaHidden();
        if (cleanupFailed) {
          updatePreview();
          notify(
            'Không dọn được ảnh vừa tải. Vui lòng kiểm tra lại trước khi thử lại.',
          );
          return;
        }
        // Khôi phục mediaId cũ cho form khi rollback sạch
        if (!slots.some((slot) => slot.mediaId) && previousSlots[0]?.mediaId)
          form.elements.mediaId.value = previousSlots[0].mediaId;
        updatePreview();
      }
      notify(error.message || 'Không kết nối được máy chủ.');
    } finally {
      submit.disabled = false;
    }
  });

  updatePreview();
  load().catch((error) => {
    list.textContent = 'Không tải được danh sách sản phẩm.';
    notify(error.message || 'Không kết nối được máy chủ.');
  });
})();
