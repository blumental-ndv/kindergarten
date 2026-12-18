import { childLabel, detectNameGender, inflectName, resolveSavedNameCase } from './names.mjs';

export const storageKey = 'kindergarten:v1';
export const defaultReason = 'по семейным обстоятельствам';
export const emptyState = () => ({ school: {}, children: [], parents: [], childId: '', parentId: '' });

export function readState(storage) {
  try {
    const saved = JSON.parse(storage.getItem(storageKey));
    if (saved && typeof saved.school === 'object' && saved.school &&
        Array.isArray(saved.children) && Array.isArray(saved.parents)) return saved;
  } catch {
    // Invalid records and unavailable storage both allow a fresh session.
  }
  return emptyState();
}

export function localDate(now = new Date(), offset = 0) {
  const date = new Date(now);
  date.setDate(date.getDate() + offset);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map(part => String(part).padStart(2, '0')).join('-');
}

export function isNewYearSeason(now = new Date()) {
  return now.getMonth() === 11 || (now.getMonth() === 0 && now.getDate() <= 14);
}

export function datesFor(mode, start, end, now = new Date()) {
  if (mode === 'today' || mode === 'tomorrow') return [localDate(now, Number(mode === 'tomorrow'))];
  if (!start || (mode === 'period' && (!end || end < start))) throw new Error('Проверьте даты отсутствия.');
  return mode === 'period' && start !== end ? [start, end] : [start];
}

const format = date => date.split('-').reverse().join('.');

function absencePeriod([start, end]) {
  return end ? `с ${format(start)} по ${format(end)} включительно` : format(start);
}

export function teacherMessage(name, dates, editedDraft = '') {
  const child = childLabel(name) || 'Ребёнок';
  const editedPeriod = editedDraft.match(/отсутствовать в детском саду\s+(?:\*\*)?((?:с )?\d{2}\.\d{2}\.\d{4}(?: по \d{2}\.\d{2}\.\d{4}(?: включительно)?)?)/iu)?.[1];
  const period = editedPeriod || (dates.length && absencePeriod(dates));
  return period ? `Здравствуйте! ${child} будет отсутствовать ${period}. Заявление прикрепляю.` : '';
}

function schoolAddress(name) {
  if (/^в\s/iu.test(name)) return name;
  return 'В ' + name.replace(/^детский сад(?=\s|$)/iu, 'детский сад');
}

export function statement({ school, child, parent, dates, reason = defaultReason, now = new Date() }) {
  const absence = absencePeriod(dates);
  const gender = school.directorGender || detectNameGender(school.director);
  const salutation = gender === 'female' ? 'Заведующей' : 'Заведующему';
  const directorName = resolveSavedNameCase(school.director, school.directorCase, 'dative', school.directorCaseManual) ?? school.director;
  const parentName = resolveSavedNameCase(parent.name, parent.nameCase, 'genitive', parent.nameCaseManual) ?? parent.name;
  const childName = resolveSavedNameCase(child.name, child.nameDative, 'dative', child.nameDativeManual)
    ?? inflectName(child.name, 'dative');
  const ward = detectNameGender(child.name) === 'female' ? 'воспитаннице' : 'воспитаннику';
  return [
    `${schoolAddress(school.name)}\n${salutation}\n${directorName}\nот ${parentName}`,
    'Заявление',
    `Прошу разрешить моему ребёнку: **${childName}** ${ward} группы: **«${child.group}»** отсутствовать в детском саду **${absence}** ${reason}.`,
    'С момента получения настоящего заявления детским садом принимаю полную ответственность за обеспечение охраны жизни и здоровья моего ребёнка.',
    `Дата составления: ${format(localDate(now))}`,
  ].join('\n\n');
}
