// Independent of Firebase/module loading: a failed animation must leave the site usable.
(function () {
  const root = document.documentElement;
  const boot = window.hmBrandIntroBoot = { show: false, expired: false, timer: null, abort: null };
  try {
    if (new URL(window.location.href).searchParams.has('snake')) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    try {
      if (window.sessionStorage.getItem('hm-brand-intro-v1')) return;
      window.sessionStorage.setItem('hm-brand-intro-v1', 'seen');
    } catch (_) { /* Storage can be blocked in a private browser. */ }
    boot.show = true;
    root.classList.add('hm-intro-pending');
    boot.timer = window.setTimeout(function () {
      boot.expired = true;
      try { boot.abort?.(); } catch (_) {}
      root.classList.remove('hm-intro-pending', 'hm-intro-active', 'hm-intro-lock');
      const overlay = document.getElementById('hm-brand-intro');
      try { if (overlay?.open) overlay.close(); } catch (_) {}
      overlay?.remove();
    }, 9000);
  } catch (_) {
    root.classList.remove('hm-intro-pending', 'hm-intro-active', 'hm-intro-lock');
  }
})();
