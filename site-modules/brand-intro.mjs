const boot = window.hmBrandIntroBoot;
if (boot?.show && !boot.expired) installIntro();

function installIntro() {
  const root = document.documentElement;
  const target = document.querySelector('.navbar .logo-mark');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let overlay, phase = 'loading', formed = false, ready = window.hmCatalogLoadState === 'ready', flights = [], restoreFocus = false;
  const cleanup = () => {
    if (phase === 'finished') return;
    phase = 'finished';
    window.clearTimeout(boot.timer);
    const hadFocus = overlay?.contains(document.activeElement);
    root.classList.remove('hm-intro-pending', 'hm-intro-active', 'hm-intro-lock');
    for (const flight of flights) flight.cancel();
    flights = [];
    if (overlay?.open) overlay.close();
    overlay?.remove();
    window.removeEventListener('hm:catalog-ready', onCatalog);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('pagehide', cleanup);
    window.removeEventListener('pageshow', onPageShow);
    document.removeEventListener('visibilitychange', syncPause);
    reduced.removeEventListener('change', onReduced);
    if (hadFocus && restoreFocus) document.querySelector('.nav-logo')?.focus({ preventScroll: true });
  };
  boot.abort = cleanup;
  function syncPause() {
    overlay?.classList.toggle('hm-intro-paused', document.hidden);
    for (const flight of flights) document.hidden ? flight.pause() : flight.play();
  }
  function onCatalog(event) {
    if (event.detail?.error) { cleanup(); return; }
    ready = true;
    maybeDock();
  }
  function onResize() { if (phase === 'docking') cleanup(); }
  function onReduced() { if (reduced.matches) cleanup(); }
  function onPageShow(event) { if (event.persisted) cleanup(); }
  async function maybeDock() {
    if (!formed || !ready || phase !== 'loading') return;
    phase = 'docking';
    overlay.dataset.phase = phase;
    const badge = overlay.querySelector('svg');
    const start = badge.getBoundingClientRect();
    // Keep the visible badge fixed while restoring the page's normal scrollbar.
    Object.assign(badge.style, { position: 'fixed', left: `${start.left}px`, top: `${start.top}px`, width: `${start.width}px`, height: `${start.height}px`, maxWidth: 'none', maxHeight: 'none' });
    root.classList.remove('hm-intro-lock');
    const end = target.getBoundingClientRect();
    if (!end.width || !start.width || end.bottom < 0 || end.top > innerHeight || !badge.animate) { cleanup(); return; }
    overlay.querySelector('.hm-intro-text').textContent = '載入完成';
    const options = { duration: 1150, easing: 'cubic-bezier(.4,0,.18,1)', fill: 'forwards' };
    const transform = `translate(${end.left - start.left}px,${end.top - start.top}px) scale(${end.width / start.width})`;
    const flight = badge.animate([{ transform: 'translate(0,0) scale(1)' }, { transform }], options);
    flights = [flight,
      overlay.querySelector('.hm-intro-curtain').animate([{ opacity: 1 }, { opacity: 0 }], { ...options, duration: 1050 }),
      overlay.querySelector('.hm-intro-caption').animate([{ opacity: 1 }, { opacity: 0 }], { ...options, duration: 180 }),
    ];
    syncPause();
    try { await flight.finished; cleanup(); } catch (_) { /* Skip, timeout or resize already cleaned up. */ }
  }
  if (!target || reduced.matches || window.hmCatalogLoadState === 'error') { cleanup(); return; }
  try {
    overlay = document.createElement('dialog');
    if (typeof overlay.showModal !== 'function') { cleanup(); return; }
    overlay.id = 'hm-brand-intro';
    overlay.dataset.phase = 'loading';
    overlay.setAttribute('aria-label', '載入網站');
    const left = 'M313 511 C267 484 214 521 191 580 C163 655 172 762 208 830 C226 864 248 878 266 907 C294 940 330 949 365 967 C399 983 428 993 459 997';
    const right = 'M617 493 C658 491 651 555 697 593 C755 641 835 663 903 665 C958 662 984 632 1033 665 C1114 713 1103 786 1042 815 C989 842 943 840 906 851';
    const lower = 'M894 847 C842 894 767 912 709 874 C651 833 642 787 618 744';
    const monogram = 'M329 357 H468 Q431 370 431 396 V612 H544 V395 Q544 374 505 360 H684 L759 565 L843 359 H1021 Q981 371 981 396 V990 L1029 1007 H857 Q905 992 905 957 V398 L779 795 L611 398 V952 Q612 980 658 1008 H510 Q548 981 548 948 V693 H427 V883 L355 853 V397 Q355 374 329 357 Z';
    overlay.innerHTML = `<div class="hm-intro-curtain"></div><div class="hm-intro-stage"><svg viewBox="0 0 1280 1280" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><defs><clipPath id="hm-intro-disc"><circle cx="646" cy="684" r="536"/></clipPath></defs><g><circle class="hm-intro-ink" cx="646" cy="684" r="524" pathLength="100"/><path class="hm-intro-ink hm-intro-monogram" d="${monogram}" pathLength="100"/>${[left,right,lower].map(d=>`<path class="hm-intro-ink hm-intro-snake-ink" d="${d}" pathLength="100"/>`).join('')}</g><image class="hm-intro-image" width="1280" height="1280" clip-path="url(#hm-intro-disc)"/><g clip-path="url(#hm-intro-disc)">${[right,lower,left].map((d,i)=>`<path class="hm-intro-light${i===1?' hm-intro-light-b':i===2?' hm-intro-light-c':''}" d="${d}" pathLength="100"/>`).join('')}</g><circle class="hm-intro-edge" cx="646" cy="684" r="519" pathLength="100"/></svg><div class="hm-intro-caption" role="status" aria-live="polite"><span class="hm-intro-text">載入中</span><span class="hm-intro-dots" aria-hidden="true"><i></i><i></i><i></i></span></div></div><button type="button" class="hm-intro-skip" autofocus>略過動畫</button>`;
    overlay.querySelector('image').setAttribute('href', target.currentSrc || target.src);
    overlay.querySelector('image').addEventListener('error', cleanup, { once: true });
    overlay.querySelector('.hm-intro-skip').addEventListener('click', () => { restoreFocus = true; cleanup(); });
    overlay.addEventListener('cancel', event => { event.preventDefault(); restoreFocus = true; cleanup(); });
    overlay.addEventListener('animationend', event => {
      if (event.animationName !== 'hm-intro-fill') return;
      formed = true;
      overlay.classList.add('hm-intro-formed');
      maybeDock();
    });
    window.addEventListener('hm:catalog-ready', onCatalog);
    window.addEventListener('resize', onResize);
    window.addEventListener('pagehide', cleanup);
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', syncPause);
    reduced.addEventListener('change', onReduced);
    document.body.append(overlay);
    overlay.showModal();
    root.classList.add('hm-intro-active', 'hm-intro-lock');
    root.classList.remove('hm-intro-pending');
    syncPause();
  } catch (_) { cleanup(); }
}
