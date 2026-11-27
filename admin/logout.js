document.querySelector('#logout')?.addEventListener('click', async (event) => {
  if (window.location.hostname.endsWith('.github.io')) return;
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const response = await fetch('/api/auth/logout', { method: 'POST' });
    if (!response.ok) throw new Error('Không thể đăng xuất.');
    window.location.assign('/admin/login');
  } catch {
    document.querySelector('#message').textContent =
      'Không thể đăng xuất. Thử lại sau.';
    button.disabled = false;
  }
});
