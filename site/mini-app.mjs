const telegramScript = 'https://telegram.org/js/telegram-web-app.js';

function loadBridge(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.referrerPolicy = 'no-referrer';
    script.onload = resolve;
    script.onerror = reject;
    document.head.append(script);
  });
}

function telegramBridge() {
  const api = window.Telegram?.WebApp;
  if (!api?.platform || api.platform === 'unknown') return;
  return {
    api,
    name: 'telegram',
    theme: () => api.colorScheme,
    height: () => api.viewportStableHeight,
    watch(refresh) {
      api.onEvent?.('themeChanged', refresh);
      api.onEvent?.('viewportChanged', refresh);
    },
    ready() {
      api.ready?.();
      api.expand?.();
    },
  };
}

function connectBackButton(button) {
  if (!button?.onClick) return;
  const openPanels = () => [...document.querySelectorAll('details[open]')]
    .filter(panel => panel.checkVisibility?.() ?? panel.getClientRects().length > 0);
  const refresh = () => {
    if (openPanels().length) button.show?.();
    else button.hide?.();
  };
  button.onClick(() => {
    const panel = openPanels().at(-1);
    if (!panel) return;
    panel.open = false;
    panel.querySelector('summary')?.focus();
    refresh();
  });
  document.addEventListener('toggle', refresh, true);
  new MutationObserver(refresh).observe(document.body, {
    attributes: true, attributeFilter: ['hidden'], subtree: true,
  });
  refresh();
}

export async function connectMiniApp(browserLink) {
  const launch = new URLSearchParams(location.hash.slice(1));
  if (!launch.has('tgWebAppVersion') && !launch.has('tgWebAppData')) return;

  // Send only the canonical web app path to the host's external browser.
  browserLink.href = new URL('./', location.href);
  browserLink.hidden = false;
  try {
    if (!telegramBridge()) await loadBridge(telegramScript);
    const bridge = telegramBridge();
    if (!bridge) return;
    const root = document.documentElement;
    root.dataset.miniApp = bridge.name;
    const refresh = () => {
      root.dataset.miniAppTheme = bridge.theme() === 'dark' ? 'dark' : 'light';
      const height = bridge.height();
      if (Number.isFinite(height) && height > 0) root.style.setProperty('--mini-app-height', `${height}px`);
    };
    refresh();
    bridge.watch(refresh);
    window.addEventListener('resize', refresh);
    connectBackButton(bridge.api.BackButton);
    if (typeof bridge.api.openLink === 'function') {
      browserLink.addEventListener('click', event => {
        try {
          bridge.api.openLink(browserLink.href);
          event.preventDefault();
        } catch { /* The regular link is still available. */ }
      });
    }
    bridge.ready();
  } catch {
    // The form, standard PDF actions and browser link work without the SDK.
  }
}
