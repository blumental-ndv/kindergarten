import { test } from 'node:test';
import assert from 'node:assert/strict';
import { datesFor, isNewYearSeason, localDate, readState, statement, storageKey, teacherMessage } from '../site/model.mjs';
import { inflectName, signatureName, statementFilename } from '../site/names.mjs';
import { encodePdf, wrappedLines } from '../site/pdf.mjs';
import { supportLink } from '../site/support.mjs';

test('quick dates follow the device day and cross year boundaries', () => {
  const now = new Date(2030, 11, 31, 23, 55);
  assert.equal(localDate(now), '2030-12-31');
  assert.deepEqual(datesFor('tomorrow', '', '', now), ['2031-01-01']);
});

test('New Year header appears from December 1 through January 14 in local time', () => {
  assert.equal(isNewYearSeason(new Date(2030, 10, 30, 23, 59)), false);
  assert.equal(isNewYearSeason(new Date(2030, 11, 1)), true);
  assert.equal(isNewYearSeason(new Date(2030, 11, 31)), true);
  assert.equal(isNewYearSeason(new Date(2031, 0, 1)), true);
  assert.equal(isNewYearSeason(new Date(2031, 0, 14, 23, 59)), true);
  assert.equal(isNewYearSeason(new Date(2031, 0, 15)), false);
  assert.equal(isNewYearSeason(new Date(2031, 6, 1)), false);
});

test('date and period validate both ends and collapse a same-day period', () => {
  assert.deepEqual(datesFor('date', '2031-01-02', ''), ['2031-01-02']);
  assert.deepEqual(datesFor('period', '2031-01-02', '2031-01-02'), ['2031-01-02']);
  assert.throws(() => datesFor('period', '2031-01-03', '2031-01-02'));
  assert.throws(() => datesFor('period', '2031-01-03', ''));
});

test('statement includes Cyrillic, inclusive period, default reason and issue date', () => {
  const content = statement({
    school: { name: 'Учебный сад', director: 'Тестовому заведующему' },
    child: { name: 'Учебный ребёнок', group: 'Образец' },
    parent: { name: 'Учебного родителя' },
    dates: ['2031-01-02', '2031-01-03'],
    now: new Date(2030, 11, 31),
  });
  assert.match(content, /^В Учебный сад\nЗаведующему\nТестовому заведующему/);
  assert.match(content, /от Учебного родителя/);
  assert.match(content, /\*\*с 02\.01\.2031 по 03\.01\.2031 включительно\*\* по семейным обстоятельствам/);
  assert.match(content, /С момента получения настоящего заявления детским садом принимаю полную ответственность/);
  assert.match(content, /Дата составления: 31\.12\.2030/);
});

test('local state restores several family members and handles unreadable storage', () => {
  const saved = { school: {}, children: [{ id: 'a' }, { id: 'b' }], parents: [{ id: 'c', signature: 'sample' }, { id: 'd' }] };
  assert.deepEqual(readState({ getItem(key) { assert.equal(key, storageKey); return JSON.stringify(saved); } }), saved);
  assert.deepEqual(readState({ getItem: () => 'broken' }).children, []);
  assert.deepEqual(readState(undefined).parents, []);
});

test('line wrapping preserves paragraphs and breaks oversized words', () => {
  assert.deepEqual(wrappedLines('один два\n\nдлинноеслово', line => line.length <= 6), ['один', 'два', '', 'длинно', 'еслово']);
});

test('PDF cross-references resolve to actual object byte offsets', async () => {
  const image = { width: 1, height: 1, bytes: Uint8Array.of(255, 216, 255, 217) };
  const pdf = encodePdf([image, image]);
  const data = Buffer.from(await pdf.arrayBuffer()).toString('latin1');
  const start = Number(data.match(/startxref\n(\d+)/)[1]);
  const [, table] = data.slice(start).match(/^xref\n0 9\n([\s\S]+?)trailer/);
  const rows = table.trimEnd().split('\n').slice(1);
  assert.equal(rows.length, 8);
  rows.forEach((row, i) => assert.equal(data.slice(Number(row.slice(0, 10)), Number(row.slice(0, 10)) + 7), `${i + 1} 0 obj`));
  assert.equal(pdf.type, 'application/pdf');
});

test('support requires both closed issues, a switch and an HTTPS destination', () => {
  const config = { enabled: true, issue1Closed: true, issue2Closed: true, url: 'https://example.invalid/sbp' };
  assert.equal(supportLink(), '');
  for (const key of ['enabled', 'issue1Closed', 'issue2Closed']) assert.equal(supportLink({ ...config, [key]: false }), '');
  assert.equal(supportLink({ ...config, url: 'javascript:alert(1)' }), '');
  assert.equal(supportLink(config), config.url);
});

