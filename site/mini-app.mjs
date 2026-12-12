const telegramScript = 'https://telegram.org/js/telegram-web-app.js';
const maxScript = 'https://st.max.ru/js/max-web-app.js';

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

function maxBridge() {
  const api = window.WebApp;
  if (!api?.platform || api.platform === 'unknown') return;
  const dark = window.matchMedia('(prefers-color-scheme: dark)');
  return {
    api,
    name: 'max',
    theme: () => dark.matches ? 'dark' : 'light',
    async height() {
      const viewport = await api.getViewportSize?.();
      return viewport?.height;
    },
    watch(refresh) {
      dark.addEventListener('change', refresh);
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

export function miniAppPlatform(hash) {
  const launch = new URLSearchParams(hash.slice(1));
  if (launch.has('tgWebAppVersion') || launch.has('tgWebAppData')) return 'telegram';
  if (launch.has('WebAppVersion') || launch.has('WebAppData')) return 'max';
  return 'web';
}

export async function connectMiniApp(browserLink, creditLink) {
  const platform = miniAppPlatform(location.hash);
  if (platform === 'web') return;
  const telegram = platform === 'telegram';
  const getBridge = telegram ? telegramBridge : maxBridge;

  // Send only the canonical web app path to the host's external browser.
  browserLink.href = new URL('./', location.href);
  browserLink.hidden = false;
  try {
    if (!getBridge()) await loadBridge(telegram ? telegramScript : maxScript);
    const bridge = getBridge();
    if (!bridge) return;
    const root = document.documentElement;
    root.dataset.miniApp = bridge.name;
    let layoutVersion = 0;
    const refresh = async () => {
      const version = ++layoutVersion;
      root.dataset.miniAppTheme = bridge.theme() === 'dark' ? 'dark' : 'light';
      try {
        const height = await bridge.height();
        if (version !== layoutVersion) return;
        if (Number.isFinite(height) && height > 0) {
          root.style.setProperty('--mini-app-height', `${height}px`);
        } else {
          root.style.removeProperty('--mini-app-height');
        }
      } catch {
        if (version === layoutVersion) root.style.removeProperty('--mini-app-height');
      }
    };
    refresh();
    bridge.watch(refresh);
    window.addEventListener('resize', refresh);
    connectBackButton(bridge.api.BackButton);
    if (typeof bridge.api.openLink === 'function') {
      for (const link of [browserLink, creditLink]) {
        link.addEventListener('click', event => {
          try {
            bridge.api.openLink(link.href);
            event.preventDefault();
          } catch { /* The regular link is still available. */ }
        });
      }
    }
    bridge.ready?.();
  } catch {
    // The form, standard PDF actions and browser link work without the SDK.
  }
}
