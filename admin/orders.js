(() => {
  'use strict';
  const list = document.querySelector('#order-list');
  if (!list || window.location.hostname.endsWith('.github.io')) return;
  const detail = document.querySelector('#order-detail');
  const content = document.querySelector('#order-detail-content');
  const actions = document.querySelector('#order-actions');
  const message = document.querySelector('#order-message');
  const previous = document.querySelector('#orders-prev');
  const next = document.querySelector('#orders-next');
  const badgeDesktop = document.querySelector('#order-badge');
  const badgeMobile = document.querySelector('#order-badge-mobile');
  const toastRoot = document.querySelector('#admin-toast-root');
  const liveStatus = document.querySelector('#order-live-status');
  const soundToggleBtn = document.querySelector('#order-sound-toggle');
  const kpiPending = document.querySelector('#kpi-pending');
  const kpiShipping = document.querySelector('#kpi-shipping');
  const kpiRevenue = document.querySelector('#kpi-revenue');
  const filterGroup = document.querySelector('#order-status-filters');
  const kpiFilterButtons = document.querySelectorAll('[data-kpi-filter]');
  const searchInput = document.querySelector('#order-search');
  const copyBtn = document.querySelector('#order-copy-info');
  const closeBtn = document.querySelector('#order-detail-close');

  const currency = new Intl.NumberFormat('vi-VN');
  const validImage = /^\/media\/[a-f0-9-]{36}\.webp$/;
  const SOUND_STORAGE_KEY = 'tiemcaheo_admin_order_sound';
  const statusNames = {
    PENDING_CONFIRMATION: 'Mới · Chờ xác nhận',
    CONFIRMED: 'Đã xác nhận',
    SHIPPING: 'Đang giao',
    COMPLETED: 'Hoàn thành',
    CANCELLED: 'Đã hủy',
  };
  const transitions = {
    PENDING_CONFIRMATION: ['CONFIRMED', 'CANCELLED'],
    CONFIRMED: ['SHIPPING', 'COMPLETED', 'CANCELLED'],
    SHIPPING: ['COMPLETED', 'CANCELLED'],
  };

  let page = 1;
  let statusFilter = '';
  let searchQuery = '';
  let searchTimer = null;
  let selectedId = null;
  let currentOrder = null;
  let copyTimer = null;
  let knownOrderIds = new Set();
  let initialized = false;
  let soundEnabled = readSoundPreference();
  let audioCtx = null;

  function readSoundPreference() {
    try {
      return window.localStorage?.getItem(SOUND_STORAGE_KEY) !== 'off';
    } catch {
      return true;
    }
  }

  function writeSoundPreference(enabled) {
    try {
      window.localStorage?.setItem(SOUND_STORAGE_KEY, enabled ? 'on' : 'off');
    } catch {
      // Bỏ qua khi storage bị chặn
    }
  }

  function renderSoundToggle() {
    if (!soundToggleBtn) return;
    soundToggleBtn.setAttribute('aria-pressed', String(soundEnabled));
    soundToggleBtn.classList.toggle('is-muted', !soundEnabled);
    soundToggleBtn.textContent = soundEnabled ? 'Âm báo: Bật' : 'Âm báo: Tắt';
  }

  function getAudioContext() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playOrderDing(force = false) {
    if (!force && !soundEnabled) return;
    try {
      const ctx = getAudioContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      const notes = [
        { freq: 1318.5, start: 0, dur: 0.16, gain: 0.14 },
        { freq: 1975.5, start: 0.08, dur: 0.28, gain: 0.12 },
      ];
      for (const note of notes) {
        const osc = ctx.createOscillator();
        const gainNode = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(note.freq, now + note.start);
        gainNode.gain.setValueAtTime(0.0001, now + note.start);
        gainNode.gain.exponentialRampToValueAtTime(
          note.gain,
          now + note.start + 0.015,
        );
        gainNode.gain.exponentialRampToValueAtTime(
          0.0001,
          now + note.start + note.dur,
        );
        osc.connect(gainNode);
        gainNode.connect(ctx.destination);
        osc.start(now + note.start);
        osc.stop(now + note.start + note.dur + 0.02);
      }
    } catch {
      // Bỏ qua khi trình duyệt chặn Web Audio API
    }
  }

  if (soundToggleBtn) {
    renderSoundToggle();
    soundToggleBtn.addEventListener('click', () => {
      soundEnabled = !soundEnabled;
      writeSoundPreference(soundEnabled);
      renderSoundToggle();
      if (soundEnabled) playOrderDing(true);
    });
  }

  document.addEventListener(
    'pointerdown',
    () => {
      if (soundEnabled) getAudioContext();
    },
    { once: true },
  );

  async function api(path, options) {
    const response = await fetch(path, options);
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error || `Yêu cầu thất bại (${response.status}).`);
    }
    return response.json();
  }

  function updateBadges(pendingCount) {
    const count = Number(pendingCount) || 0;
    for (const badge of [badgeDesktop, badgeMobile]) {
      if (!badge) continue;
      badge.textContent = String(count);
      badge.hidden = count <= 0;
    }
  }

  function updateKpis(summary) {
    if (!summary) return;
    if (kpiPending)
      kpiPending.textContent = String(Number(summary.pendingCount) || 0);
    if (kpiShipping)
      kpiShipping.textContent = String(Number(summary.shippingCount) || 0);
    if (kpiRevenue)
      kpiRevenue.textContent = `${currency.format(Number(summary.completedRevenueVnd) || 0)}₫`;
  }

  function money(value) {
    return value == null ? 'Chưa tính' : `${currency.format(value)}₫`;
  }

  function line(parent, label, value, className = '') {
    const paragraph = document.createElement('p');
    if (className) paragraph.className = className;
    const strong = document.createElement('strong');
    strong.textContent = `${label}: `;
    const valNode = document.createElement('span');
    valNode.textContent = String(value || '—');
    paragraph.append(strong, valNode);
    parent.append(paragraph);
    return valNode;
  }

  function artThumb(key, target) {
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

  function formatOrderCopyText(order) {
    const itemsText = (order.items || [])
      .map(
        (item, index) =>
          `  ${index + 1}. ${item.productName} × ${item.quantity} (${money(item.unitPriceVnd * item.quantity)})`,
      )
      .join('\n');
    const shippingText =
      order.shippingVnd != null ? money(order.shippingVnd) : 'Chưa tính';
    const totalText = money(order.totalVnd ?? order.subtotalVnd);
    return [
      `Mã đơn: ${order.orderCode}`,
      `Người nhận: ${order.buyerName}`,
      `SĐT: ${order.buyerPhone}`,
      `Địa chỉ: ${order.deliveryAddress}`,
      `Ghi chú: ${order.note || 'Không có'}`,
      'Sản phẩm:',
      itemsText,
      `Tạm tính: ${money(order.subtotalVnd)}`,
      `Phí ship: ${shippingText}`,
      `Tổng cộng: ${totalText}`,
    ].join('\n');
  }

  async function copyText(text) {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const helper = document.createElement('textarea');
    helper.value = text;
    helper.setAttribute('readonly', '');
    helper.style.position = 'fixed';
    helper.style.opacity = '0';
    document.body.appendChild(helper);
    helper.select();
    document.execCommand('copy');
    helper.remove();
  }

  copyBtn?.addEventListener('click', async () => {
    if (!currentOrder) return;
    try {
      await copyText(formatOrderCopyText(currentOrder));
      clearTimeout(copyTimer);
      copyBtn.textContent = 'Đã copy!';
      copyBtn.classList.add('is-copied');
      copyTimer = setTimeout(() => {
        copyBtn.textContent = 'Copy thông tin giao hàng';
        copyBtn.classList.remove('is-copied');
      }, 2200);
    } catch {
      message.textContent = 'Không thể sao chép tự động trên trình duyệt này.';
    }
  });

  function parseShippingInput(raw) {
    const trimmed = String(raw ?? '').trim();
    if (trimmed === '') return { ok: true, value: null };
    if (!/^\d+$/.test(trimmed)) {
      return {
        ok: false,
        error: 'Phí vận chuyển phải là số nguyên VND từ 0 đến 50.000.000.',
      };
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > 50_000_000) {
      return {
        ok: false,
        error: 'Phí vận chuyển phải là số nguyên VND từ 0 đến 50.000.000.',
      };
    }
    return { ok: true, value: parsed };
  }

  function syncSelectedRow() {
    for (const row of list.querySelectorAll('.order-row')) {
      row.classList.toggle(
        'is-selected',
        selectedId != null && row.dataset.orderId === String(selectedId),
      );
    }
  }

  function showOrderToast(order) {
    if (!toastRoot || !order) return;
    const toast = document.createElement('div');
    toast.className = 'admin-toast';
    const text = document.createElement('p');
    text.textContent = `Đơn hàng mới ${order.orderCode} từ ${order.buyerName} — ${money(order.subtotalVnd)}`;
    const controls = document.createElement('div');
    controls.className = 'admin-toast__actions';
    const viewBtn = document.createElement('button');
    viewBtn.type = 'button';
    viewBtn.className = 'btn btn--primary';
    viewBtn.textContent = 'Xem ngay';
    viewBtn.addEventListener('click', () => {
      toast.remove();
      document.dispatchEvent(
        new CustomEvent('admin:open-tab', { detail: 'orders' }),
      );
      showOrder(order.id);
    });
    const closeBtnEl = document.createElement('button');
    closeBtnEl.type = 'button';
    closeBtnEl.textContent = 'Đóng';
    closeBtnEl.addEventListener('click', () => toast.remove());
    controls.append(viewBtn, closeBtnEl);
    toast.append(text, controls);
    toastRoot.prepend(toast);
    setTimeout(() => toast.remove(), 12000);
  }

  async function quickUpdateOrderStatus(
    order,
    nextStatus,
    confirmText,
    successText,
    buttons,
  ) {
    if (!window.confirm(confirmText)) return;
    buttons.forEach((btn) => {
      btn.disabled = true;
    });
    message.textContent = '';
    try {
      await api(`/api/admin/orders/${encodeURIComponent(order.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadOrders({ silent: true });
      if (selectedId === order.id) {
        await showOrder(order.id, false);
      }
      message.textContent = successText;
    } catch (error) {
      message.textContent = error.message;
      buttons.forEach((btn) => {
        btn.disabled = false;
      });
    }
  }

  async function showOrder(id, clearMessage = true) {
    selectedId = id;
    currentOrder = null;
    detail.hidden = true;
    syncSelectedRow();
    if (copyBtn) {
      copyBtn.hidden = true;
      copyBtn.textContent = 'Copy thông tin giao hàng';
      copyBtn.classList.remove('is-copied');
    }
    if (clearMessage) message.textContent = '';
    try {
      const order = await api(`/api/admin/orders/${encodeURIComponent(id)}`);
      if (selectedId !== id) return;
      currentOrder = order;
      content.replaceChildren();
      actions.replaceChildren();
      line(content, 'Mã đơn', order.orderCode);
      line(content, 'Trạng thái', statusNames[order.status] || order.status);
      line(
        content,
        'Thời gian đặt',
        new Date(order.createdAt).toLocaleString('vi-VN'),
      );
      line(content, 'Họ tên', order.buyerName);
      line(content, 'Số điện thoại', order.buyerPhone);
      if (order.buyerEmail) line(content, 'Email', order.buyerEmail);
      line(content, 'Địa chỉ', order.deliveryAddress);
      line(content, 'Ghi chú', order.note || 'Không có');

      const heading = document.createElement('h4');
      heading.textContent = 'Danh sách sản phẩm';
      const items = document.createElement('ul');
      items.className = 'order-detail-items';
      for (const item of order.items) {
        const entry = document.createElement('li');
        entry.className = 'order-detail-item';
        const thumb = document.createElement('span');
        thumb.className = 'order-detail-thumb';
        if (item.imageUrl && validImage.test(item.imageUrl)) {
          const img = document.createElement('img');
          img.src = item.imageUrl;
          img.alt = '';
          thumb.appendChild(img);
        } else if (item.art) {
          artThumb(item.art, thumb);
        }
        const info = document.createElement('span');
        info.textContent = `${item.productName} × ${item.quantity} — ${money(item.unitPriceVnd)} / món (Thành tiền: ${money(item.unitPriceVnd * item.quantity)})`;
        entry.append(thumb, info);
        items.append(entry);
      }
      content.append(heading, items);
      line(content, 'Tạm tính tiền hàng', money(order.subtotalVnd));
      const shippingValueNode = line(
        content,
        'Phí vận chuyển',
        money(order.shippingVnd),
      );
      const totalValueNode = line(
        content,
        'Tổng thanh toán',
        money(order.totalVnd ?? order.subtotalVnd),
        'order-detail-total',
      );

      if (copyBtn) copyBtn.hidden = false;

      let shipInputRef = null;
      const canEditShipping = !['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(
        order.status,
      );
      if (canEditShipping) {
        const shipForm = document.createElement('form');
        shipForm.className = 'order-shipping-form';
        const shipHead = document.createElement('div');
        shipHead.className = 'order-shipping-form__row';
        const shipLabel = document.createElement('label');
        shipLabel.textContent = 'Phí vận chuyển cho đơn này (VND)';
        const shipInput = document.createElement('input');
        shipInput.type = 'number';
        shipInput.name = 'shippingVnd';
        shipInput.min = '0';
        shipInput.max = '50000000';
        shipInput.step = '1';
        shipInput.placeholder = 'VD: 25000 (để trống = chưa tính)';
        shipInput.value =
          order.shippingVnd != null ? String(order.shippingVnd) : '';
        shipLabel.appendChild(shipInput);
        const shipSaveBtn = document.createElement('button');
        shipSaveBtn.type = 'submit';
        shipSaveBtn.textContent = 'Lưu phí ship';
        shipHead.append(shipLabel, shipSaveBtn);

        const shipLiveText = document.createElement('small');
        shipLiveText.className = 'order-shipping-live admin-hint';
        const updateLiveTotalHint = () => {
          const parsed = parseShippingInput(shipInput.value);
          if (!parsed.ok) {
            shipLiveText.textContent = parsed.error;
            return;
          }
          if (parsed.value == null) {
            shipLiveText.textContent = `Tổng dự kiến: ${money(order.subtotalVnd)} (chưa nhập phí ship)`;
            return;
          }
          const nextTotal = Number(order.subtotalVnd || 0) + parsed.value;
          shipLiveText.textContent = `Tổng thanh toán sau khi lưu: ${money(nextTotal)} (Tiền hàng ${money(order.subtotalVnd)} + Ship ${money(parsed.value)})`;
        };
        updateLiveTotalHint();
        shipInput.addEventListener('input', updateLiveTotalHint);

        shipForm.append(shipHead, shipLiveText);
        shipForm.addEventListener('submit', async (event) => {
          event.preventDefault();
          const parsed = parseShippingInput(shipInput.value);
          if (!parsed.ok) {
            message.textContent = parsed.error;
            shipInput.focus();
            return;
          }
          const shippingVnd = parsed.value;
          shipSaveBtn.disabled = shipInput.disabled = true;
          message.textContent = '';
          try {
            const updated = await api(
              `/api/admin/orders/${encodeURIComponent(id)}`,
              {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ shippingVnd }),
              },
            );
            currentOrder.shippingVnd = updated.shippingVnd;
            currentOrder.totalVnd = updated.totalVnd;
            order.shippingVnd = updated.shippingVnd;
            order.totalVnd = updated.totalVnd;
            shippingValueNode.textContent = money(updated.shippingVnd);
            totalValueNode.textContent = money(
              updated.totalVnd ?? updated.subtotalVnd,
            );
            shipInput.value =
              updated.shippingVnd != null ? String(updated.shippingVnd) : '';
            updateLiveTotalHint();
            message.textContent = 'Đã lưu phí vận chuyển.';
            await loadOrders({ silent: true });
          } catch (error) {
            message.textContent = error.message;
          } finally {
            shipSaveBtn.disabled = shipInput.disabled = false;
          }
        });
        shipInputRef = shipInput;
        actions.appendChild(shipForm);
      }

      const nextStatuses = transitions[order.status] || [];
      if (nextStatuses.length) {
        const actionConfigs = {
          PENDING_CONFIRMATION: [
            {
              status: 'CONFIRMED',
              label: '✓ Xác nhận đơn hàng',
              className: 'order-act-btn order-act-btn--confirm',
            },
            {
              status: 'CANCELLED',
              label: '✕ Hủy đơn',
              className: 'order-act-btn order-act-btn--cancel',
            },
          ],
          CONFIRMED: [
            {
              status: 'SHIPPING',
              label: 'Chuyển sang Đang giao',
              className: 'order-act-btn order-act-btn--ship',
            },
            {
              status: 'COMPLETED',
              label: 'Hoàn thành đơn',
              className: 'order-act-btn order-act-btn--complete',
            },
            {
              status: 'CANCELLED',
              label: '✕ Hủy đơn',
              className: 'order-act-btn order-act-btn--cancel',
            },
          ],
          SHIPPING: [
            {
              status: 'COMPLETED',
              label: 'Hoàn thành đơn',
              className: 'order-act-btn order-act-btn--complete',
            },
            {
              status: 'CANCELLED',
              label: '✕ Hủy đơn',
              className: 'order-act-btn order-act-btn--cancel',
            },
          ],
        };

        const actionPanel = document.createElement('div');
        actionPanel.className = 'order-action-panel';
        const actionTitle = document.createElement('span');
        actionTitle.className = 'order-action-panel__label';
        actionTitle.textContent = 'Xác nhận & Chuyển trạng thái đơn hàng:';
        const btnRow = document.createElement('div');
        btnRow.className = 'order-action-buttons';

        const createdButtons = [];
        for (const cfg of actionConfigs[order.status] || []) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = cfg.className;
          btn.textContent = cfg.label;
          btn.addEventListener('click', async () => {
            const payload = { status: cfg.status };
            let confirmMsg = `Chuyển đơn ${order.orderCode} sang "${statusNames[cfg.status]}"?`;

            if (cfg.status === 'CONFIRMED') {
              confirmMsg = `Xác nhận đơn hàng ${order.orderCode} của ${order.buyerName}?`;
              if (shipInputRef) {
                const rawShip = shipInputRef.value.trim();
                const existingShip =
                  order.shippingVnd != null ? String(order.shippingVnd) : '';
                if (rawShip !== '' || rawShip !== existingShip) {
                  const parsed = parseShippingInput(rawShip);
                  if (!parsed.ok) {
                    message.textContent = parsed.error;
                    shipInputRef.focus();
                    return;
                  }
                  payload.shippingVnd = parsed.value;
                  confirmMsg =
                    parsed.value != null
                      ? `Xác nhận đơn ${order.orderCode} với phí ship ${money(parsed.value)}?`
                      : `Xác nhận đơn ${order.orderCode} (bỏ phí ship)?`;
                }
              }
            } else if (cfg.status === 'CANCELLED') {
              confirmMsg = `Bạn chắc chắn muốn hủy đơn ${order.orderCode}?`;
            }

            if (!window.confirm(confirmMsg)) return;
            createdButtons.forEach((item) => {
              item.disabled = true;
            });
            message.textContent = '';
            try {
              await api(`/api/admin/orders/${encodeURIComponent(id)}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
              });
              await loadOrders({ silent: true });
              await showOrder(id, false);
              message.textContent =
                cfg.status === 'CONFIRMED'
                  ? `Đã xác nhận đơn ${order.orderCode}.`
                  : `Đã cập nhật trạng thái đơn ${order.orderCode}.`;
            } catch (error) {
              await showOrder(id, false);
              message.textContent = error.message;
            }
          });
          createdButtons.push(btn);
          btnRow.appendChild(btn);
        }

        actionPanel.append(actionTitle, btnRow);
        actions.appendChild(actionPanel);
      }
      detail.hidden = false;
      detail.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    } catch (error) {
      if (selectedId === id) message.textContent = error.message;
    }
  }

  async function loadOrders({ silent = false } = {}) {
    if (!silent) previous.disabled = next.disabled = true;
    try {
      const params = new URLSearchParams({ page: String(page) });
      if (statusFilter) params.set('status', statusFilter);
      if (searchQuery) params.set('q', searchQuery);
      const data = await api(`/api/admin/orders?${params.toString()}`);
      updateBadges(data.pendingCount);
      updateKpis(data.summary);

      const isDefaultFirstPage = page === 1 && !statusFilter && !searchQuery;
      if (initialized && isDefaultFirstPage) {
        const fresh = data.orders.filter((item) => !knownOrderIds.has(item.id));
        if (fresh.length) {
          for (const item of fresh) {
            knownOrderIds.add(item.id);
            showOrderToast(item);
          }
          playOrderDing();
        }
      } else if (isDefaultFirstPage) {
        for (const item of data.orders) knownOrderIds.add(item.id);
        initialized = true;
      }

      list.replaceChildren();
      for (const order of data.orders) {
        const row = document.createElement('div');
        row.className =
          'order-row' +
          (order.status === 'PENDING_CONFIRMATION' ? ' is-pending' : '') +
          (selectedId === order.id ? ' is-selected' : '');
        row.dataset.orderId = String(order.id);

        const codeSpan = document.createElement('span');
        codeSpan.className = 'order-row__code';
        codeSpan.textContent = order.orderCode;

        const buyerSpan = document.createElement('span');
        buyerSpan.className = 'order-row__buyer';
        buyerSpan.textContent = order.buyerPhone
          ? `${order.buyerName} (${order.buyerPhone})`
          : order.buyerName;

        const statusSpan = document.createElement('span');
        statusSpan.className = 'order-status-pill';
        statusSpan.dataset.status = order.status;
        statusSpan.textContent = statusNames[order.status] || order.status;

        const amountWrap = document.createElement('span');
        amountWrap.className = 'order-row__amount-wrap';
        const amountStrong = document.createElement('strong');
        amountStrong.className = 'order-row__amount';
        amountStrong.textContent = money(order.totalVnd ?? order.subtotalVnd);
        const shipSmall = document.createElement('small');
        shipSmall.className = 'order-row__ship';
        shipSmall.textContent =
          order.shippingVnd != null
            ? `Ship: ${money(order.shippingVnd)}`
            : 'Chưa nhập ship';
        amountWrap.append(amountStrong, shipSmall);

        const timeSpan = document.createElement('span');
        timeSpan.className = 'order-row__time';
        timeSpan.textContent = new Date(order.createdAt).toLocaleString(
          'vi-VN',
        );

        const rowActions = document.createElement('div');
        rowActions.className = 'order-row__actions';
        const rowButtons = [];

        if (order.status === 'PENDING_CONFIRMATION') {
          const confirmBtn = document.createElement('button');
          confirmBtn.type = 'button';
          confirmBtn.className = 'order-quick-btn order-quick-btn--confirm';
          confirmBtn.textContent = '✓ Xác nhận đơn';
          confirmBtn.setAttribute(
            'aria-label',
            `Xác nhận đơn ${order.orderCode}`,
          );
          confirmBtn.addEventListener('click', () =>
            quickUpdateOrderStatus(
              order,
              'CONFIRMED',
              `Xác nhận đơn hàng ${order.orderCode} của ${order.buyerName}?`,
              `Đã xác nhận đơn ${order.orderCode}.`,
              rowButtons,
            ),
          );
          rowButtons.push(confirmBtn);
          rowActions.append(confirmBtn);
        } else if (order.status === 'CONFIRMED') {
          const shipBtn = document.createElement('button');
          shipBtn.type = 'button';
          shipBtn.className = 'order-quick-btn order-quick-btn--ship';
          shipBtn.textContent = 'Giao hàng';
          shipBtn.setAttribute(
            'aria-label',
            `Giao đơn hàng ${order.orderCode}`,
          );
          shipBtn.addEventListener('click', () =>
            quickUpdateOrderStatus(
              order,
              'SHIPPING',
              `Chuyển đơn ${order.orderCode} sang trạng thái Đang giao?`,
              `Đơn ${order.orderCode} đã chuyển sang Đang giao.`,
              rowButtons,
            ),
          );
          rowButtons.push(shipBtn);
          rowActions.append(shipBtn);
        } else if (order.status === 'SHIPPING') {
          const completeBtn = document.createElement('button');
          completeBtn.type = 'button';
          completeBtn.className = 'order-quick-btn order-quick-btn--complete';
          completeBtn.textContent = 'Hoàn thành';
          completeBtn.setAttribute(
            'aria-label',
            `Hoàn thành đơn ${order.orderCode}`,
          );
          completeBtn.addEventListener('click', () =>
            quickUpdateOrderStatus(
              order,
              'COMPLETED',
              `Đánh dấu đơn ${order.orderCode} đã Hoàn thành?`,
              `Đơn ${order.orderCode} đã Hoàn thành.`,
              rowButtons,
            ),
          );
          rowButtons.push(completeBtn);
          rowActions.append(completeBtn);
        }

        const isFinished = ['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(
          order.status,
        );
        const detailBtn = document.createElement('button');
        detailBtn.type = 'button';
        detailBtn.className = 'order-quick-btn order-quick-btn--detail';
        detailBtn.textContent = isFinished
          ? 'Xem chi tiết'
          : 'Chi tiết & Phí ship';
        detailBtn.setAttribute(
          'aria-label',
          `Xem chi tiết đơn ${order.orderCode}`,
        );
        detailBtn.addEventListener('click', () => showOrder(order.id));
        rowButtons.push(detailBtn);
        rowActions.append(detailBtn);

        row.append(
          codeSpan,
          buyerSpan,
          statusSpan,
          amountWrap,
          timeSpan,
          rowActions,
        );
        list.appendChild(row);
      }
      if (!data.orders.length) {
        list.textContent =
          statusFilter || searchQuery
            ? 'Không tìm thấy đơn hàng phù hợp.'
            : 'Chưa có đơn hàng.';
      }
      document.querySelector('#order-count').textContent = `${data.total} đơn`;
      document.querySelector('#orders-page').textContent =
        `Trang ${page} / ${Math.max(1, Math.ceil(data.total / 20))}`;
      previous.disabled = page === 1;
      next.disabled = page * 20 >= data.total;
      if (!silent) message.textContent = '';
    } catch (error) {
      if (!silent) {
        message.textContent = error.message;
        list.textContent = 'Không tải được đơn hàng.';
      }
    }
  }

  function applyStatusFilter(nextStatus) {
    statusFilter = nextStatus || '';
    if (filterGroup) {
      for (const btn of filterGroup.querySelectorAll('[data-order-status]')) {
        const active = (btn.dataset.orderStatus || '') === statusFilter;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      }
    }
    for (const kpiBtn of kpiFilterButtons) {
      const active = (kpiBtn.dataset.kpiFilter || '') === statusFilter;
      kpiBtn.classList.toggle('is-active', active);
      kpiBtn.setAttribute('aria-pressed', String(active));
    }
    page = 1;
    selectedId = null;
    currentOrder = null;
    detail.hidden = true;
    loadOrders();
  }

  filterGroup?.addEventListener('click', (event) => {
    const pill = event.target.closest('[data-order-status]');
    if (!pill) return;
    applyStatusFilter(pill.dataset.orderStatus || '');
  });

  kpiFilterButtons.forEach((kpiBtn) => {
    kpiBtn.addEventListener('click', () => {
      applyStatusFilter(kpiBtn.dataset.kpiFilter || '');
    });
  });

  closeBtn?.addEventListener('click', () => {
    selectedId = null;
    currentOrder = null;
    detail.hidden = true;
    syncSelectedRow();
  });

  document.addEventListener('admin:orders-activated', () => {
    loadOrders({ silent: true });
  });

  searchInput?.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      searchQuery = searchInput.value.trim();
      page = 1;
      selectedId = null;
      currentOrder = null;
      detail.hidden = true;
      loadOrders();
    }, 250);
  });

  function connectStream() {
    if (typeof EventSource === 'undefined') return;
    try {
      const source = new EventSource('/api/admin/orders/stream');
      source.addEventListener('ready', (event) => {
        try {
          const payload = JSON.parse(event.data);
          updateBadges(payload.pendingCount);
          if (liveStatus)
            liveStatus.textContent = 'Đang nhận thông báo trực tiếp';
        } catch {
          // Bỏ qua payload hỏng
        }
      });
      source.addEventListener('order', (event) => {
        try {
          const payload = JSON.parse(event.data);
          updateBadges(payload.pendingCount);
          if (payload.order && !knownOrderIds.has(payload.order.id)) {
            knownOrderIds.add(payload.order.id);
            showOrderToast(payload.order);
            playOrderDing();
          }
          loadOrders({ silent: true });
        } catch {
          // Bỏ qua payload hỏng
        }
      });
      source.onerror = () => {
        if (liveStatus) liveStatus.textContent = 'Tự đồng bộ mỗi 10 giây';
      };
    } catch {
      // Fallback sang polling
    }
  }

  previous.addEventListener('click', () => {
    page--;
    selectedId = null;
    currentOrder = null;
    detail.hidden = true;
    loadOrders();
  });
  next.addEventListener('click', () => {
    page++;
    selectedId = null;
    currentOrder = null;
    detail.hidden = true;
    loadOrders();
  });
  loadOrders();
  connectStream();
  setInterval(() => {
    if (!document.hidden) loadOrders({ silent: true });
  }, 10_000);
})();
