(function () {
  'use strict';

  var products = [];
  var preview = window.location.hostname.endsWith('.github.io');
  var cardFor;
  var cart = new Map();
  var visible = 8;
  var user = null;
  var pendingKey = null;
  var grid = document.querySelector('[data-grid]');
  var status = document.querySelector('[data-shop-status]');
  var more = document.querySelector('[data-shop-more]');
  var search = document.getElementById('shop-search');
  var category = document.getElementById('shop-category');
  var sort = document.getElementById('shop-sort');
  var categoriesContainer =
    document.querySelector('[data-categories-list]') ||
    document.querySelector('.shop-categories');
  var dialog = document.getElementById('shop-dialog');
  var content = document.querySelector('[data-shop-content]');
  var message = document.querySelector('[data-shop-message]');
  var title = document.getElementById('shop-dialog-title');
  var count = document.querySelector('[data-cart-count]');
  var formatter = new Intl.NumberFormat('vi-VN');
  var validImage = /^\/media\/[a-f0-9-]{36}\.webp$/;
  var accountRenderToken = 0;
  var RECENT_ORDERS_KEY = 'peachy-recent-orders';
  var ORDER_DRAFT_FIELDS = [
    'buyerName',
    'buyerPhone',
    'deliveryAddress',
    'note',
  ];
  var draftOrder = {
    buyerName: '',
    buyerPhone: '',
    deliveryAddress: '',
    note: '',
  };
  var shippingConfig = {
    defaultShippingVnd: null,
    freeShipMinVnd: null,
  };

  function parseSettingVnd(raw) {
    if (raw == null || raw === '') return null;
    var text = String(raw).trim();
    if (!/^\d+$/.test(text)) return null;
    var value = Number(text);
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }

  function calcCartShipping(subtotal) {
    if (shippingConfig.defaultShippingVnd == null) return null;
    if (
      shippingConfig.freeShipMinVnd != null &&
      shippingConfig.freeShipMinVnd > 0 &&
      subtotal >= shippingConfig.freeShipMinVnd
    ) {
      return 0;
    }
    return shippingConfig.defaultShippingVnd;
  }

  var ORDER_STATUS_META = {
    PENDING_CONFIRMATION: { label: 'Chờ xác nhận', tone: 'pending', step: 1 },
    CONFIRMED: { label: 'Đã xác nhận', tone: 'confirmed', step: 2 },
    SHIPPING: { label: 'Đang giao', tone: 'shipping', step: 3 },
    COMPLETED: { label: 'Hoàn thành', tone: 'completed', step: 4 },
    CANCELLED: { label: 'Đã hủy', tone: 'cancelled', step: 0 },
    PENDING_PAYMENT: { label: 'Chờ thanh toán', tone: 'pending', step: 1 },
    PAID: { label: 'Đã thanh toán', tone: 'confirmed', step: 2 },
    EXPIRED: { label: 'Hết hạn', tone: 'cancelled', step: 0 },
  };
  var ORDER_PROGRESS_STEPS = [
    'Chờ xác nhận',
    'Đã xác nhận',
    'Đang giao',
    'Hoàn thành',
  ];

  function node(tag, text) {
    var result = document.createElement(tag);
    if (text != null) result.textContent = text;
    return result;
  }
  function button(label, action, className) {
    var result = node('button', label);
    result.type = 'button';
    if (className) result.className = className;
    result.addEventListener('click', action);
    return result;
  }
  function money(value) {
    return formatter.format(value) + '₫';
  }
  function normalize(text) {
    return String(text || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/đ/g, 'd');
  }
  function artOf(product) {
    return (
      (typeof ART !== 'undefined' &&
        ART &&
        product &&
        Object.hasOwn(ART, product.art) &&
        ART[product.art]) ||
      ''
    );
  }
  function renderProductThumb(product, target) {
    var cover =
      (product && Array.isArray(product.images) && product.images[0]) ||
      (product && product.imageUrl);
    if (typeof cover === 'string' && validImage.test(cover)) {
      var img = document.createElement('img');
      img.src = cover;
      img.alt = product.nameVi || '';
      img.addEventListener(
        'error',
        function () {
          img.remove();
          target.innerHTML = artOf(product);
        },
        { once: true },
      );
      target.appendChild(img);
    } else if (product) {
      target.innerHTML = artOf(product);
    }
  }
  function popBadge() {
    if (!count) return;
    count.classList.remove('is-pop');
    // Force reflow để chạy lại animation khi bấm liên tiếp
    void count.offsetWidth;
    count.classList.add('is-pop');
  }
  function save(animate) {
    try {
      localStorage.setItem('peachy-cart', JSON.stringify(Array.from(cart)));
    } catch {
      // Khi storage bị chặn, giỏ chỉ tồn tại đến lúc tải lại trang.
    }
    var totalQty = Array.from(cart.values()).reduce(function (sum, qty) {
      return sum + qty;
    }, 0);
    if (count) {
      count.textContent = String(totalQty);
      count.dataset.empty = totalQty === 0 ? 'true' : 'false';
      if (animate) popBadge();
    }
  }
  try {
    var stored = JSON.parse(localStorage.getItem('peachy-cart') || '[]');
    if (Array.isArray(stored))
      stored.forEach(function (entry) {
        if (
          Array.isArray(entry) &&
          Number.isSafeInteger(entry[0]) &&
          entry[0] > 0 &&
          Number.isInteger(entry[1]) &&
          entry[1] > 0 &&
          entry[1] <= 99 &&
          cart.size < 20
        )
          cart.set(entry[0], entry[1]);
      });
  } catch {
    /* Bộ nhớ không khả dụng: tiếp tục bằng giỏ trong RAM. */
  }
  save(false);

  function loadRecentOrders() {
    try {
      var stored = localStorage.getItem(RECENT_ORDERS_KEY);
      if (stored === null) return [];
      var raw = JSON.parse(stored);
      var codes = [];
      if (Array.isArray(raw)) {
        raw.forEach(function (entry) {
          var code = typeof entry === 'string' ? entry : entry?.orderCode;
          if (typeof code !== 'string' || !/^DH-[A-F0-9]{8}$/i.test(code))
            return;
          code = code.toUpperCase();
          if (codes.length < 5 && !codes.includes(code)) codes.push(code);
        });
      }
      var clean = JSON.stringify(codes);
      if (stored !== clean) localStorage.setItem(RECENT_ORDERS_KEY, clean);
      return codes;
    } catch {
      try {
        localStorage.removeItem(RECENT_ORDERS_KEY);
      } catch {
        /* Storage may be blocked. */
      }
      return [];
    }
  }
  loadRecentOrders(); // Scrub legacy records even if tracking is never opened.
  function saveRecentOrder(code) {
    if (typeof code !== 'string' || !/^DH-[A-F0-9]{8}$/.test(code)) return;
    try {
      var list = loadRecentOrders().filter(function (item) {
        return item !== code;
      });
      list.unshift(code);
      localStorage.setItem(RECENT_ORDERS_KEY, JSON.stringify(list.slice(0, 5)));
    } catch {
      // Bỏ qua khi bộ nhớ trình duyệt bị chặn.
    }
  }
  function resetOrderDraft() {
    draftOrder = {
      buyerName: '',
      buyerPhone: '',
      deliveryAddress: '',
      note: '',
    };
  }
  function captureOrderDraft() {
    if (!content) return;
    var form = content.querySelector('.cart-order-form');
    if (!form) return;
    ORDER_DRAFT_FIELDS.forEach(function (field) {
      var input = form.querySelector('input[name="' + field + '"]');
      if (input) draftOrder[field] = input.value;
    });
  }

  async function request(url, options) {
    if (preview) throw new Error('API không khả dụng trong bản xem trước.');
    var response = await fetch(
      url,
      Object.assign({ credentials: 'same-origin' }, options),
    );
    if (!response.ok) {
      var data = await response.json().catch(function () {
        return {};
      });
      var error = new Error(
        data.error || 'Yêu cầu không thành công (' + response.status + ').',
      );
      error.status = response.status;
      throw error;
    }
    return response.status === 204 ? null : response.json();
  }
  function svgNode(tag, attrs) {
    var element = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attrs).forEach(function (key) {
      element.setAttribute(key, String(attrs[key]));
    });
    return element;
  }
  function countForCategory(slug) {
    if (!slug) return products.length;
    return products.filter(function (product) {
      return product.category === slug;
    }).length;
  }
  function decorateCategoryButton(btn, name, slug) {
    btn.classList.add('shop-cat-card');
    var labelSpan = node('span', name);
    labelSpan.className = 'shop-cat__name';
    var countSpan = node('span', countForCategory(slug) + ' mẫu');
    countSpan.className = 'shop-cat__count';
    btn.replaceChildren(labelSpan, countSpan);
  }
  function updateCategoryCounts() {
    if (!categoriesContainer) return;
    categoriesContainer
      .querySelectorAll('[data-shop-category]')
      .forEach(function (btn) {
        var slug = btn.dataset.shopCategory || '';
        var nameNode = btn.querySelector('.shop-cat__name');
        var label = nameNode ? nameNode.textContent : btn.textContent.trim();
        var countNode = btn.querySelector('.shop-cat__count');
        if (!nameNode || !countNode) {
          decorateCategoryButton(btn, label || slug, slug);
        } else if (countNode) {
          countNode.textContent = countForCategory(slug) + ' mẫu';
        }
      });
  }
  function syncCategoryButtons() {
    document.querySelectorAll('[data-shop-category]').forEach(function (item) {
      item.setAttribute(
        'aria-pressed',
        String(item.dataset.shopCategory === category.value),
      );
    });
  }
  function renderCategories(categories) {
    if (!Array.isArray(categories) || !categories.length) return;
    var current = category.value;
    if (categoriesContainer) {
      categoriesContainer.replaceChildren();
      var allBtn = node('button');
      allBtn.type = 'button';
      allBtn.className = 'shop-cat-card shop-cat-card--all';
      allBtn.dataset.shopCategory = '';
      allBtn.setAttribute('aria-pressed', String(!current));
      decorateCategoryButton(allBtn, 'Tất cả', '');
      categoriesContainer.appendChild(allBtn);
      categories.forEach(function (cat) {
        var btn = node('button');
        btn.type = 'button';
        btn.dataset.shopCategory = cat.slug;
        btn.setAttribute('aria-pressed', String(cat.slug === current));
        decorateCategoryButton(btn, cat.name, cat.slug);
        categoriesContainer.appendChild(btn);
      });
    }
    category.replaceChildren();
    var allOption = node('option', 'Tất cả danh mục');
    allOption.value = '';
    category.appendChild(allOption);
    categories.forEach(function (cat) {
      var opt = node('option', cat.name);
      opt.value = cat.slug;
      category.appendChild(opt);
    });
    if (
      categories.some(function (cat) {
        return cat.slug === current;
      })
    ) {
      category.value = current;
    } else {
      category.value = '';
    }
    syncCategoryButtons();
  }
  function render() {
    syncCategoryButtons();
    if (!cardFor) return;
    var term = normalize(search.value.trim());
    var matches = products.filter(function (product) {
      return (
        (!category.value || product.category === category.value) &&
        normalize(product.nameVi + ' ' + (product.nameEn || '')).includes(term)
      );
    });
    if (sort && sort.value === 'price-asc') {
      matches = matches.slice().sort(function (a, b) {
        return (Number(a.priceVnd) || 0) - (Number(b.priceVnd) || 0);
      });
    } else if (sort && sort.value === 'price-desc') {
      matches = matches.slice().sort(function (a, b) {
        return (Number(b.priceVnd) || 0) - (Number(a.priceVnd) || 0);
      });
    }
    grid.replaceChildren();
    matches.slice(0, visible).forEach(function (product) {
      grid.appendChild(cardFor(product));
    });
    status.textContent = matches.length
      ? matches.length + ' sản phẩm phù hợp.'
      : 'Không tìm thấy sản phẩm.';
    more.hidden = matches.length <= visible;
    document.dispatchEvent(new CustomEvent('shop:rendered'));
  }
  function show(view, options) {
    message.textContent = '';
    if (view === 'cart') renderCart();
    else if (view === 'track' && preview) renderMobileDemoTrack();
    else if (view === 'track') renderTrackOrder(options);
    else if (preview) {
      title.textContent = 'Tài khoản';
      content.replaceChildren(
        node('p', 'Bản xem trước không hỗ trợ đăng nhập hoặc đăng ký.'),
      );
    } else renderAccount();
    if (!dialog.open) dialog.showModal();
  }
  function updateCartItemQty(id, next, productName) {
    if (!Number.isInteger(next) || next < 0 || next > 99) return;
    if (next === 0) {
      if (
        typeof window.confirm === 'function' &&
        !window.confirm('Xóa ' + productName + ' khỏi giỏ hàng?')
      ) {
        renderCart();
        return;
      }
      cart.delete(id);
    } else {
      cart.set(id, next);
    }
    pendingKey = null;
    save(true);
    renderCart();
  }
  function renderCart() {
    accountRenderToken++;
    captureOrderDraft();
    title.textContent = 'Giỏ hàng';
    content.replaceChildren();
    var subtotal = 0;
    var unavailable = false;
    var listWrap = node('div');
    listWrap.className = 'cart-items';
    cart.forEach(function (qty, id) {
      var product = products.find(function (candidate) {
        return candidate.dbId === id;
      });
      var labelName = product ? product.nameVi : 'Sản phẩm #' + id;
      var row = node('div');
      row.className = 'shop-row cart-row';

      var media = node('div');
      media.className = 'cart-row__thumb';
      renderProductThumb(product, media);

      var info = node('div');
      info.className = 'cart-row__info';
      var nameEl = node(
        'strong',
        product ? product.nameVi : 'Sản phẩm #' + id + ' đã ngừng bán',
      );
      nameEl.className = 'cart-row__name';
      info.appendChild(nameEl);
      if (product) {
        subtotal += product.priceVnd * qty;
        var priceEl = node(
          'span',
          money(product.priceVnd) +
            ' × ' +
            qty +
            ' = ' +
            money(product.priceVnd * qty),
        );
        priceEl.className = 'cart-row__price';
        info.appendChild(priceEl);
      } else {
        unavailable = true;
      }

      var controls = node('div');
      controls.className = 'cart-row__controls';

      var stepper = node('div');
      stepper.className = 'cart-stepper';
      var decBtn = button(
        '−',
        function () {
          updateCartItemQty(id, qty - 1, labelName);
        },
        'cart-stepper__btn',
      );
      decBtn.setAttribute('aria-label', 'Giảm số lượng ' + labelName);
      var quantity = node('input');
      quantity.type = 'number';
      quantity.min = '0';
      quantity.max = '99';
      quantity.value = String(qty);
      quantity.className = 'cart-stepper__input';
      quantity.setAttribute('aria-label', 'Số lượng ' + labelName);
      quantity.addEventListener('change', function () {
        var next = Number(quantity.value);
        if (!Number.isInteger(next) || next < 0 || next > 99) {
          quantity.value = String(cart.get(id));
          return;
        }
        updateCartItemQty(id, next, labelName);
      });
      var incBtn = button(
        '+',
        function () {
          updateCartItemQty(id, Math.min(99, qty + 1), labelName);
        },
        'cart-stepper__btn',
      );
      incBtn.setAttribute('aria-label', 'Tăng số lượng ' + labelName);
      incBtn.disabled = qty >= 99;
      stepper.append(decBtn, quantity, incBtn);

      var delBtn = button(
        'Xóa',
        function () {
          cart.delete(id);
          pendingKey = null;
          save(true);
          renderCart();
        },
        'cart-row__remove',
      );
      controls.append(stepper, delBtn);

      row.append(media, info, controls);
      listWrap.appendChild(row);
    });
    if (!cart.size) {
      var emptyMsg = node('p', 'Giỏ hàng trống.');
      emptyMsg.className = 'cart-empty';
      content.appendChild(emptyMsg);
      return;
    }
    content.appendChild(listWrap);
    var estShipping = calcCartShipping(subtotal);
    if (estShipping !== null) {
      var summaryBox = node('div');
      summaryBox.className = 'cart-summary cart-summary--breakdown';
      var subLine = node('p');
      subLine.className = 'cart-summary__row';
      subLine.append(
        node('span', 'Tạm tính tiền hàng:'),
        node('strong', money(subtotal)),
      );
      var shipLine = node('p');
      shipLine.className = 'cart-summary__row';
      var shipVal = node(
        'strong',
        estShipping === 0 ? 'Miễn phí' : money(estShipping),
      );
      if (estShipping === 0) shipVal.className = 'cart-summary__free';
      shipLine.append(node('span', 'Phí vận chuyển:'), shipVal);
      summaryBox.append(subLine, shipLine);
      if (
        estShipping > 0 &&
        shippingConfig.freeShipMinVnd != null &&
        shippingConfig.freeShipMinVnd > subtotal
      ) {
        var remain = shippingConfig.freeShipMinVnd - subtotal;
        var freeHint = node(
          'p',
          'Mua thêm ' + money(remain) + ' để được miễn phí vận chuyển!',
        );
        freeHint.className = 'cart-summary__hint';
        summaryBox.appendChild(freeHint);
      }
      var totalLine = node('p');
      totalLine.className = 'cart-summary__row cart-summary__total';
      totalLine.append(
        node('span', 'Tổng cộng dự kiến:'),
        node('strong', money(subtotal + estShipping)),
      );
      summaryBox.appendChild(totalLine);
      content.appendChild(summaryBox);
    } else {
      var summary = node(
        'p',
        'Tạm tính tiền hàng: ' +
          money(subtotal) +
          '. Chưa gồm phí vận chuyển; tiệm sẽ xác nhận hàng và phí giao.',
      );
      summary.className = 'cart-summary';
      content.appendChild(summary);
    }
    if (unavailable) {
      content.appendChild(
        node('p', 'Xóa sản phẩm ngừng bán trước khi đặt hàng.'),
      );
      return;
    }
    if (preview)
      content.appendChild(node('p', 'Bản xem trước không nhận đơn hàng.'));
    else renderOrderForm();
  }
  function renderOrderForm() {
    if (user) {
      var signedNote = node('p', 'Đặt hàng với tài khoản: ' + user.email);
      signedNote.className = 'cart-account-note';
      content.appendChild(signedNote);
    }
    var form = node('form');
    form.className = 'cart-order-form';
    [
      ['buyerName', 'Họ tên *', 'text', 'Nguyễn Văn A'],
      ['buyerPhone', 'Số điện thoại *', 'tel', '0396.383.900'],
      [
        'deliveryAddress',
        'Địa chỉ nhận hàng *',
        'text',
        'Số nhà, đường, quận/huyện, tỉnh/thành',
      ],
      [
        'note',
        'Ghi chú (không bắt buộc)',
        'text',
        'Lời nhắn cho tiệm (nếu có)...',
      ],
    ].forEach(function (field) {
      var label = node('label', field[1]);
      var input = node('input');
      input.name = field[0];
      input.type = field[2];
      input.placeholder = field[3];
      input.required = field[0] !== 'note';
      input.value = draftOrder[field[0]] || '';
      input.addEventListener('input', function () {
        draftOrder[field[0]] = input.value;
      });
      label.appendChild(input);
      form.appendChild(label);
    });
    var submit = node('button', 'Đặt hàng');
    submit.type = 'submit';
    submit.className = 'btn btn--primary shop-submit';
    form.appendChild(submit);
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      var formData = Object.fromEntries(new FormData(form));
      if (
        !String(formData.buyerName || '').trim() ||
        !String(formData.buyerPhone || '').trim() ||
        !String(formData.deliveryAddress || '').trim()
      ) {
        message.textContent =
          'Vui lòng điền đầy đủ Họ tên, Số điện thoại và Địa chỉ nhận hàng.';
        return;
      }
      submit.disabled = true;
      submit.textContent = 'Đang gửi đơn...';
      message.textContent = 'Đang gửi đơn...';
      try {
        var latest = await request('/api/products');
        if (!Array.isArray(latest))
          throw new Error('Không kiểm tra được danh mục.');
        var changed = Array.from(cart).some(function (entry) {
          var previous = products.find(function (product) {
            return product.dbId === entry[0];
          });
          var current = latest.find(function (product) {
            return product.dbId === entry[0];
          });
          return (
            !previous ||
            !current ||
            current.priceVnd !== previous.priceVnd ||
            Boolean(current.outOfStock) !== Boolean(previous.outOfStock) ||
            Boolean(current.outOfStock)
          );
        });
        if (changed) {
          products = latest;
          pendingKey = null;
          render();
          renderCart();
          throw new Error(
            'Giá hoặc sản phẩm đã thay đổi. Kiểm tra lại giỏ trước khi đặt hàng.',
          );
        }
        // Giữ khóa khi mất phản hồi; thay khóa sau mỗi lần sửa giỏ.
        if (!pendingKey) pendingKey = crypto.randomUUID();
        var result = await request('/api/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            Object.assign(formData, {
              items: Array.from(cart, function (entry) {
                return { productId: entry[0], quantity: entry[1] };
              }),
              idempotencyKey: pendingKey,
            }),
          ),
        });
        var orderedItems = Array.from(cart, function (entry) {
          var product = products.find(function (candidate) {
            return candidate.dbId === entry[0];
          });
          var unitPrice = product ? Number(product.priceVnd) || 0 : 0;
          return {
            nameVi: product ? product.nameVi : 'Sản phẩm #' + entry[0],
            quantity: entry[1],
            unitPriceVnd: unitPrice,
            lineTotalVnd: unitPrice * entry[1],
          };
        });
        var submittedName = String(formData.buyerName || '').trim();
        var submittedPhone = String(formData.buyerPhone || '').trim();
        var submittedAddress = String(formData.deliveryAddress || '').trim();
        var submittedNote = String(formData.note || '').trim();
        var orderTimestamp = Number(result.createdAt) || Date.now();

        saveRecentOrder(result.orderCode);

        cart.clear();
        pendingKey = null;
        resetOrderDraft();
        save(false);

        var box = node('div');
        box.className = 'cart-success';

        var iconWrap = node('div');
        iconWrap.className = 'cart-success__icon';
        iconWrap.setAttribute('aria-hidden', 'true');
        var checkSvg = svgNode('svg', {
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          'stroke-width': '2.5',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
        });
        checkSvg.appendChild(svgNode('path', { d: 'M20 6L9 17l-5-5' }));
        iconWrap.appendChild(checkSvg);

        var heading = node('h3', 'Đặt hàng thành công!');
        heading.className = 'cart-success__title';

        var codeBox = node('div');
        codeBox.className = 'cart-success__code-box';
        var codeLabel = node('span', 'Mã đơn hàng:');
        var codeStrong = node('strong', result.orderCode || '');
        codeStrong.className = 'cart-success__code';
        var copyTimer = null;
        var copyBtn = button(
          'Sao chép mã',
          function () {
            var clip =
              typeof navigator !== 'undefined' && navigator.clipboard
                ? navigator.clipboard
                : window.navigator && window.navigator.clipboard;
            var finishCopy = function () {
              copyBtn.textContent = 'Đã sao chép!';
              if (copyTimer) clearTimeout(copyTimer);
              copyTimer = setTimeout(function () {
                copyBtn.textContent = 'Sao chép mã';
              }, 2000);
            };
            if (clip && typeof clip.writeText === 'function') {
              Promise.resolve(clip.writeText(result.orderCode || ''))
                .then(finishCopy)
                .catch(function () {});
            }
          },
          'cart-success__copy',
        );
        codeBox.append(codeLabel, codeStrong, copyBtn);

        var descText =
          result.totalVnd != null
            ? 'Tiệm Cá Heo đã nhận được đơn và sẽ liên hệ xác nhận sớm nhất. Tổng thanh toán dự kiến: ' +
              money(result.totalVnd) +
              (result.shippingVnd === 0
                ? ' (Miễn phí vận chuyển).'
                : ' (gồm phí ship ' + money(result.shippingVnd) + ').')
            : 'Tiệm Cá Heo đã nhận được đơn và sẽ liên hệ xác nhận sớm nhất. Tạm tính tiền hàng: ' +
              money(result.subtotalVnd) +
              '.';
        var desc = node('p', descText);
        desc.className = 'cart-success__desc';

        var snapshotOrder = {
          orderCode: result.orderCode,
          status: result.status || 'PENDING_CONFIRMATION',
          createdAt: orderTimestamp,
          buyerName: submittedName,
          buyerPhone: submittedPhone,
          deliveryAddress: submittedAddress,
          note: submittedNote,
          subtotalVnd: result.subtotalVnd,
          shippingVnd:
            result.shippingVnd !== undefined ? result.shippingVnd : null,
          totalVnd: result.totalVnd !== undefined ? result.totalVnd : null,
          items: orderedItems,
        };
        var trackerWrap = node('div');
        trackerWrap.className = 'cart-success__tracker';
        trackerWrap.appendChild(buildOrderCard(snapshotOrder, true));

        var actions = node('div');
        actions.className = 'cart-success__actions';
        var trackBtn = button(
          'Theo dõi đơn hàng',
          function () {
            show('track', {
              orderCode: result.orderCode,
              buyerPhone: submittedPhone,
              autoLookup: true,
            });
          },
          'btn btn--primary cart-success__track-btn',
        );
        var closeBtn = button(
          'Tiếp tục mua sắm',
          function () {
            dialog.close();
          },
          'btn',
        );
        actions.append(trackBtn, closeBtn);

        box.append(iconWrap, heading, codeBox, desc, trackerWrap, actions);
        content.replaceChildren(box);
        message.textContent = '';
      } catch (error) {
        message.textContent = error.message;
      } finally {
        submit.disabled = false;
        submit.textContent = 'Đặt hàng';
      }
    });
    content.appendChild(form);
  }
  function formatOrderDate(timestamp) {
    if (!Number.isFinite(Number(timestamp))) return '';
    try {
      return new Date(Number(timestamp)).toLocaleString('vi-VN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '';
    }
  }
  function orderStatusMeta(statusCode) {
    return (
      (statusCode &&
        Object.hasOwn(ORDER_STATUS_META, statusCode) &&
        ORDER_STATUS_META[statusCode]) || {
        label: statusCode || 'Đang xử lý',
        tone: 'pending',
        step: 1,
      }
    );
  }
  function buildOrderCard(order, showProgress, statusOnly) {
    var meta = orderStatusMeta(order.status);
    var card = node('article');
    card.className = 'order-card';

    var head = node('div');
    head.className = 'order-card__head';
    var codeEl = node('strong', order.orderCode || '');
    codeEl.className = 'order-card__code';
    var badge = node('span', meta.label);
    badge.className = 'order-status-badge is-' + meta.tone;
    head.append(codeEl, badge);
    card.appendChild(head);

    var dateText = !statusOnly && formatOrderDate(order.createdAt);
    if (dateText) {
      var dateEl = node('p', 'Đặt lúc: ' + dateText);
      dateEl.className = 'order-card__meta';
      card.appendChild(dateEl);
    }

    if (showProgress) {
      if (meta.step === 0) {
        var cancelledNote = node('p', 'Đơn hàng đã kết thúc: ' + meta.label);
        cancelledNote.className = 'order-progress__cancelled';
        card.appendChild(cancelledNote);
      } else {
        var progress = node('ol');
        progress.className = 'order-progress';
        ORDER_PROGRESS_STEPS.forEach(function (stepLabel, index) {
          var stepIndex = index + 1;
          var li = node('li', stepLabel);
          li.className = 'order-progress__step';
          if (stepIndex < meta.step) li.classList.add('is-done');
          else if (stepIndex === meta.step) li.classList.add('is-current');
          progress.appendChild(li);
        });
        card.appendChild(progress);
      }
    }

    if (statusOnly) return card;
    if (order.buyerName) {
      var buyerEl = node('p', 'Người nhận: ' + order.buyerName);
      buyerEl.className = 'order-card__meta';
      card.appendChild(buyerEl);
    }
    if (order.deliveryAddress) {
      var addrEl = node('p', 'Địa chỉ: ' + order.deliveryAddress);
      addrEl.className = 'order-card__meta';
      card.appendChild(addrEl);
    }
    if (order.note) {
      var noteEl = node('p', 'Ghi chú: ' + order.note);
      noteEl.className = 'order-card__meta';
      card.appendChild(noteEl);
    }

    if (Array.isArray(order.items) && order.items.length) {
      var itemList = node('ul');
      itemList.className = 'order-card__items';
      order.items.forEach(function (item) {
        var li = node('li');
        var itemName = item.productName || item.nameVi || 'Sản phẩm';
        var left = node('span', itemName + ' × ' + (item.quantity || 1));
        var lineMoney = Number.isFinite(item.lineTotalVnd)
          ? money(item.lineTotalVnd)
          : Number.isFinite(item.unitPriceVnd) && Number.isFinite(item.quantity)
            ? money(item.unitPriceVnd * item.quantity)
            : '';
        var right = node('span', lineMoney);
        li.append(left, right);
        itemList.appendChild(li);
      });
      card.appendChild(itemList);
    }

    var totals = node('div');
    totals.className = 'order-card__totals';
    var subRow = node('p');
    subRow.append(
      node('span', 'Tạm tính: '),
      node('strong', money(order.subtotalVnd || 0)),
    );
    var shipText =
      order.shippingVnd != null ? money(order.shippingVnd) : 'Chờ tiệm báo';
    var shipRow = node('p');
    shipRow.append(node('span', 'Phí ship: '), node('strong', shipText));
    var totalText =
      order.totalVnd != null
        ? money(order.totalVnd)
        : money(order.subtotalVnd || 0) + ' (chưa gồm ship)';
    var totalRow = node('p');
    totalRow.className = 'order-card__total-row';
    totalRow.append(node('span', 'Tổng cộng: '), node('strong', totalText));
    totals.append(subRow, shipRow, totalRow);
    card.appendChild(totals);

    return card;
  }
  function buildLookupSection(options) {
    var opts = options || {};
    var section = node('section');
    section.className = opts.standalone
      ? 'account-section account-section--standalone'
      : 'account-section';
    var heading = node('h3', 'Tra cứu đơn hàng');
    heading.className = 'account-section__title';
    section.appendChild(heading);

    var hint = node(
      'p',
      'Nhập mã đơn (VD: DH-1234ABCD) và số điện thoại đặt hàng để xem tiến trình đơn.',
    );
    hint.className = 'account-section__hint';
    section.appendChild(hint);

    var lookupForm = node('form');
    lookupForm.className = 'lookup-form';
    var orderCodeInput = null;
    var buyerPhoneInput = null;
    [
      ['orderCode', 'Mã đơn hàng', 'text', 'VD: DH-1234ABCD'],
      ['buyerPhone', 'Số điện thoại', 'tel', 'VD: 0396383900'],
    ].forEach(function (field) {
      var label = node('label', field[1]);
      var input = node('input');
      input.name = field[0];
      input.type = field[2];
      input.placeholder = field[3];
      input.required = true;
      if (field[0] === 'orderCode') orderCodeInput = input;
      else if (field[0] === 'buyerPhone') buyerPhoneInput = input;
      label.appendChild(input);
      lookupForm.appendChild(label);
    });
    var submitBtn = node('button', 'Tra cứu đơn');
    submitBtn.type = 'submit';
    submitBtn.className = 'btn btn--primary shop-submit';
    lookupForm.appendChild(submitBtn);

    var lookupMsg = node('p');
    lookupMsg.className = 'lookup-message';
    lookupMsg.setAttribute('role', 'status');
    lookupMsg.setAttribute('aria-live', 'polite');

    var lookupResult = node('div');
    lookupResult.className = 'lookup-result';

    var lookupToken = 0;
    async function runLookup(orderCode, buyerPhone) {
      var currentToken = ++lookupToken;
      var code = String(orderCode || '').trim();
      var phone = String(buyerPhone || '').trim();
      lookupMsg.textContent = 'Đang tra cứu...';
      lookupResult.replaceChildren();
      submitBtn.disabled = true;
      try {
        var found = await request('/api/orders/lookup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderCode: code,
            buyerPhone: phone,
          }),
        });
        if (currentToken !== lookupToken) return;
        lookupMsg.textContent = '';
        lookupResult.replaceChildren(buildOrderCard(found, true, true));
        lookupResult.appendChild(
          button(
            'Làm mới trạng thái',
            function () {
              runLookup(code, phone);
            },
            'order-refresh-btn',
          ),
        );
      } catch (error) {
        if (currentToken !== lookupToken) return;
        lookupMsg.textContent = error.message;
      } finally {
        if (currentToken === lookupToken) submitBtn.disabled = false;
      }
    }

    var recentOrders = loadRecentOrders();
    if (recentOrders.length) {
      var recentBox = node('div');
      recentBox.className = 'recent-orders';
      var recentLabel = node('span', 'Đơn hàng vừa đặt gần đây:');
      recentLabel.className = 'recent-orders__label';
      recentBox.appendChild(recentLabel);
      var chipsWrap = node('div');
      chipsWrap.className = 'recent-orders__list';
      recentOrders.forEach(function (code) {
        chipsWrap.appendChild(
          button(
            code,
            function () {
              ++lookupToken;
              lookupResult.replaceChildren();
              lookupMsg.textContent = '';
              submitBtn.disabled = false;
              orderCodeInput.value = code;
              buyerPhoneInput.value = '';
              buyerPhoneInput.focus();
            },
            'recent-order-chip',
          ),
        );
      });
      recentBox.appendChild(chipsWrap);
      section.appendChild(recentBox);
    }

    lookupForm.addEventListener('submit', function (event) {
      event.preventDefault();
      var data = Object.fromEntries(new FormData(lookupForm));
      runLookup(data.orderCode, data.buyerPhone);
    });

    if (opts.orderCode && orderCodeInput) {
      orderCodeInput.value = String(opts.orderCode);
    }
    if (opts.buyerPhone && buyerPhoneInput) {
      buyerPhoneInput.value = String(opts.buyerPhone);
    }

    section.append(lookupForm, lookupMsg, lookupResult);

    if (opts.autoLookup && opts.orderCode && opts.buyerPhone) {
      runLookup(opts.orderCode, opts.buyerPhone);
    }

    return section;
  }
  function buildUserOrdersSection(headingText, renderToken) {
    var ordersSection = node('section');
    ordersSection.className = 'account-section';
    var ordersTitle = node('h3', headingText);
    ordersTitle.className = 'account-section__title';
    var ordersBox = node('div');
    ordersBox.className = 'order-list';
    ordersBox.appendChild(node('p', 'Đang tải đơn hàng...'));
    ordersSection.append(ordersTitle, ordersBox);

    request('/api/orders/mine')
      .then(function (orders) {
        if (renderToken !== accountRenderToken) return;
        ordersBox.replaceChildren();
        if (!Array.isArray(orders) || !orders.length) {
          var emptyOrders = node('p', 'Bạn chưa có đơn hàng nào.');
          emptyOrders.className = 'account-section__hint';
          ordersBox.appendChild(emptyOrders);
          return;
        }
        orders.forEach(function (order) {
          ordersBox.appendChild(buildOrderCard(order, false));
        });
      })
      .catch(function (error) {
        if (renderToken !== accountRenderToken) return;
        ordersBox.replaceChildren();
        var errMsg = node(
          'p',
          error.message || 'Không tải được danh sách đơn hàng.',
        );
        errMsg.className = 'lookup-message';
        ordersBox.appendChild(errMsg);
      });

    return ordersSection;
  }
  function renderTrackOrder(options) {
    var renderToken = ++accountRenderToken;
    title.textContent = 'Theo dõi đơn hàng';
    content.replaceChildren();
    content.appendChild(
      buildLookupSection(Object.assign({ standalone: true }, options || {})),
    );
    if (user) {
      content.appendChild(
        buildUserOrdersSection('Đơn hàng tài khoản của tôi', renderToken),
      );
    }
  }
  function renderMobileDemoTrack() {
    // ponytail: Static GitHub Pages only; use the existing API lookup on hosted backends.
    var samples = [
      [
        'Đã xác nhận',
        'TCH-DEMO-001',
        'Thiệp Cặp Đôi Giáng Sinh',
        1,
        'img/thiep-cap-doi-noel.jpg',
      ],
      [
        'Chuẩn bị hàng',
        'TCH-DEMO-002',
        'Thiệp Cún Giáng Sinh An Lành',
        2,
        'img/thiep-cun-hop-qua.jpg',
      ],
      [
        'Đang giao',
        'TCH-DEMO-003',
        'Thiệp Cụng Ly Giáng Sinh',
        1,
        'img/thiep-anh-em-cot-cheo.jpg',
      ],
      [
        'Đã giao',
        'TCH-DEMO-004',
        'Thiệp Cặp Đôi Giáng Sinh',
        3,
        'img/thiep-cap-doi-noel.jpg',
      ],
    ];
    title.textContent = 'Theo dõi đơn hàng';
    var notice = node(
      'p',
      'Đơn hàng mẫu · Chỉ để xem giao diện, không phải thông tin đơn hàng thật.',
    );
    notice.className = 'demo-orders__notice';
    var statuses = node('div');
    statuses.className = 'demo-orders__statuses';
    statuses.setAttribute('aria-label', 'Chọn trạng thái đơn hàng mẫu');
    var detail = node('div');
    detail.className = 'demo-orders__detail';
    detail.setAttribute('aria-live', 'polite');
    samples.forEach(function (sample, index) {
      var tab = button(
        sample[0],
        function () {
          statuses.querySelectorAll('button').forEach(function (item) {
            item.setAttribute('aria-pressed', String(item === tab));
          });
          var heading = node('strong', sample[0]);
          var code = node('p', 'Mã đơn mẫu: ' + sample[1]);
          var item = node('div');
          item.className = 'demo-orders__item';
          var image = node('img');
          image.src = sample[4];
          image.alt = sample[2];
          image.width = 64;
          image.height = 64;
          var info = node('span', sample[2] + ' · SL: ' + sample[3]);
          item.append(image, info);
          detail.replaceChildren(heading, code, item);
        },
        'demo-orders__status',
      );
      tab.setAttribute('aria-pressed', String(index === 0));
      statuses.appendChild(tab);
    });
    content.replaceChildren(notice, statuses, detail);
    statuses.firstElementChild.click();
  }
  function renderAccount() {
    var renderToken = ++accountRenderToken;
    title.textContent = 'Tài khoản';
    content.replaceChildren();
    if (user) {
      var bar = node('div');
      bar.className = 'account-bar';
      var emailText = node('p', 'Đang đăng nhập: ' + user.email);
      emailText.className = 'account-bar__email';
      var barActions = node('div');
      barActions.className = 'account-bar__actions';
      barActions.appendChild(
        button(
          'Trở lại giỏ',
          function () {
            show('cart');
          },
          'btn',
        ),
      );
      barActions.appendChild(
        button(
          'Đăng xuất',
          async function () {
            try {
              await request('/api/auth/logout', { method: 'POST' });
              user = null;
              pendingKey = null;
              renderAccount();
            } catch (error) {
              message.textContent = error.message;
            }
          },
          'btn',
        ),
      );
      bar.append(emailText, barActions);
      content.appendChild(bar);

      content.appendChild(
        buildUserOrdersSection('Đơn hàng của tôi', renderToken),
      );
      content.appendChild(buildLookupSection());
      return;
    }
    var form = node('form');
    form.className = 'account-auth-form';
    [
      ['email', 'Email', 'email'],
      ['password', 'Mật khẩu (ít nhất 12 ký tự)', 'password'],
    ].forEach(function (field) {
      var label = node('label', field[1]);
      var input = node('input');
      input.name = field[0];
      input.type = field[2];
      input.required = true;
      if (field[0] === 'password') input.minLength = 12;
      label.appendChild(input);
      form.appendChild(label);
    });
    var authBtns = node('div');
    authBtns.className = 'account-auth-form__actions';
    ['login', 'register'].forEach(function (action) {
      var submit = node('button', action === 'login' ? 'Đăng nhập' : 'Đăng ký');
      submit.type = 'submit';
      submit.value = action;
      submit.name = 'action';
      submit.className = action === 'login' ? 'btn btn--primary' : 'btn';
      authBtns.appendChild(submit);
    });
    form.appendChild(authBtns);
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      var submit = event.submitter;
      var data = Object.fromEntries(new FormData(form));
      delete data.action;
      Array.from(form.querySelectorAll('button')).forEach(function (item) {
        item.disabled = true;
      });
      try {
        user = await request('/api/auth/' + submit.value, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        });
        form.reset();
        show('cart');
      } catch (error) {
        message.textContent = error.message;
      } finally {
        Array.from(form.querySelectorAll('button')).forEach(function (item) {
          item.disabled = false;
        });
      }
    });
    content.appendChild(form);
    content.appendChild(buildLookupSection());
  }
  document.addEventListener('shop:catalog', function (event) {
    products = event.detail.products;
    cardFor = event.detail.cardFor;
    updateCategoryCounts();
    render();
  });
  document.addEventListener('shop:categories', function (event) {
    renderCategories(event.detail);
  });
  document.addEventListener('shop:settings', function (event) {
    var data = (event && event.detail) || {};
    shippingConfig.defaultShippingVnd = parseSettingVnd(
      data.defaultShippingVnd,
    );
    shippingConfig.freeShipMinVnd = parseSettingVnd(data.freeShipMinVnd);
    if (
      dialog &&
      dialog.open &&
      title.textContent === 'Giỏ hàng' &&
      cart.size
    ) {
      renderCart();
    }
  });
  document.addEventListener('shop:select-category', function (event) {
    category.value = event.detail || '';
    visible = 8;
    render();
  });
  document.addEventListener('shop:open-cart', function () {
    show('cart');
  });
  document.addEventListener('shop:open-track', function (event) {
    show('track', (event && event.detail) || {});
  });
  document.addEventListener('shop:add', function (event) {
    var product = event.detail;
    if (
      !product ||
      product.outOfStock ||
      !Number.isSafeInteger(product.dbId) ||
      !products.some(function (item) {
        return item.dbId === product.dbId;
      })
    )
      return;
    if (!cart.has(product.dbId) && cart.size >= 20) {
      status.textContent = 'Giỏ hàng tối đa 20 sản phẩm.';
      return;
    }
    cart.set(product.dbId, Math.min(99, (cart.get(product.dbId) || 0) + 1));
    pendingKey = null;
    save(true);
    status.textContent = 'Đã thêm ' + product.nameVi + ' vào giỏ.';
    document.dispatchEvent(new CustomEvent('shop:added', { detail: product }));
  });
  search.addEventListener('input', function () {
    visible = 8;
    render();
  });
  category.addEventListener('change', function () {
    visible = 8;
    render();
  });
  if (sort) {
    sort.addEventListener('change', function () {
      visible = 8;
      render();
    });
  }
  document
    .querySelector('[data-shop-filters]')
    .addEventListener('submit', function (event) {
      event.preventDefault();
    });
  document
    .querySelector('[data-shop-clear]')
    .addEventListener('click', function () {
      search.value = '';
      category.value = '';
      if (sort) sort.value = 'newest';
      visible = 8;
      render();
    });
  more.addEventListener('click', function () {
    visible += 8;
    render();
  });
  function handleCategoryButtonClick(slug) {
    category.value = category.value === slug ? '' : slug;
    visible = 8;
    render();
  }
  if (categoriesContainer) {
    categoriesContainer.addEventListener('click', function (event) {
      var btn = event.target.closest('[data-shop-category]');
      if (!btn) return;
      handleCategoryButtonClick(btn.dataset.shopCategory || '');
    });
  } else {
    document.querySelectorAll('[data-shop-category]').forEach(function (item) {
      item.addEventListener('click', function () {
        handleCategoryButtonClick(item.dataset.shopCategory || '');
      });
    });
  }
  document.querySelectorAll('[data-cart-open]').forEach(function (item) {
    item.addEventListener('click', function () {
      show('cart');
    });
  });
  document.querySelectorAll('[data-account-open]').forEach(function (item) {
    item.addEventListener('click', function () {
      show('account');
    });
  });
  document.querySelectorAll('[data-track-open]').forEach(function (item) {
    item.addEventListener('click', function (event) {
      event.preventDefault();
      show('track');
    });
  });
  document
    .querySelectorAll('[data-mobile-orders-open]')
    .forEach(function (item) {
      item.addEventListener('click', function () {
        show('track');
      });
    });
  document
    .querySelector('[data-shop-close]')
    .addEventListener('click', function () {
      dialog.close();
    });
  updateCategoryCounts();
  async function initSession() {
    try {
      var res = await fetch('/api/auth/session', {
        credentials: 'same-origin',
      });
      if (res && res.status === 404) {
        var me = await request('/api/auth/me');
        user =
          me && typeof me === 'object' && !Array.isArray(me) && me.email
            ? me
            : null;
        return;
      }
      if (res && res.ok) {
        var data = await res.json().catch(function () {
          return null;
        });
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          if (Object.prototype.hasOwnProperty.call(data, 'user')) {
            user =
              data.user &&
              typeof data.user === 'object' &&
              typeof data.user.email === 'string'
                ? data.user
                : null;
          } else if (typeof data.email === 'string') {
            user = data;
          } else {
            user = null;
          }
        }
      }
    } catch {
      try {
        var fallback = await request('/api/auth/me');
        user =
          fallback &&
          typeof fallback === 'object' &&
          !Array.isArray(fallback) &&
          fallback.email
            ? fallback
            : null;
      } catch {
        user = null;
      }
    }
  }
  if (!preview) initSession();
})();
