import petrovich from './vendor/petrovich.mjs';

function surnameGender(last) {
  if (/(?:ова|ева|ёва|ина|ына|ская|цкая)$/iu.test(last)) return 'female';
  if (/(?:ов|ев|ёв|ин|ын|ский|цкий)$/iu.test(last)) return 'male';
  return 'androgynous';
}

export function detectNameGender(name) {
  const [last, , middle] = name.trim().split(/\s+/);
  const detected = middle ? petrovich.detect_gender(middle) : 'androgynous';
  if (detected !== 'androgynous') return detected;
  // Older cards can contain the dative form in the name field.
  if (/(?:ов|ев|ёв|ин|ын|ск|цк)ой$/iu.test(last)) return 'female';
  if (/(?:ов|ев|ёв|ин|ын)у$/iu.test(last) || /(?:ск|цк)ому$/iu.test(last)) return 'male';
  return surnameGender(last);
}

function inflectInitials(name, grammaticalCase) {
  const match = name.match(/^(\p{Script=Cyrillic}+(?:-\p{Script=Cyrillic}+)*)\s+((?:\p{Script=Cyrillic}\.\s*){1,2})$/u);
  if (!match) return undefined;
  const [, last, initials] = match;
  const male = petrovich.male.last[grammaticalCase](last);
  const declineFemale = petrovich.female.last[grammaticalCase];
  // Petrovich recognizes -ева. Use that rule for -ёва while retaining the spelling.
  const female = last.split('-').map(part => {
    if (!/ёва$/iu.test(part)) return declineFemale(part);
    const offset = part.length - 3;
    const declined = declineFemale(part.slice(0, offset) + 'ева');
    return declined.slice(0, offset) + part[offset] + declined.slice(offset + 1);
  }).join('-');
  if (male === female) return `${male} ${initials}`;
  const gender = surnameGender(last);
  if (gender === 'female') return `${female} ${initials}`;
  if (gender === 'male') return `${male} ${initials}`;
  return name;
}

// Before initials were supported, automatic forms were saved as the input itself.
export function resolveSavedNameCase(name, savedCase, grammaticalCase, manual) {
  if (!manual && typeof savedCase === 'string' && savedCase === name) {
    return inflectInitials(name, grammaticalCase) ?? savedCase;
  }
  return savedCase;
}

export function inflectName(name, grammaticalCase) {
  name = name.trim();
  const withInitials = inflectInitials(name, grammaticalCase);
  if (withInitials !== undefined) return withInitials;
  const parts = name.split(/\s+/);
  const [last, first, middle] = parts;
  // Names whose parts cannot be identified can be set manually.
  if (parts.length < 2 || parts.length > 3 ||
      parts.some(part => !/^\p{Script=Cyrillic}+(?:-\p{Script=Cyrillic}+)*$/u.test(part))) return name;

  const gender = middle ? petrovich.detect_gender(middle) : 'androgynous';
  const inflected = petrovich({ last, first, middle, gender }, grammaticalCase);
  return [inflected.last, inflected.first, inflected.middle].filter(Boolean).join(' ');
}

export function signatureName(name) {
  const [last, ...parts] = name.trim().split(/\s+/);
  const given = parts.join(' ');
  const initials = /^(?:\p{L}\.\s*){1,2}$/u.test(given)
    ? given.match(/\p{L}/gu)
    : parts.slice(0, 2).map(part => part.match(/\p{L}/u)?.[0]).filter(Boolean);
  return [last, ...initials.map(letter => `${letter.toLocaleUpperCase('ru')}.`)].join(' ');
}

export function childLabel(name) {
  const [last, first] = name.trim().normalize('NFC').split(/\s+/);
  const givenName = (first ?? last).match(/^\p{L}[\p{L}\p{M}'’-]*/u)?.[0] ?? '';
  const safeName = Array.from(givenName).slice(0, 45).join('');
  const initial = first && last.match(/\p{L}/u)?.[0].toLocaleUpperCase('ru');
  return safeName && [safeName, initial && `${initial}.`].filter(Boolean).join(' ');
}

export function statementFilename(name, date) {
  return [date, childLabel(name), 'Заявление'].filter(Boolean).join(' — ') + '.pdf';
}
