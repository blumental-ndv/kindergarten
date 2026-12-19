import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const chrome = process.env.CHROME_BIN || [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium',
].find(existsSync);
assert.ok(chrome, 'Set CHROME_BIN to a Chrome or Chromium executable.');
const profile = await mkdtemp(join(tmpdir(), 'kindergarten-test-'));

const types = { '.html': 'text/html', '.css': 'text/css', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.png': 'image/png', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json' };
let offline = false;
let release = 1;
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const name = pathname === '/kindergarten/' ? 'index.html' : pathname.match(/^\/kindergarten\/((?:vendor\/)?[\w.-]+)$/)?.[1];
  try {
    assert.ok(name && types[extname(name)] && !offline);
    let data = await readFile(new URL(`../site/${name}`, import.meta.url));
    if (name === 'sw.js') data = data.toString().replace(/const cacheName = .+;/,
      `const cacheName = prefix + 'test-${release}';`);
    if (name === 'index.html') data = data.toString().replace('<html lang="ru">', `<html lang="ru" data-release="${release}">`);
    res.writeHead(200, { 'Content-Type': types[extname(name)] }).end(data);
  } catch {
    res.writeHead(404).end();
  }
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${server.address().port}/kindergarten/`;
const child = spawn(chrome, ['--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'],
{ stdio: ['ignore', 'ignore', 'pipe'] });
let browserLog = '';
child.stderr.setEncoding('utf8').on('data', data => { browserLog = (browserLog + data).slice(-6000); });
const exited = once(child, 'close');
let socket;
let nextId = 0;
const pending = new Map();

async function until(check, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const value = await check();
    if (value) return value;
    await delay(100);
  }
  throw new Error('Timed out waiting for the browser.');
}

async function command(method, params = {}) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Timed out: ${method}`));
    }, 10_000);
    pending.set(id, response => {
      clearTimeout(timer);
      if (response.error) reject(new Error(response.error.message));
      else resolve(response.result);
    });
    socket.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(fn, ...args) {
  const expression = `(${fn})(...${JSON.stringify(args)})`;
  const result = await command('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  assert.equal(result.exceptionDetails, undefined, result.exceptionDetails?.exception?.description);
  return result.result.value;
}

try {
  const port = await until(async () => {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('Chrome exited before opening DevTools.');
    try { return (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; } catch { return ''; }
  }, 30_000);
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  socket.addEventListener('message', event => {
    const response = JSON.parse(event.data);
    pending.get(response.id)?.(response);
    pending.delete(response.id);
  });
  await command('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 2, mobile: true });
  await command('Network.enable');
  await command('Network.setBlockedURLs', { urls: ['https://mc.yandex.ru/*', 'https://mc.yandex.com/*'] });
  await command('Page.navigate', { url: origin });
  await until(() => evaluate(() => location.pathname === '/kindergarten/' && Boolean(navigator.serviceWorker.controller)));
  assert.deepEqual(await evaluate(async () => {
    const frame = document.querySelector('iframe[title="Яндекс Метрика"]');
    const { miniAppPlatform } = await import('./mini-app.mjs');
    return [new URL(frame.src).search, frame.getAttribute('sandbox'), frame.referrerPolicy, frame.hidden,
      miniAppPlatform('#tgWebAppData=fixture'), miniAppPlatform('#WebAppData=fixture')];
  }), ['?platform=web', 'allow-scripts', 'no-referrer', true, 'telegram', 'max']);
  const invite = await evaluate(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    document.getElementById('share-app').click();
    return document.getElementById('invite-text').value;
  });
  assert.deepEqual(invite.split('\n\n'), [
    '👋 Родители, делюсь бесплатным приложением для оформления заявлений в детский сад.',
    'Один раз заполняете реквизиты, а дальше — готовое заявление с подписью за несколько секунд.',
    '🔵 Telegram\nhttps://t.me/KinderDocBot?startapp',
    '🟣 MAX\nhttps://max.ru/se1000001251_bot?startapp',
    '🌐 В браузере\nhttps://blumental-ndv.github.io/kindergarten/',
  ]);
  assert.equal(await evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async text => { window.copiedInvite = text; },
    } });
    document.getElementById('copy-invite').click();
    return window.copiedInvite;
  }), invite);
  const setupResult = await evaluate(() => {
    const setup = document.getElementById('setup');
    const workspace = document.getElementById('statement-workspace');
    const initial = { setup: !setup.hidden, workspace: !workspace.hidden };
    const schoolPrefill = setup.elements.schoolName.value;
    const fields = [...setup.querySelectorAll('input[required]')].map(input => input.name);
    const values = {
      childName: 'Петрова Мария Ивановна', group: 'Пример 1',
      parentName: 'Петров Иван Андреевич',
    };
    for (const [field, value] of Object.entries(values)) setup.elements[field].value = value;
    setup.requestSubmit();
    const directorRequired = setup.elements.director.validity.valueMissing && !setup.hidden;
    setup.elements.director.value = '   ';
    setup.requestSubmit();
    const whitespaceRejected = !setup.hidden && !localStorage.getItem('kindergarten:v1');
    setup.elements.director.value = 'Иванова А. С.';
    setup.elements.director.dispatchEvent(new Event('input'));
    const proposal = setup.elements.directorCase.placeholder;
    setup.requestSubmit();
    const prefixRejected = !setup.hidden && document.activeElement === setup.elements.schoolName;
    setup.elements.schoolName.value = 'Учебный сад';
    setup.elements.parentNameCase.value = 'Петрова И. А.';
    setup.requestSubmit();
    return { initial, fields, directorRequired, whitespaceRejected, proposal, schoolPrefill, prefixRejected,
      finished: setup.hidden && !workspace.hidden, focus: document.activeElement.id,
      text: document.getElementById('draft').value };
  });
  assert.deepEqual(setupResult.initial, { setup: true, workspace: false });
  assert.deepEqual(setupResult.fields, ['childName', 'group', 'parentName', 'schoolName', 'director']);
  assert.equal(setupResult.directorRequired, true);
  assert.equal(setupResult.schoolPrefill, 'Детский сад №');
  assert.equal(setupResult.prefixRejected, true);
  assert.equal(setupResult.whitespaceRejected, true);
  assert.equal(setupResult.finished, true);
  assert.equal(setupResult.focus, 'request-heading');
  assert.equal(setupResult.proposal, 'Ивановой А. С.');
  assert.match(setupResult.text, /Ивановой А\. С\./);
  assert.match(setupResult.text, /от Петрова И\. А\./);
  assert.match(setupResult.text, /Петровой Марии Ивановне/);

  const summary = await evaluate(() => {
    const form = (id, fields) => {
      const element = document.getElementById(id);
      const picker = element.elements.record;
      picker.value = '';
      picker.dispatchEvent(new Event('change'));
      for (const [field, value] of Object.entries(fields)) element.elements[field].value = value;
      element.requestSubmit();
    };
    form('children-form', { name: 'Второй ребёнок', group: 'Пример 2' });
    form('parents-form', { name: 'Орлов Алексей Олегович' });
    document.querySelector('[value=period]').click();
    const start = document.getElementById('start');
    const end = document.getElementById('end');
    start.value = '2030-07-14';
    end.value = '2030-07-13';
    end.dispatchEvent(new Event('input', { bubbles: true }));
    const draft = document.getElementById('draft');
    const invalid = draft.value;
    end.value = '2030-07-15';
    end.dispatchEvent(new Event('input', { bubbles: true }));
    const text = draft.value;
    draft.value += '\nДополнительный текст.';
    draft.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('[value=tomorrow]').click();
    return { invalid, text, edited: draft.value, donation: !document.getElementById('support').hidden,
      viewport: window.innerWidth, width: document.documentElement.scrollWidth };
  });
  assert.equal(summary.invalid, '');
  assert.match(summary.text, /Второй ребёнок.*с 14\.07\.2030 по 15\.07\.2030 включительно/);
  assert.match(summary.edited, /Дополнительный текст/);
  assert.equal(summary.donation, false);
  assert.equal(summary.viewport, 375);
  assert.equal(summary.width, summary.viewport);

  const point = await evaluate(() => {
    const canvas = document.getElementById('signature');
    const ink = canvas.getContext('2d');
    window.testSignatureCurves = [];
    const quadraticCurveTo = ink.quadraticCurveTo.bind(ink);
    ink.quadraticCurveTo = (...points) => {
      window.testSignatureCurves.push(ink.lineWidth);
      return quadraticCurveTo(...points);
    };
    canvas.scrollIntoView({ block: 'center' });
    const bounds = canvas.getBoundingClientRect();
    return { x: bounds.left + 20, y: bounds.top + 20, height: bounds.height };
  });
  assert.ok(point.height >= 130, 'The signature field should be at least 130px tall at a 375px viewport.');
  await command('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x, y: point.y }] });
  await command('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x + 45, y: point.y + 20 }] });
  await command('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x + 65, y: point.y + 10 }] });
  await command('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: point.x + 95, y: point.y + 5 }] });
  await command('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const handwrittenWidths = await evaluate(() => window.testSignatureCurves);
  assert.ok(handwrittenWidths.length >= 2);
  assert.ok(new Set(handwrittenWidths).size > 1);
  assert.ok(handwrittenWidths.every(width => width >= 4.8 && width <= 7.2));
  assert.equal(await evaluate(() => {
    document.getElementById('save-ink').click();
    return (JSON.parse(localStorage.getItem('kindergarten:v1')).parents[1].signature || '').startsWith('data:image/png;');
  }), true);

  offline = true;
  const previousSignature = await evaluate(async () => {
    const original = JSON.parse(localStorage.getItem('kindergarten:v1')).parents[1].signature;
    const photo = document.createElement('canvas');
    photo.width = 180;
    photo.height = 80;
    const paint = photo.getContext('2d');
    paint.fillStyle = '#d02010';
    paint.fillRect(85, 35, 10, 10);
    const png = await new Promise(resolve => photo.toBlob(resolve, 'image/png'));
    const files = new DataTransfer();
    files.items.add(new File([png], 'test-signature.png', { type: 'image/png' }));
    const input = document.getElementById('signature-photo');
    input.files = files.files;
    input.dispatchEvent(new Event('change'));
    return original;
  });
  await until(() => evaluate(() => {
    const signature = document.getElementById('signature');
    const pixel = signature.getContext('2d').getImageData(450, 200, 1, 1).data;
    return pixel[0] === 208 && pixel[1] === 32 && pixel[2] === 16 && pixel[3] === 255;
  }));
  const savedPhoto = await evaluate(() => {
    const savedSignature = () => JSON.parse(localStorage.getItem('kindergarten:v1')).parents[1].signature;
    const before = savedSignature();
    document.getElementById('save-ink').click();
    return { before, after: savedSignature(), status: document.getElementById('signature-photo-status').textContent };
  });
  assert.deepEqual(await evaluate(() => window.testSignatureCurves), handwrittenWidths);
  assert.equal(savedPhoto.status, 'Фото добавлено в заявление.');
  assert.equal(savedPhoto.before, previousSignature);
  assert.notEqual(savedPhoto.after, previousSignature);

  const pdf = await evaluate(async () => {
    let exported;
    const painted = [];
    let drawnSignature;
    const drawImage = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (source, x, y, width, height) {
      if (source.id === 'signature') drawnSignature = { width, height, sourceWidth: source.width, sourceHeight: source.height };
      return drawImage.call(this, source, x, y, width, height);
    };
    const fillText = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
      painted.push({ text, align: this.textAlign, x, y, width: this.measureText(text).width, font: this.font });
      return fillText.call(this, text, x, y);
    };
    Object.defineProperty(navigator, 'canShare', { value: ({ files }) => files.length === 1 });
    Object.defineProperty(navigator, 'share', { value: data => { window.lastShare = data; exported = data.files?.[0]; return Promise.resolve(); } });
    const draft = document.getElementById('draft');
    draft.value += '\nСтрока для проверки переноса страницы.'.repeat(60);
    document.getElementById('share').click();
    CanvasRenderingContext2D.prototype.drawImage = drawImage;
    const bytes = await exported.arrayBuffer();
    const source = new TextDecoder().decode(bytes);
    return { signature: source.slice(0, 8), pages: Number(source.match(/\/Count (\d+)/)[1]), type: exported.type, filename: exported.name, painted, drawnSignature };
  });
  assert.deepEqual(await evaluate(async () => {
    const field = document.getElementById('teacher-message');
    const original = window.lastShare.text;
    const matches = original === field.value && original === 'Здравствуйте! ребёнок В. будет отсутствовать с 14.07.2030 по 15.07.2030 включительно. Заявление прикрепляю.';
    field.value = 'Мой вариант';
    field.dispatchEvent(new Event('input'));
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => { window.copied = text; } } });
    document.getElementById('copy-message').click();
    document.getElementById('share').click();
    const edited = window.lastShare.text;
    document.getElementById('include-message').click();
    document.getElementById('share').click();
    return [matches, window.copied, edited, Object.keys(window.lastShare), document.getElementById('message-panel').hidden];
  }), [true, 'Мой вариант', 'Мой вариант', ['files'], true]);
  assert.deepEqual(await evaluate(() => {
    document.getElementById('share-app').click();
    return window.lastShare;
  }), { text: invite });
  assert.equal(pdf.signature, '%PDF-1.4');
  assert.equal(pdf.type, 'application/pdf');
  assert.ok(pdf.pages > 1);
  const { width, height, sourceWidth, sourceHeight } = pdf.drawnSignature;
  assert.equal(sourceHeight, 400);
  const captionIndex = pdf.painted.findIndex(line => line.text === 'Подпись:');
  const signerLine = pdf.painted[captionIndex + 1];
  assert.equal(signerLine.text, 'Орлов А. О.');
  assert.ok(signerLine.x > pdf.painted[captionIndex].x + width);
  assert.ok(Math.abs(width / height - sourceWidth / sourceHeight) < 0.00001);
  const schoolLine = pdf.painted.find(line => line.text === 'В Учебный сад');
  assert.equal(schoolLine.align, 'right');
  assert.equal(schoolLine.x, 1118);
  assert.equal(pdf.painted.find(line => line.text === 'Заведующей').align, 'right');
  const titleLine = pdf.painted.find(line => line.text === 'Заявление');
  assert.equal(titleLine.align, 'center');
  assert.equal(titleLine.x, 620);
  const bodyStart = pdf.painted.findIndex(line => line.text === 'Прошу');
  const firstWord = pdf.painted[bodyStart];
  assert.equal(firstWord.align, 'left');
  assert.equal(firstWord.x, 122);
  const nextRow = pdf.painted.findIndex((line, index) => index > bodyStart && line.y !== firstWord.y);
  const lastWord = pdf.painted[nextRow - 1];
  assert.ok(Math.abs(lastWord.x + lastWord.width - 1118) < 0.01);
  const shortLine = pdf.painted.find(line => line.text === 'Строка для проверки переноса страницы.');
  assert.equal(shortLine.x, 122);
  assert.ok(shortLine.x + shortLine.width < 1118);
  const bold = pdf.painted.filter(line => line.font.startsWith('bold ')).map(line => line.text).join(' ');
  assert.match(bold, /Второй ребёнок/);
  assert.match(bold, /«Пример 2»/);
  assert.match(bold, /с 14\.07\.2030 по 15\.07\.2030 включительно/);
  assert.ok(pdf.painted.some(line => line.text.includes('ответственность')));
  assert.ok(pdf.painted.every(line => !line.text.includes('**')));

  const downloads = await mkdtemp(join(profile, 'downloads-'));
  await command('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  const filename = await evaluate(async () => {
    const { localDate } = await import('./model.mjs');
    document.getElementById('download').click();
    return `${localDate()} — ребёнок В. — Заявление.pdf`;
  });
  assert.equal(pdf.filename, filename);
  const downloaded = await until(async () => {
    try { return await readFile(join(downloads, filename)); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  });
  assert.equal(downloaded.subarray(0, 8).toString(), '%PDF-1.4');
  assert.deepEqual(await evaluate(async () => {
    const url = location.href;
    history.replaceState(null, '', '#WebAppPlatform=ios&WebAppVersion=26.2.8');
    const download = document.getElementById('download');
    const option = document.getElementById('include-message');
    option.click();
    window.lastShare = null;
    download.click();
    await Promise.resolve();
    const payload = window.lastShare;
    option.click();
    history.replaceState(null, '', url);
    return [Object.keys(payload), payload.files.length, payload.files[0].name, payload.files[0].type,
      document.getElementById('status').textContent.includes('Сохранить в Файлы')];
  }), [['files'], 1, filename, 'application/pdf', true]);

  assert.deepEqual(await evaluate(() => {
    const canvas = document.getElementById('signature');
    const storage = () => JSON.parse(localStorage.getItem('kindergarten:v1'));
    const blank = () => !canvas.getContext('2d').getImageData(450, 200, 1, 1).data[3];
    const parent = document.getElementById('parent');
    parent.selectedIndex = 1;
    parent.dispatchEvent(new Event('change'));
    const otherParentBlank = blank();
    parent.selectedIndex = 2;
    parent.dispatchEvent(new Event('change'));
    const saved = storage().parents[1].signature;
    document.getElementById('clear').click();
    const cleared = blank() && storage().parents[1].signature === saved;
    document.getElementById('forget-ink').click();
    return [otherParentBlank, cleared, storage().parents.every(record => !record.signature)];
  }), [true, true, true]);

  assert.deepEqual(await evaluate(() => {
    const select = document.getElementById('child');
    select.selectedIndex = 1;
    select.dispatchEvent(new Event('change'));
    const form = document.getElementById('children-form');
    form.elements.group.value = 'Пример 3';
    form.requestSubmit();
    const saved = JSON.parse(localStorage.getItem('kindergarten:v1'));
    select.selectedIndex = 2;
    select.dispatchEvent(new Event('change'));
    return [saved.children.length, saved.children[0].group, saved.childId === saved.children[0].id];
  }), [2, 'Пример 3', true]);

  await evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('kindergarten:v1'));
    const legacy = document.createElement('canvas');
    legacy.width = 900;
    legacy.height = 270;
    legacy.getContext('2d').fillRect(30, 30, 8, 8);
    saved.parents[1].signature = legacy.toDataURL('image/png');
    localStorage.setItem('kindergarten:v1', JSON.stringify(saved));
  });

  await command('Page.reload', { ignoreCache: false });
  await until(() => evaluate(() => document.getElementById('child')?.options.length === 3));
  assert.equal(await evaluate(() => document.getElementById('parent').selectedOptions[0].textContent), 'Орлов Алексей Олегович');
  assert.equal(await evaluate(() => document.getElementById('setup').hidden &&
    !document.getElementById('statement-workspace').hidden), true);
  await until(() => evaluate(() => {
    const canvas = document.getElementById('signature');
    return canvas.getContext('2d').getImageData(30, 95, 1, 1).data[3] === 255;
  }));
  assert.equal(await evaluate(() => {
    const form = document.getElementById('parents-form');
    form.querySelector('button.remove').click();
    return document.getElementById('parent').selectedOptions[0].textContent;
  }), 'Петров Иван Андреевич');
  assert.deepEqual(await evaluate(() => {
    const form = document.getElementById('children-form');
    form.querySelector('button.remove').click();
    const select = document.getElementById('child');
    const saved = JSON.parse(localStorage.getItem('kindergarten:v1'));
    return [select.options.length, saved.children.length, saved.children[0].group];
  }), [2, 1, 'Пример 3']);
  assert.match(await evaluate(() => document.getElementById('draft').value), /от Петрова И\. А\./);
  const privacyCopy = await evaluate(() => document.querySelector('header p').textContent);
  assert.equal(privacyCopy, 'Реквизиты и подписи хранятся на вашем устройстве и никуда не передаются. Использование абсолютно бесплатно.');
  const canceled = await evaluate(() => {
    window.confirm = () => false;
    document.getElementById('reset-personal-data').click();
    return JSON.parse(localStorage.getItem('kindergarten:v1')).parents.length;
  });
  assert.equal(canceled, 1);
  await evaluate(() => {
    window.confirm = () => true;
    document.getElementById('reset-personal-data').click();
  });
  await until(() => evaluate(() => document.getElementById('setup')?.hidden === false));
  const reset = await evaluate(() => ({
    stored: JSON.parse(localStorage.getItem('kindergarten:v1')),
    school: document.getElementById('setup').elements.schoolName.value,
  }));
  assert.deepEqual(reset.stored, { school: { name: 'Учебный сад' }, children: [], parents: [], childId: '', parentId: '' });
  assert.equal(reset.school, 'Учебный сад');
  offline = false;
  release = 2;
  await evaluate(async () => {
    document.getElementById('setup').elements.parentName.value = 'Несохранённое имя';
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      document.documentElement.dataset.updatedWorker = 'yes';
    }, { once: true });
    const registration = await navigator.serviceWorker.ready;
    await registration.update();
  });
  await until(() => evaluate(() => document.documentElement.dataset.updatedWorker === 'yes'));
  assert.equal(await evaluate(() => document.getElementById('setup').elements.parentName.value), 'Несохранённое имя');
  assert.equal(await evaluate(() => document.documentElement.dataset.release), '1');
  offline = true;
  await command('Page.reload', { ignoreCache: false });
  await until(() => evaluate(() => document.documentElement.dataset.release === '2' &&
    document.getElementById('setup')?.hidden === false));
  assert.deepEqual(await evaluate(async () => {
    const header = document.querySelector('header');
    const { isNewYearSeason } = await import('./model.mjs');
    const matchesDate = header.classList.contains('new-year') === isNewYearSeason();
    header.classList.add('new-year');
    const tree = new Image();
    tree.src = './new-year.webp';
    await tree.decode();
    const visible = getComputedStyle(header, '::after').backgroundImage.includes(tree.src);
    const fits = document.documentElement.scrollWidth === window.innerWidth;
    header.classList.toggle('new-year', isNewYearSeason());
    return { matchesDate, visible, fits };
  }), { matchesDate: true, visible: true, fits: true });
  const parentLabels = await evaluate(() => [
    document.querySelector('#setup input[name=parentName]').labels[0].textContent,
    document.querySelector('#parents-form input[name=name]').labels[0].textContent,
  ]);
  assert.deepEqual(parentLabels, ['ФИО родителя (как в документах)', 'ФИО родителя (как в документах)']);
  assert.deepEqual(await evaluate(() => {
    const link = document.getElementById('project-credit');
    const heading = document.querySelector('h1');
    return [link.href, link.target, link.getBoundingClientRect().bottom < heading.getBoundingClientRect().top,
      document.documentElement.scrollWidth === window.innerWidth];
  }), ['https://blumental-ndv.ru/', '_blank', true, true]);
  assert.equal(await evaluate(() => document.getElementById('open-browser').hidden), true);
  await evaluate(async () => {
    window.bridgeCalls = [];
    const calls = window.bridgeCalls;
    const back = { show: () => { back.visible = true; }, hide: () => { back.visible = false; },
      onClick: callback => { back.click = callback; } };
    window.Telegram = { WebApp: {
      platform: 'android', colorScheme: 'dark', viewportStableHeight: 640, BackButton: back,
      onEvent: (name, refresh) => { window.bridgeRefresh = refresh; },
      ready: () => calls.push('ready'), expand: () => calls.push('expand'),
      openLink: url => calls.push(url),
    } };
    history.replaceState(null, '', '#tgWebAppVersion=8.0&tgWebAppData=fixture');
    const { connectMiniApp } = await import('./mini-app.mjs');
    await connectMiniApp(document.getElementById('open-browser'), document.getElementById('project-credit'));
  });
  assert.deepEqual(await evaluate(() => {
    const root = document.documentElement;
    const link = document.getElementById('open-browser');
    link.click();
    document.getElementById('project-credit').click();
    return [root.dataset.miniApp, root.dataset.miniAppTheme,
      root.style.getPropertyValue('--mini-app-height'), link.hidden, window.bridgeCalls];
  }), ['telegram', 'dark', '640px', false, ['ready', 'expand', origin, 'https://blumental-ndv.ru/']]);
  assert.deepEqual(await evaluate(async () => {
    const panel = document.querySelector('#setup details');
    const api = window.Telegram.WebApp;
    panel.open = true;
    await new Promise(resolve => panel.addEventListener('toggle', resolve, { once: true }));
    const shown = api.BackButton.visible;
    api.BackButton.click();
    api.colorScheme = 'light';
    api.viewportStableHeight = 520;
    await window.bridgeRefresh();
    return [shown, api.BackButton.visible, panel.open, document.documentElement.dataset.miniAppTheme,
      document.documentElement.style.getPropertyValue('--mini-app-height')];
  }), [true, false, false, 'light', '520px']);
  await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await evaluate(async () => {
    window.WebApp = {
      platform: 'android',
      getViewportSize: async () => ({ width: 375, height: 610 }),
      openLink: url => { window.maxLink = url; },
    };
    history.replaceState(null, '', '#WebAppPlatform=android&WebAppVersion=26.2.8&WebAppData=fixture');
    const { connectMiniApp } = await import('./mini-app.mjs');
    await connectMiniApp(document.getElementById('open-browser'), document.getElementById('project-credit'));
  });
  assert.deepEqual(await evaluate(() => {
    const root = document.documentElement;
    const link = document.getElementById('open-browser');
    link.click();
    return [root.dataset.miniApp, root.dataset.miniAppTheme,
      root.style.getPropertyValue('--mini-app-height'), link.hidden, window.maxLink];
  }), ['max', 'dark', '610px', false, origin]);
  assert.equal(await evaluate(() => {
    document.getElementById('project-credit').click();
    return window.maxLink;
  }), 'https://blumental-ndv.ru/');
  await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await until(() => evaluate(() => document.documentElement.dataset.miniAppTheme === 'light'));
  await evaluate(() => {
    window.WebApp.getViewportSize = async () => { throw new Error('Unsupported client'); };
    window.dispatchEvent(new Event('resize'));
  });
  await until(() => evaluate(() => !document.documentElement.style.getPropertyValue('--mini-app-height')));
  console.log('First-run setup, touch signature, PDF, offline reload, personal data reset and service worker update passed.');
} catch (error) {
  if (browserLog) console.error(browserLog);
  throw error;
} finally {
  socket?.close();
  child.kill();
  server.close();
  await exited;
  await rm(profile, { recursive: true, force: true, maxRetries: 5 });
}
