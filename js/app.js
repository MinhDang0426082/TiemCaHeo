// ============================================================
//  PEACHY POST — HÀNH VI
//
//  Đọc danh mục, sản phẩm và ảnh Hero từ API, kết hợp hình vẽ ART:
//    1. Đồng bộ 3 ảnh nổi bật Hero & Danh mục động
//    2. Dựng lưới thẻ sản phẩm (hỗ trợ hover ảnh thứ 2)
//    3. Mở modal chi tiết (gallery 1-3 ảnh có thumbnail + vuốt)
//    4. Live Search Dropdown đề xuất không dấu thời gian thực
//    5. Hiệu ứng cuộn trang mượt mà (Glass header, Progress bar, Stagger, Back-to-top)
// ============================================================

(function () {
  'use strict';

  var catalog = [];
  var categories = [];
  var validMedia = /^\/media\/[a-f0-9-]{36}\.webp$/;
  var validHeroUrl = /^(?:\/media\/[a-f0-9-]{36}\.webp|img\/[\w.-]+)$/;
  var DEFAULT_ABOUT_IMG = 'img/logo-tiem-ca-heo.png';
  var lastBuyButton = null;

  function isMotionAllowed() {
    var reduced =
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var tier = window.PeachyCap ? window.PeachyCap.state.tier : 'low';
    return !reduced && tier !== 'min';
  }

  function artOf(product) {
    return (
      (typeof ART !== 'undefined' &&
        ART &&
        Object.hasOwn(ART, product.art) &&
        ART[product.art]) ||
      ''
    );
  }

  function productImages(product) {
    var list = [];
    if (Array.isArray(product.images)) {
      product.images.forEach(function (url) {
        if (typeof url === 'string' && validMedia.test(url)) list.push(url);
      });
    }
    if (
      !list.length &&
      typeof product.imageUrl === 'string' &&
      validMedia.test(product.imageUrl)
    ) {
      list.push(product.imageUrl);
    }
    return list.slice(0, 3);
  }

  function productArt(product, target, allowHoverAlt) {
    var imgs = productImages(product);
    if (imgs.length) {
      var image = el('img', 'card__img-main');
      image.src = imgs[0];
      image.alt = product.nameVi || 'Ảnh sản phẩm';
      image.addEventListener(
        'error',
        function () {
          image.remove();
          target.innerHTML = artOf(product);
        },
        { once: true },
      );
      target.appendChild(image);
      if (allowHoverAlt && imgs.length > 1) {
        var altImg = el('img', 'card__img-alt');
        altImg.src = imgs[1];
        altImg.alt = '';
        altImg.setAttribute('aria-hidden', 'true');
        altImg.loading = 'lazy';
        target.classList.add('has-alt-img');
        target.appendChild(altImg);
      }
    } else {
      target.innerHTML = artOf(product);
    }
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function normalize(text) {
    return String(text || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/đ/g, 'd');
  }

  function categoryNameOf(slug) {
    if (!slug) return '';
    var found = categories.find(function (item) {
      return item.slug === slug;
    });
    return found ? found.name : slug;
  }

  function buyControl(product, className) {
    if (product.outOfStock) {
      var oosBtn = el('button', className, 'Tạm hết hàng');
      oosBtn.type = 'button';
      oosBtn.disabled = true;
      oosBtn.setAttribute('aria-disabled', 'true');
      oosBtn.setAttribute('aria-label', product.nameVi + ' hiện tạm hết hàng');
      return oosBtn;
    }
    var button = el('button', className, 'Thêm vào giỏ');
    button.type = 'button';
    button.setAttribute('aria-label', 'Thêm ' + product.nameVi + ' vào giỏ');
    button.addEventListener('click', function () {
      lastBuyButton = button;
      document.dispatchEvent(new CustomEvent('shop:add', { detail: product }));
      setTimeout(function () {
        if (lastBuyButton === button) lastBuyButton = null;
      }, 0);
    });
    return button;
  }

  // ----------------------------------------------------------
  //  2. Lưới thẻ sản phẩm
  // ----------------------------------------------------------
  function cardFor(product) {
    var card = el('article', 'card');
    card.dataset.id = product.id;
    if (product.outOfStock) card.classList.add('card--out-of-stock');

    var imgs = productImages(product);
    var art = el('div', 'card__art');
    productArt(product, art, true);
    art.addEventListener('click', function () {
      openModal(product, art);
    });
    if (product.outOfStock) {
      art.appendChild(el('span', 'card__stock-badge', 'Tạm hết hàng'));
    }
    if (imgs.length > 1) {
      var imgCount = el('span', 'card__img-count', '1/' + imgs.length);
      imgCount.setAttribute('aria-label', 'Có ' + imgs.length + ' ảnh');
      art.appendChild(imgCount);
    }

    var text = el('div', 'card__text');

    var body = el('div', 'card__body');
    var nameHeading = el('h3', 'card__name', product.nameVi);
    nameHeading.addEventListener('click', function () {
      openModal(product, nameHeading);
    });
    body.appendChild(nameHeading);
    if (product.taglineVi)
      body.appendChild(el('p', 'card__tagline', product.taglineVi));

    var foot = el('div', 'card__foot');
    var footTop = el('div', 'card__foot-top');
    footTop.appendChild(el('p', 'card__price', product.price));

    var open = el('button', 'card__open', 'Xem chi tiết');
    open.type = 'button';
    open.addEventListener('click', function () {
      openModal(product, open);
    });
    footTop.appendChild(open);

    var actions = el('div', 'card__actions');
    actions.appendChild(buyControl(product, 'btn btn--primary card__buy'));
    foot.append(footTop, actions);

    text.appendChild(body);
    text.appendChild(foot);

    card.appendChild(art);
    card.appendChild(text);
    return card;
  }

  function renderGrid() {
    var grid = document.querySelector('[data-grid]');
    if (!grid) return;

    document.dispatchEvent(
      new CustomEvent('shop:catalog', {
        detail: { products: catalog, cardFor: cardFor },
      }),
    );
  }

  // ----------------------------------------------------------
  //  3. Modal chi tiết (Gallery 1-3 ảnh + vuốt)
  // ----------------------------------------------------------
  var modalRoot = document.getElementById('modal-root');
  var lastTrigger = null;

  var SPECS = [
    'Khổ A6 · 14,8 × 10,5 cm',
    'Giấy mỹ thuật 300gsm',
    'In 4 màu, mặt sau để trống',
    'Kèm túi bảo vệ và sticker nhỏ',
  ];

  function buildGallery(product) {
    var imgs = productImages(product);
    var wrapper = el('div', 'modal__gallery');
    var stage = el('div', 'modal__art');

    if (imgs.length <= 1) {
      productArt(product, stage, false);
      wrapper.appendChild(stage);
      return wrapper;
    }

    var current = 0;
    var mainImg = el('img', 'modal__main-img');
    mainImg.alt = product.nameVi || 'Ảnh sản phẩm';
    stage.appendChild(mainImg);

    var prevBtn = el('button', 'modal__nav modal__nav--prev', '‹');
    prevBtn.type = 'button';
    prevBtn.setAttribute('aria-label', 'Ảnh trước');
    var nextBtn = el('button', 'modal__nav modal__nav--next', '›');
    nextBtn.type = 'button';
    nextBtn.setAttribute('aria-label', 'Ảnh sau');
    stage.append(prevBtn, nextBtn);

    var thumbs = el('div', 'modal__thumbs');
    var thumbButtons = imgs.map(function (url, idx) {
      var btn = el('button', 'modal__thumb');
      btn.type = 'button';
      btn.setAttribute('aria-label', 'Xem ảnh ' + (idx + 1));
      var img = el('img');
      img.src = url;
      img.alt = '';
      btn.appendChild(img);
      btn.addEventListener('click', function () {
        setIndex(idx);
      });
      thumbs.appendChild(btn);
      return btn;
    });

    function setIndex(index) {
      current = (index + imgs.length) % imgs.length;
      mainImg.src = imgs[current];
      thumbButtons.forEach(function (btn, idx) {
        btn.classList.toggle('is-active', idx === current);
        btn.setAttribute('aria-pressed', String(idx === current));
      });
    }

    prevBtn.addEventListener('click', function () {
      setIndex(current - 1);
    });
    nextBtn.addEventListener('click', function () {
      setIndex(current + 1);
    });

    var touchStartX = null;
    stage.addEventListener(
      'touchstart',
      function (event) {
        if (event.touches.length === 1) touchStartX = event.touches[0].clientX;
      },
      { passive: true },
    );
    stage.addEventListener(
      'touchend',
      function (event) {
        if (touchStartX == null || !event.changedTouches.length) return;
        var dx = event.changedTouches[0].clientX - touchStartX;
        touchStartX = null;
        if (Math.abs(dx) > 36) setIndex(current + (dx < 0 ? 1 : -1));
      },
      { passive: true },
    );

    setIndex(0);
    wrapper.append(stage, thumbs);
    return wrapper;
  }

  function buildModal(product) {
    var modal = el('div', 'modal');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'modal-title');

    var close = el('button', 'modal__close', '✕');
    close.type = 'button';
    close.setAttribute('aria-label', 'Đóng');
    close.addEventListener('click', closeModal);

    var gallery = buildGallery(product);

    var info = el('div', 'modal__info');
    var title = el('h2', 'modal__name', product.nameVi);
    title.id = 'modal-title';
    info.appendChild(title);
    if (product.category) {
      info.appendChild(
        el('p', 'modal__category', categoryNameOf(product.category)),
      );
    }
    info.appendChild(el('p', 'modal__price', product.price));

    var desc = el('div', 'modal__desc');
    desc.appendChild(el('p', 'modal__desc-vi', product.descVi));
    info.appendChild(desc);

    var specs = el('ul', 'modal__specs');
    var activeSpecs =
      Array.isArray(product.specs) && product.specs.length
        ? product.specs
        : SPECS;
    activeSpecs.forEach(function (line) {
      specs.appendChild(el('li', null, line));
    });
    info.appendChild(specs);

    var actions = el('div', 'modal__actions');
    actions.appendChild(buyControl(product, 'btn btn--primary'));
    var extUrl = safeHttpsUrl(product.link);
    if (extUrl) {
      var extLink = el('a', 'btn modal__ext-link', 'Xem link ngoài ↗');
      extLink.href = extUrl;
      extLink.target = '_blank';
      extLink.rel = 'noopener noreferrer';
      actions.appendChild(extLink);
    }
    info.appendChild(actions);

    var handle = el('span', 'sheet-handle');
    handle.setAttribute('aria-hidden', 'true');
    modal.appendChild(handle);
    modal.appendChild(close);
    modal.appendChild(gallery);
    modal.appendChild(info);
    return modal;
  }

  function openModal(product, trigger) {
    if (!modalRoot) return;
    lastTrigger = trigger || null;

    modalRoot.innerHTML = '';
    modalRoot.appendChild(buildModal(product));
    modalRoot.hidden = false;
    document.body.style.overflow = 'hidden';

    var close = modalRoot.querySelector('.modal__close');
    if (close) close.focus();
  }

  function closeModal() {
    if (!modalRoot || modalRoot.hidden) return;
    modalRoot.hidden = true;
    modalRoot.innerHTML = '';
    document.body.style.overflow = '';
    if (lastTrigger && document.contains(lastTrigger)) lastTrigger.focus();
    lastTrigger = null;
  }

  if (modalRoot) {
    modalRoot.addEventListener('click', function (event) {
      if (event.target === modalRoot) closeModal();
    });
  }

  document.addEventListener('keydown', function (event) {
    if (!modalRoot || modalRoot.hidden) return;
    if (event.key === 'Escape') {
      closeModal();
    } else if (event.key === 'Tab') {
      var focusable = Array.prototype.slice.call(
        modalRoot.querySelectorAll(
          'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (!focusable.length) return;
      var first = focusable[0];
      var last = focusable[focusable.length - 1];
      if (
        event.shiftKey &&
        (document.activeElement === first ||
          !modalRoot.contains(document.activeElement))
      ) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last ||
          !modalRoot.contains(document.activeElement))
      ) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  // ----------------------------------------------------------
  //  4. Live Search Dropdown (Debounce 200ms, tìm không dấu)
  // ----------------------------------------------------------
  function highlightText(target, text, term) {
    var raw = String(text || '');
    if (!term) {
      target.textContent = raw;
      return;
    }
    var normChars = [];
    var indexMap = [];
    for (var i = 0; i < raw.length; i++) {
      var piece = normalize(raw[i]);
      for (var j = 0; j < piece.length; j++) {
        normChars.push(piece[j]);
        indexMap.push(i);
      }
    }
    var normFull = normChars.join('');
    var pos = normFull.indexOf(term);
    if (pos === -1) {
      target.textContent = raw;
      return;
    }
    var startOrig = indexMap[pos];
    var endOrig = indexMap[pos + term.length - 1] + 1;
    if (startOrig > 0)
      target.appendChild(document.createTextNode(raw.slice(0, startOrig)));
    var mark = el('mark', null, raw.slice(startOrig, endOrig));
    target.appendChild(mark);
    if (endOrig < raw.length)
      target.appendChild(document.createTextNode(raw.slice(endOrig)));
  }

  function initLiveSearch() {
    var openBtn = document.querySelector('[data-search-open]');
    var panel = document.getElementById('live-search-panel');
    var input = document.getElementById('live-search-input');
    var closeBtn = document.querySelector('[data-search-close]');
    var results = document.querySelector('[data-live-search-results]');
    if (!openBtn || !panel || !input || !results) return;

    var timer = null;

    function positionPanel() {
      var header = document.getElementById('site-header');
      if (header) {
        var bottom = Math.round(header.getBoundingClientRect().bottom);
        panel.style.top = bottom + 8 + 'px';
      }
    }

    function setOpen(open) {
      panel.hidden = !open;
      openBtn.setAttribute('aria-expanded', String(open));
      if (open) {
        positionPanel();
        renderSuggestions(input.value);
        input.focus();
      }
    }

    function renderProductRow(product, normTerm) {
      var item = el('button', 'live-search__item');
      item.type = 'button';
      var thumb = el('span', 'live-search__thumb');
      productArt(product, thumb, false);
      var meta = el('span', 'live-search__meta');
      var name = el('strong', 'live-search__name');
      highlightText(name, product.nameVi, normTerm);
      meta.appendChild(name);
      var catName = categoryNameOf(product.category);
      if (catName) meta.appendChild(el('small', 'live-search__cat', catName));
      var price = el('span', 'live-search__price', product.price);
      item.append(thumb, meta, price);
      item.addEventListener('click', function () {
        setOpen(false);
        openModal(product, openBtn);
      });
      return item;
    }

    function renderSuggestions(rawQuery) {
      results.replaceChildren();
      var normTerm = normalize(String(rawQuery || '').trim());
      if (!normTerm) {
        if (categories.length) {
          var catBlock = el('div', 'live-search__section');
          catBlock.appendChild(
            el('p', 'live-search__heading', 'Danh mục nổi bật'),
          );
          var chips = el('div', 'live-search__chips');
          categories.forEach(function (cat) {
            var chip = el('button', 'live-search__chip', cat.name);
            chip.type = 'button';
            chip.addEventListener('click', function () {
              setOpen(false);
              document.dispatchEvent(
                new CustomEvent('shop:select-category', { detail: cat.slug }),
              );
              document
                .getElementById('san-pham')
                ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            });
            chips.appendChild(chip);
          });
          catBlock.appendChild(chips);
          results.appendChild(catBlock);
        }
        if (catalog.length) {
          var recBlock = el('div', 'live-search__section');
          recBlock.appendChild(
            el('p', 'live-search__heading', 'Sản phẩm gợi ý'),
          );
          catalog.slice(0, 5).forEach(function (product) {
            recBlock.appendChild(renderProductRow(product, ''));
          });
          results.appendChild(recBlock);
        }
        return;
      }

      var matches = catalog.filter(function (product) {
        return normalize(
          product.nameVi +
            ' ' +
            (product.nameEn || '') +
            ' ' +
            categoryNameOf(product.category),
        ).includes(normTerm);
      });
      if (!matches.length) {
        results.appendChild(
          el(
            'p',
            'live-search__empty',
            'Không tìm thấy sản phẩm phù hợp với "' + rawQuery.trim() + '".',
          ),
        );
        return;
      }
      var listBlock = el('div', 'live-search__section');
      listBlock.appendChild(
        el(
          'p',
          'live-search__heading',
          'Tìm thấy ' + matches.length + ' sản phẩm',
        ),
      );
      matches.slice(0, 8).forEach(function (product) {
        listBlock.appendChild(renderProductRow(product, normTerm));
      });
      results.appendChild(listBlock);
    }

    openBtn.addEventListener('click', function () {
      setOpen(panel.hidden);
    });
    if (closeBtn) {
      closeBtn.addEventListener('click', function () {
        if (input.value) {
          input.value = '';
          renderSuggestions('');
          input.focus();
        } else {
          setOpen(false);
          openBtn.focus();
        }
      });
    }
    window.addEventListener(
      'resize',
      function () {
        if (!panel.hidden) positionPanel();
      },
      { passive: true },
    );
    input.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () {
        renderSuggestions(input.value);
      }, 200);
    });
    document.addEventListener('click', function (event) {
      if (panel.hidden) return;
      if (!panel.contains(event.target) && !openBtn.contains(event.target)) {
        setOpen(false);
      }
    });
    document.addEventListener('keydown', function (event) {
      if (!panel.hidden && event.key === 'Escape') {
        setOpen(false);
        openBtn.focus();
      }
    });
  }

  // ----------------------------------------------------------
  //  5. Hình "Về shop", FAQ, Settings & Hero động
  // ----------------------------------------------------------
  function applyAboutImage(url, altText) {
    var safeSrc =
      typeof url === 'string' && validHeroUrl.test(url)
        ? url
        : DEFAULT_ABOUT_IMG;
    document.querySelectorAll('[data-showcase]').forEach(function (node) {
      var img = el('img');
      img.src = safeSrc;
      img.alt = altText || 'Tiệm Cá Heo';
      img.loading = 'lazy';
      if (safeSrc !== DEFAULT_ABOUT_IMG) {
        img.addEventListener(
          'error',
          function () {
            img.src = DEFAULT_ABOUT_IMG;
          },
          { once: true },
        );
      }
      node.replaceChildren(img);
    });
  }

  function applyFaq(faqItems) {
    var faqList = document.querySelector('#hoi-dap .faq');
    if (!faqList || !Array.isArray(faqItems) || !faqItems.length) return;
    var validItems = faqItems.filter(function (item) {
      return item && typeof item.q === 'string' && item.q.trim();
    });
    if (!validItems.length) return;
    faqList.replaceChildren();
    validItems.forEach(function (item) {
      var li = el('li');
      li.appendChild(el('p', 'faq__q', item.q.trim()));
      li.appendChild(
        el('p', 'faq__a', typeof item.a === 'string' ? item.a.trim() : ''),
      );
      faqList.appendChild(li);
    });
    observeReveals();
  }

  function safeHttpsUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return '';
    try {
      var parsed = new URL(value.trim());
      return parsed.protocol === 'https:' ? parsed.href : '';
    } catch {
      return '';
    }
  }

  function updateContactSlot(selector, text, href, isExternal) {
    var slot = document.querySelector(selector);
    if (!slot) return;
    var existing = slot.querySelector('.closing__item');
    var icon = existing && existing.querySelector('svg');
    var label = String(text || '').trim();
    if (!label) {
      slot.hidden = true;
      return;
    }
    slot.hidden = false;
    var container = href
      ? el('a', 'closing__item')
      : el('span', 'closing__item');
    if (href) {
      container.href = href;
      if (isExternal) {
        container.target = '_blank';
        container.rel = 'noopener noreferrer';
      } else if (href.startsWith('tel:')) {
        container.title = 'Gọi hoặc nhắn Zalo ' + label;
      }
    }
    if (icon) container.appendChild(icon.cloneNode(true));
    container.appendChild(el('span', null, label));
    slot.replaceChildren(container);
  }

  function updateFabChannel(linkSel, labelSel, labelText, href, isExternal) {
    var link = document.querySelector(linkSel);
    if (!link) return;
    var cleanLabel = String(labelText || '').trim();
    if (!cleanLabel || !href) {
      link.hidden = true;
      return;
    }
    link.hidden = false;
    link.href = href;
    if (isExternal) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    } else {
      link.removeAttribute('target');
      link.removeAttribute('rel');
    }
    var labelNode = link.querySelector(labelSel);
    if (labelNode) labelNode.textContent = cleanLabel;
  }

  var HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

  function hexToRgb(hex) {
    return {
      r: parseInt(hex.slice(1, 3), 16),
      g: parseInt(hex.slice(3, 5), 16),
      b: parseInt(hex.slice(5, 7), 16),
    };
  }

  function rgbToHex(r, g, b) {
    var clamp = function (v) {
      return Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, '0');
    };
    return '#' + clamp(r) + clamp(g) + clamp(b);
  }

  function mixColor(baseHex, targetRgb, ratio) {
    var a = hexToRgb(baseHex);
    return rgbToHex(
      a.r + (targetRgb.r - a.r) * ratio,
      a.g + (targetRgb.g - a.g) * ratio,
      a.b + (targetRgb.b - a.b) * ratio,
    );
  }

  function contrastOnColor(hex) {
    var c = hexToRgb(hex);
    var toLin = function (ch) {
      var n = ch / 255;
      return n <= 0.03928 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4);
    };
    var lum = 0.2126 * toLin(c.r) + 0.7152 * toLin(c.g) + 0.0722 * toLin(c.b);
    return lum > 0.46 ? '#1f2a55' : '#ffffff';
  }

  function applyTheme(settings) {
    if (!settings || typeof settings !== 'object') return;
    var bg = HEX_COLOR_RE.test(settings.themeBg || '')
      ? settings.themeBg.toLowerCase()
      : '#fff0f5';
    var surface = HEX_COLOR_RE.test(settings.themeSurface || '')
      ? settings.themeSurface.toLowerCase()
      : '#ffd9e4';
    var accent = HEX_COLOR_RE.test(settings.themeAccent || '')
      ? settings.themeAccent.toLowerCase()
      : '#d92d4c';
    var ink = HEX_COLOR_RE.test(settings.themeInk || '')
      ? settings.themeInk.toLowerCase()
      : '#1f2a55';
    var footerBg = HEX_COLOR_RE.test(settings.themeFooterBg || '')
      ? settings.themeFooterBg.toLowerCase()
      : '#24294a';

    var bgRgb = hexToRgb(bg);
    var inkRgb = hexToRgb(ink);
    var vars = {
      '--bg': bg,
      '--surface': surface,
      '--accent': accent,
      '--accent-dk': mixColor(accent, { r: 0, g: 0, b: 0 }, 0.14),
      '--on-accent': contrastOnColor(accent),
      '--ink': ink,
      '--muted': mixColor(ink, bgRgb, 0.22),
      '--line':
        'rgba(' + inkRgb.r + ', ' + inkRgb.g + ', ' + inkRgb.b + ', 0.16)',
      '--footer-bg': footerBg,
      '--nav-scrolled-bg':
        'rgba(' + bgRgb.r + ', ' + bgRgb.g + ', ' + bgRgb.b + ', 0.86)',
    };
    var rootStyle = document.documentElement.style;
    Object.keys(vars).forEach(function (prop) {
      rootStyle.setProperty(prop, vars[prop]);
    });
    var metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', bg);
    try {
      localStorage.setItem('peachy-theme-cache', JSON.stringify(vars));
    } catch {
      // Bỏ qua nếu localStorage bị chặn
    }
  }

  function applySettings(settings) {
    if (!settings || typeof settings !== 'object') return;
    applyTheme(settings);
    document.dispatchEvent(
      new CustomEvent('shop:settings', { detail: settings }),
    );
    if (settings.shopName) {
      document
        .querySelectorAll('[data-setting-shop-name]')
        .forEach(function (node) {
          node.textContent = settings.shopName;
        });
    }
    if (settings.heroTitle) {
      var heroTitle = document.querySelector('[data-setting-hero-title]');
      if (heroTitle) heroTitle.textContent = settings.heroTitle;
    }
    if (settings.heroSubtitle) {
      var heroSub = document.querySelector('[data-setting-hero-subtitle]');
      if (heroSub) heroSub.textContent = settings.heroSubtitle;
    }
    if (settings.aboutTitle) {
      var aboutTitle = document.querySelector('[data-setting-about-title]');
      if (aboutTitle) aboutTitle.textContent = settings.aboutTitle;
    }
    if (settings.aboutBody) {
      var aboutBody = document.querySelector('[data-setting-about-body]');
      if (aboutBody) aboutBody.textContent = settings.aboutBody;
    }
    if (settings.aboutImageUrl) {
      applyAboutImage(
        settings.aboutImageUrl,
        settings.aboutTitle || settings.shopName || 'Tiệm Cá Heo',
      );
    }
    if (Array.isArray(settings.faq) && settings.faq.length) {
      applyFaq(settings.faq);
    }
    if (settings.contactFacebookName !== undefined) {
      var fbUrl = safeHttpsUrl(settings.contactFacebookUrl);
      var fbName = String(settings.contactFacebookName || '').trim();
      updateContactSlot('[data-contact-fb]', fbName, fbUrl, true);
      updateFabChannel(
        '[data-fab-fb]',
        '[data-fab-fb-label]',
        fbName,
        fbUrl ||
          (fbName
            ? 'https://www.facebook.com/search/top?q=' +
              encodeURIComponent(fbName)
            : ''),
        true,
      );
    }
    if (settings.contactInstagramName !== undefined) {
      var igUrl = safeHttpsUrl(settings.contactInstagramUrl);
      var igName = String(settings.contactInstagramName || '').trim();
      updateContactSlot('[data-contact-ig]', igName, igUrl, true);
      updateFabChannel(
        '[data-fab-ig]',
        '[data-fab-ig-label]',
        igName,
        igUrl ||
          (igName
            ? 'https://www.instagram.com/' +
              encodeURIComponent(igName.replace(/^@/, '')) +
              '/'
            : ''),
        true,
      );
    }
    if (settings.contactPhone !== undefined) {
      var digits = String(settings.contactPhone || '').replace(/[^\d+]/g, '');
      var phoneHref = digits ? 'tel:' + digits : '';
      updateContactSlot(
        '[data-contact-phone]',
        settings.contactPhone,
        phoneHref,
        false,
      );
      updateFabChannel(
        '[data-fab-phone]',
        '[data-fab-phone-label]',
        settings.contactPhone,
        phoneHref,
        false,
      );
    }
  }

  function applyHeroBanners(banners) {
    if (!Array.isArray(banners)) return;
    banners.forEach(function (banner) {
      var slot = document.querySelector(
        '[data-hero-slot="' + banner.slot + '"]',
      );
      var img = slot && slot.querySelector('img');
      if (!img) return;
      if (
        typeof banner.imageUrl === 'string' &&
        validHeroUrl.test(banner.imageUrl)
      ) {
        img.src = banner.imageUrl;
      }
      if (typeof banner.alt === 'string' && banner.alt) img.alt = banner.alt;
    });
  }

  // ----------------------------------------------------------
  //  6. Nav đánh dấu mục đang xem & Sheet menu điện thoại
  // ----------------------------------------------------------
  function initCurrent() {
    if (!window.IntersectionObserver) return;

    var links = Array.prototype.slice.call(
      document.querySelectorAll('.nav__links a[href^="#"]'),
    );
    if (!links.length) return;

    var byId = {};
    links.forEach(function (link) {
      var id = link.getAttribute('href').slice(1);
      var section = document.getElementById(id);
      if (section) byId[id] = link;
    });

    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          var link = byId[entry.target.id];
          if (!link) return;
          if (entry.isIntersecting) {
            links.forEach(function (other) {
              other.removeAttribute('aria-current');
            });
            link.setAttribute('aria-current', 'page');
          }
        });
      },
      { rootMargin: '-40% 0px -55% 0px' },
    );

    Object.keys(byId).forEach(function (id) {
      observer.observe(document.getElementById(id));
    });
  }

  function initNav() {
    var toggle = document.querySelector('.nav__toggle');
    var sheet = document.getElementById('nav-sheet');
    if (!toggle || !sheet) return;

    function setOpen(open) {
      toggle.setAttribute('aria-expanded', String(open));
      sheet.hidden = !open;
      document.body.style.overflow = open ? 'hidden' : '';
    }

    toggle.addEventListener('click', function () {
      setOpen(toggle.getAttribute('aria-expanded') !== 'true');
    });

    sheet.addEventListener('click', function (event) {
      if (event.target.closest('a, button')) setOpen(false);
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') setOpen(false);
    });
  }

  // ----------------------------------------------------------
  //  7. Hiệu ứng cuộn trang hiện đại (Scroll Animations)
  // ----------------------------------------------------------
  var revealObserver = null;
  function revealVisibleNow() {
    var viewportBottom = window.innerHeight * 0.98;
    document
      .querySelectorAll('.reveal-item:not(.is-inview)')
      .forEach(function (node) {
        if (node.getBoundingClientRect().top <= viewportBottom) {
          node.classList.add('is-inview');
          if (revealObserver) revealObserver.unobserve(node);
        }
      });
  }
  function observeReveals() {
    var reduced =
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var tier = window.PeachyCap ? window.PeachyCap.state.tier : 'low';
    var targets = document.querySelectorAll(
      '.shop-categories button, .card, .faq li, .about',
    );
    if (!targets.length) return;
    if (reduced || tier === 'min' || !window.IntersectionObserver) {
      targets.forEach(function (node) {
        node.classList.add('is-inview');
      });
      return;
    }
    if (!revealObserver) {
      revealObserver = new IntersectionObserver(
        function (entries) {
          entries.forEach(function (entry) {
            if (
              !entry.isIntersecting &&
              entry.boundingClientRect.top > window.innerHeight
            )
              return;
            entry.target.classList.add('is-inview');
            revealObserver.unobserve(entry.target);
          });
        },
        { rootMargin: '0px 0px -4% 0px', threshold: 0.05 },
      );
    }
    var viewportBottom = window.innerHeight * 0.98;
    targets.forEach(function (node, idx) {
      if (node.classList.contains('is-inview')) return;
      node.classList.add('reveal-item');
      node.style.setProperty('--stagger', (idx % 6) * 60 + 'ms');
      if (node.getBoundingClientRect().top <= viewportBottom) {
        node.classList.add('is-inview');
      } else {
        revealObserver.observe(node);
      }
    });
  }

  function initScrollFx() {
    var header = document.getElementById('site-header');
    var progress = document.getElementById('scroll-progress');
    var backToTop = document.getElementById('back-to-top');
    var heroStage = document.querySelector('.hero__stage');
    var reduced =
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var ticking = false;

    function update() {
      ticking = false;
      var y = window.scrollY || window.pageYOffset || 0;
      if (header) header.classList.toggle('is-scrolled', y > 24);
      if (progress) {
        var max =
          document.documentElement.scrollHeight - window.innerHeight || 1;
        var ratio = Math.min(1, Math.max(0, y / max));
        progress.style.transform = 'scaleX(' + ratio + ')';
      }
      if (backToTop) backToTop.hidden = y < 400;
      if (heroStage && !reduced) {
        var offset = Math.min(14, y * 0.035);
        heroStage.style.setProperty(
          '--hero-parallax',
          offset.toFixed(1) + 'px',
        );
      }
      revealVisibleNow();
    }

    function onScroll() {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(update);
    }

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    update();

    if (backToTop) {
      backToTop.addEventListener('click', function () {
        window.scrollTo({
          top: 0,
          behavior: reduced ? 'auto' : 'smooth',
        });
      });
    }

    document.addEventListener('shop:rendered', observeReveals);
    observeReveals();
  }

  function initContactFab() {
    var toggles = Array.prototype.slice.call(
      document.querySelectorAll('[data-contact-toggle]'),
    );
    var menu = document.getElementById('contact-fab-menu');
    if (!toggles.length || !menu) return;

    function setOpen(open) {
      menu.hidden = !open;
      toggles.forEach(function (btn) {
        btn.setAttribute('aria-expanded', String(open));
        btn.classList.toggle('is-open', open);
        if (btn.classList.contains('fab-contact')) {
          btn.setAttribute(
            'aria-label',
            open ? 'Đóng kênh liên hệ nhanh' : 'Mở kênh liên hệ nhanh',
          );
          var chatIcon = btn.querySelector('.fab-contact__icon-chat');
          var closeIcon = btn.querySelector('.fab-contact__icon-close');
          if (chatIcon) chatIcon.toggleAttribute('hidden', open);
          if (closeIcon) closeIcon.toggleAttribute('hidden', !open);
        }
      });
    }

    toggles.forEach(function (btn) {
      btn.addEventListener('click', function () {
        setOpen(menu.hidden);
      });
    });
    document.addEventListener('click', function (event) {
      if (menu.hidden) return;
      var clickedToggle = toggles.some(function (btn) {
        return btn.contains(event.target);
      });
      if (!menu.contains(event.target) && !clickedToggle) {
        setOpen(false);
      }
    });
    document.addEventListener('keydown', function (event) {
      if (!menu.hidden && event.key === 'Escape') {
        setOpen(false);
        var visibleToggle = toggles.find(function (btn) {
          return btn.offsetParent !== null;
        });
        if (visibleToggle) visibleToggle.focus();
      }
    });
  }

  function initMobileTabbar() {
    var homeTab = document.querySelector('[data-mobile-tab="home"]');
    var productsTab = document.querySelector('[data-mobile-tab="products"]');
    var catalogSection = document.getElementById('san-pham');
    if (!homeTab || !productsTab || !catalogSection) return;

    function updateTab() {
      var top = catalogSection.getBoundingClientRect().top;
      var inCatalog = top <= 140;
      homeTab.classList.toggle('is-active', !inCatalog);
      productsTab.classList.toggle('is-active', inCatalog);
    }

    window.addEventListener('scroll', updateTab, { passive: true });
    updateTab();
  }

  function spawnCartParticles(anchor) {
    if (!isMotionAllowed() || !anchor || !anchor.getBoundingClientRect) return;
    var rect = anchor.getBoundingClientRect();
    if (!rect.width && !rect.height) return;
    var cx = rect.left + rect.width / 2;
    var cy = rect.top + rect.height / 2;
    var specs = [
      { glyph: '♡', color: '#D92D4C', dx: -28, dy: -46, rot: -16 },
      { glyph: '✦', color: '#FFE9A8', dx: 24, dy: -52, rot: 18 },
      { glyph: '♡', color: '#FF85A1', dx: -10, dy: -64, rot: 12 },
      { glyph: '✦', color: '#FFD9E4', dx: 34, dy: -36, rot: -20 },
    ];
    specs.forEach(function (spec, index) {
      var particle = el('span', 'cart-particle', spec.glyph);
      particle.setAttribute('aria-hidden', 'true');
      particle.style.left = cx + 'px';
      particle.style.top = cy + 'px';
      particle.style.color = spec.color;
      particle.style.setProperty('--dx', spec.dx + 'px');
      particle.style.setProperty('--dy', spec.dy + 'px');
      particle.style.setProperty('--rot', spec.rot + 'deg');
      particle.style.animationDelay = index * 35 + 'ms';
      document.body.appendChild(particle);
      var cleanup = function () {
        if (particle.parentNode) particle.remove();
      };
      particle.addEventListener('animationend', cleanup, { once: true });
      setTimeout(cleanup, 850);
    });
  }

  function showCartToast(product) {
    var root = document.getElementById('toast-root');
    if (!root || !product) return;
    while (root.children.length >= 2) {
      root.firstElementChild.remove();
    }
    var toast = el('div', 'mini-toast');
    var msg = el(
      'span',
      'mini-toast__text',
      'Đã thêm ' + product.nameVi + ' vào giỏ ♡',
    );
    var viewBtn = el('button', 'mini-toast__btn', 'Xem giỏ');
    viewBtn.type = 'button';
    viewBtn.addEventListener('click', function () {
      closeModal();
      toast.remove();
      document.dispatchEvent(new CustomEvent('shop:open-cart'));
    });
    var closeBtn = el('button', 'mini-toast__close', '✕');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Đóng thông báo');
    closeBtn.addEventListener('click', function () {
      toast.remove();
    });
    toast.append(msg, viewBtn, closeBtn);
    root.appendChild(toast);
    setTimeout(function () {
      if (toast.parentNode) toast.remove();
    }, 3800);
  }

  function initCartFeedback() {
    document.addEventListener('shop:added', function (event) {
      spawnCartParticles(lastBuyButton);
      showCartToast(event.detail);
    });
  }

  function initWashiTilt() {
    if (
      !isMotionAllowed() ||
      !window.matchMedia ||
      !window.matchMedia('(hover: hover) and (pointer: fine)').matches
    ) {
      return;
    }
    document
      .querySelectorAll('.hero__shot, .about .frame')
      .forEach(function (frame) {
        frame.addEventListener('mousemove', function (event) {
          var rect = frame.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          var x = (event.clientX - rect.left) / rect.width;
          var y = (event.clientY - rect.top) / rect.height;
          var rx = ((0.5 - y) * 5).toFixed(2) + 'deg';
          var ry = ((x - 0.5) * 5).toFixed(2) + 'deg';
          frame.classList.add('is-tilting');
          frame.style.setProperty('--tilt-x', rx);
          frame.style.setProperty('--tilt-y', ry);
        });
        frame.addEventListener('mouseleave', function () {
          frame.classList.remove('is-tilting');
          frame.style.setProperty('--tilt-x', '0deg');
          frame.style.setProperty('--tilt-y', '0deg');
        });
      });
  }

  // ----------------------------------------------------------
  //  8. Bộ tải
  // ----------------------------------------------------------
  function initLoader() {
    var loader = document.getElementById('loader');
    if (!loader) return;

    var tier = window.PeachyCap ? window.PeachyCap.state.tier : 'low';

    if (tier === 'min') {
      loader.remove();
      return;
    }

    var mark = loader.querySelector('[data-loader-mark]');
    if (mark && typeof MARK_SVG === 'string') mark.innerHTML = MARK_SVG;

    var done = function () {
      loader.classList.add('is-done');
      setTimeout(function () {
        if (loader.parentNode) loader.remove();
      }, 700);
    };

    if (document.readyState === 'complete') {
      requestAnimationFrame(done);
    } else {
      window.addEventListener(
        'load',
        function () {
          setTimeout(done, 260);
        },
        { once: true },
      );
      setTimeout(done, 2600);
    }
  }

  // ----------------------------------------------------------
  //  Chạy
  // ----------------------------------------------------------
  function init() {
    document.querySelectorAll('[data-mark]').forEach(function (node) {
      node.innerHTML = typeof MARK_SVG === 'string' ? MARK_SVG : '';
    });

    initCurrent();
    initNav();
    initLiveSearch();
    initScrollFx();
    initContactFab();
    initMobileTabbar();
    initCartFeedback();
    initWashiTilt();
    initLoader();

    if (window.location.hostname.endsWith('.github.io')) {
      var previewGrid = document.querySelector('[data-grid]');
      if (previewGrid)
        previewGrid.textContent =
          'Danh mục trực tuyến không có trong bản xem trước.';
      return;
    }

    // Tải danh mục động và 3 ảnh Hero song song (không chặn hiển thị)
    fetch('/api/categories')
      .then(function (response) {
        return response.ok ? response.json() : null;
      })
      .then(function (data) {
        if (Array.isArray(data) && data.length) {
          categories = data;
          document.dispatchEvent(
            new CustomEvent('shop:categories', { detail: data }),
          );
          observeReveals();
        }
      })
      .catch(function () {});

    fetch('/api/hero-banners')
      .then(function (response) {
        return response.ok ? response.json() : null;
      })
      .then(function (data) {
        if (Array.isArray(data)) applyHeroBanners(data);
      })
      .catch(function () {});

    fetch('/api/settings')
      .then(function (response) {
        return response.ok ? response.json() : null;
      })
      .then(function (data) {
        if (data) applySettings(data);
      })
      .catch(function () {});

    var grid = document.querySelector('[data-grid]');
    if (grid) grid.textContent = 'Đang tải sản phẩm…';
    fetch('/api/products')
      .then(function (response) {
        if (!response.ok)
          throw new Error('Không tải được sản phẩm. Vui lòng thử lại sau.');
        return response.json();
      })
      .then(function (products) {
        if (!Array.isArray(products)) throw new Error('Danh mục không hợp lệ.');
        catalog = products;
        if (grid) grid.replaceChildren();
        if (!catalog.length) {
          if (grid) grid.textContent = 'Hiện chưa có sản phẩm được xuất bản.';
          return;
        }
        renderGrid();
        observeReveals();
      })
      .catch(function () {
        catalog = [];
        if (grid)
          grid.textContent = 'Không tải được sản phẩm. Vui lòng thử lại sau.';
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