test('Petrovich handles full names and recognizes typical surnames with initials', () => {
  assert.equal(inflectName('  Иванова  Анна Сергеевна ', 'dative'), 'Ивановой Анне Сергеевне');
  assert.equal(inflectName('Петров Иван Андреевич', 'genitive'), 'Петрова Ивана Андреевича');
  assert.equal(inflectName('Петрова Мария Ивановна', 'genitive'), 'Петровой Марии Ивановны');
  assert.equal(inflectName('Иванова А. С.', 'dative'), 'Ивановой А. С.');
  assert.equal(inflectName('Петров И. А.', 'dative'), 'Петрову И. А.');
  assert.equal(inflectName('Ковалёва А. С.', 'dative'), 'Ковалёвой А. С.');
  assert.equal(inflectName('Ким А. С.', 'dative'), 'Ким А. С.');
});

test('statement uses saved case forms and preserves records from earlier versions', () => {
  const text = statement({
    school: { name: 'Учебный сад', director: 'Ивановой Анне Сергеевне' },
    child: { name: 'Петрова Мария Ивановна', group: 'Образец', nameCase: 'Петровой Марии Ивановны' },
    parent: { name: 'Петров Иван Андреевич', nameCase: 'Петрова И. А.' },
    dates: ['2031-01-02'],
  });
  assert.match(text, /Ивановой Анне Сергеевне/);
  assert.match(text, /от Петрова И\. А\./);
  assert.match(text, /моему ребёнку: \*\*Петровой Марии Ивановне\*\* воспитаннице группы: \*\*«Образец»\*\*/);
});

test('statement refreshes previously automatic initials but retains explicit and legacy text', () => {
  const input = {
    school: { name: 'Учебный сад', director: 'Иванова А. С.', directorCase: 'Иванова А. С.' },
    child: { name: 'Учебный ребёнок', group: 'Образец' },
    parent: { name: 'Учебного родителя' },
    dates: ['2031-01-02'],
  };
  assert.ok(statement(input).includes('Заведующей\nИвановой А. С.'));
  input.school.directorCaseManual = true;
  assert.ok(statement(input).includes('Заведующей\nИванова А. С.'));
  delete input.school.directorCase;
  assert.ok(statement(input).includes('Заведующей\nИванова А. С.'));
});

test('statement starts with a school address and selects or honors the salutation', () => {
  const request = {
    school: { name: 'Детский сад № 42', director: 'Иванова А. С.', directorCase: 'Ивановой А. С.' },
    child: { name: 'Учебный ребёнок', group: 'Образец' },
    parent: { name: 'Учебного родителя' },
    dates: ['2031-01-02'],
  };
  assert.match(statement(request), /^В детский сад № 42\nЗаведующей\nИвановой А\. С\./);
  request.school.name = 'В детский сад № 42';
  request.school.directorGender = 'male';
  assert.match(statement(request), /^В детский сад № 42\nЗаведующему\n/);
  request.school.directorGender = '';
  request.school.director = 'Петров И. А.';
  assert.match(statement(request), /^В детский сад № 42\nЗаведующему\n/);
});

test('signature name keeps the surname and abbreviates given names', () => {
  assert.equal(signatureName('Орлов Алексей Олегович'), 'Орлов А. О.');
  assert.equal(signatureName('  Орлова А.О.  '), 'Орлова А. О.');
  assert.equal(signatureName('Орлова Анна'), 'Орлова А.');
  assert.equal(signatureName('Орлов'), 'Орлов');
});

test('statement filename keeps the given name and surname initial only', () => {
  const date = '2030-07-14';
  assert.equal(statementFilename('  Ёлкина   Анна-Мария Сергеевна ', date),
    '2030-07-14 — Анна-Мария Ё. — Заявление.pdf');
  assert.equal(statementFilename('Миронова А.С.', date), '2030-07-14 — А М. — Заявление.pdf');
  assert.equal(statementFilename('Анна', date), '2030-07-14 — Анна — Заявление.pdf');
  assert.equal(statementFilename('Миронова /', date), '2030-07-14 — Заявление.pdf');
  assert.ok(Buffer.byteLength(statementFilename('Миронова ' + '𐐀'.repeat(100), date)) < 255);
});

test('teacher message gives the absence dates even across New Year', () => {
  const name = 'Яблоков Алексей Петрович';
  const now = new Date(2030, 11, 31, 23);
  assert.equal(teacherMessage(name, datesFor('today', '', '', now)),
    'Здравствуйте! Алексей Я. будет отсутствовать 31.12.2030. Заявление прикрепляю.');
  assert.equal(teacherMessage(name, datesFor('tomorrow', '', '', now)),
    'Здравствуйте! Алексей Я. будет отсутствовать 01.01.2031. Заявление прикрепляю.');
  assert.equal(teacherMessage(name, ['2030-12-31', '2031-01-03']),
    'Здравствуйте! Алексей Я. будет отсутствовать с 31.12.2030 по 03.01.2031 включительно. Заявление прикрепляю.');
  assert.equal(teacherMessage(name, ['2031-01-01'], 'отсутствовать в детском саду **04.01.2031**. Дата составления: 31.12.2030'),
    'Здравствуйте! Алексей Я. будет отсутствовать 04.01.2031. Заявление прикрепляю.');
});
