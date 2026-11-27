(() => {
  'use strict';
  const form = document.querySelector('#login-form');
  if (window.location.hostname.endsWith('.github.io')) {
    const categories = document.querySelector('#categories-section');
    if (!form && categories) {
      const main = document.querySelector('.admin-panel');
      main
        .querySelectorAll('input,select,textarea,button')
        .forEach((control) => {
          if (!categories.contains(control) && control.id !== 'logout')
            control.disabled = true;
        });
      main
        .querySelectorAll('form')
        .forEach((f) =>
          f.addEventListener('submit', (e) => e.preventDefault()),
        );
      main.removeAttribute('inert');
      document.querySelector('.admin-sidebar').removeAttribute('inert');
      document.querySelector('#logout').onclick = () =>
        window.location.assign('./login.html');
      const note = document.createElement('p');
      note.className = 'admin-hint';
      note.textContent =
        'Danh mục mẫu · Thay đổi chỉ hiển thị đến khi tải lại trang.';
      main.querySelector('.admin-workspace').prepend(note);
      document.querySelector('#product-list').textContent =
        'Chưa có sản phẩm trong bản mẫu.';
      document.querySelector('#order-list').textContent =
        'Chưa có đơn hàng trong bản mẫu.';
      return;
    }
    form
      .querySelectorAll('input,button')
      .forEach((control) => (control.disabled = true));
    const enter = document.createElement('a');
    enter.className = 'btn btn--primary admin-login-submit';
    enter.href = './';
    enter.textContent = 'Vào xem quản trị mẫu';
    form.querySelector('[type="submit"]').replaceWith(enter);
    form.querySelector('#message').textContent =
      'Bản xem trước · Không cần nhập mật khẩu.';
    form.addEventListener('submit', (e) => e.preventDefault());
    form.removeAttribute('inert');
    return;
  }
  if (!form) {
    document.querySelector('.admin-sidebar')?.removeAttribute('inert');
    document.querySelector('.admin-panel')?.removeAttribute('inert');
    return;
  }
  const passwordInput = document.querySelector('#password');
  const toggleBtn = document.querySelector('#toggle-password');
  const message = document.querySelector('#message');

  if (toggleBtn && passwordInput) {
    const eyeIcon = toggleBtn.querySelector('.icon-eye');
    const eyeOffIcon = toggleBtn.querySelector('.icon-eye-off');
    toggleBtn.addEventListener('click', () => {
      const showing = passwordInput.type === 'text';
      const nextShow = !showing;
      passwordInput.type = nextShow ? 'text' : 'password';
      toggleBtn.setAttribute('aria-pressed', String(nextShow));
      toggleBtn.setAttribute(
        'aria-label',
        nextShow ? 'Ẩn mật khẩu' : 'Hiện mật khẩu',
      );
      if (eyeIcon) eyeIcon.hidden = nextShow;
      if (eyeOffIcon) eyeOffIcon.hidden = !nextShow;
    });
  }

  form?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    message.textContent = '';
    if (button) button.disabled = true;
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: form.elements.email.value,
          password: form.elements.password.value,
        }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        message.textContent = result.error || 'Không thể đăng nhập.';
        return;
      }
      const user = await response.json();
      if (user.role !== 'admin') {
        message.textContent = 'Tài khoản không có quyền quản trị.';
        return;
      }
      window.location.assign('/admin/');
    } catch {
      message.textContent = 'Không kết nối được máy chủ.';
    } finally {
      if (button) button.disabled = false;
    }
  });
  form.removeAttribute('inert');
})();
