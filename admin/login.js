(() => {
  'use strict';
  const form = document.querySelector('#login-form');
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
})();
