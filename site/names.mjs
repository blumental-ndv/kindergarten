import petrovich from './vendor/petrovich.mjs';

export function inflectName(name, grammaticalCase) {
  const parts = name.trim().split(/\s+/);
  const [last, first, middle] = parts;
  // Initials and names whose parts cannot be identified can be set manually.
  if (parts.length < 2 || parts.length > 3 ||
      parts.some(part => !/^\p{Script=Cyrillic}+(?:-\p{Script=Cyrillic}+)*$/u.test(part))) return name.trim();

  const gender = middle ? petrovich.detect_gender(middle) : 'androgynous';
  const inflected = petrovich({ last, first, middle, gender }, grammaticalCase);
  return [inflected.last, inflected.first, inflected.middle].filter(Boolean).join(' ');
}
