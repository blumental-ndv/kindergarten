// The sandboxed frame sees only the platform and has no access to the form or its storage.
if (window.parent !== window) {
  const platform = new URLSearchParams(location.search).get('platform');
  if (['web', 'telegram', 'max'].includes(platform)) {
    const counterId = 115035864;
    const url = new URL('./', location.href);
    url.searchParams.set('platform', platform);

    const queue = [];
    window.ym = (...args) => queue.push(args);
    window.ym.a = queue;
    window.ym.l = Date.now();
    window.ym(counterId, 'init', {
      defer: true,
      webvisor: false,
      clickmap: false,
      trackLinks: false,
      trackHash: false,
    });
    window.ym(counterId, 'hit', url.href, { params: { platform } });

    const tag = document.createElement('script');
    tag.async = true;
    tag.src = `https://mc.yandex.ru/metrika/tag.js?id=${counterId}`;
    document.head.append(tag);
  }
}
