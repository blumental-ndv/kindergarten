import petrovich from './vendor/petrovich.mjs';

function inflectInitials(name, grammaticalCase) {
  const match = name.match(/^(\p{Script=Cyrillic}+(?:-\p{Script=Cyrillic}+)*)\s+((?:\p{Script=Cyrillic}\.\s*){1,2})$/u);
  if (!match) return undefined;
  const [, last, initials] = match;
  const male = petrovich.male.last[grammaticalCase](last);
  const female = petrovich.female.last[grammaticalCase](last);
  if (male === female) return `${male} ${initials}`;
  if (/(?:ова|ева|ёва|ина|ына|ская|цкая)$/iu.test(last)) return `${female} ${initials}`;
  if (/(?:ов|ев|ёв|ин|ын|ский|цкий)$/iu.test(last)) return `${male} ${initials}`;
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
