// Настройки меняются только после закрытия обеих задач владельцем репозитория.
export const support = Object.freeze({ enabled: false, issue1Closed: false, issue2Closed: false, url: '' });

export function supportLink(config = support) {
  if (!config.enabled || !config.issue1Closed || !config.issue2Closed) return '';
  try {
    const url = new URL(config.url);
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}
