import { datesFor, defaultReason, emptyState, isNewYearSeason, localDate, readState, statement, storageKey, teacherMessage } from './model.mjs';
import { inflectName, resolveSavedNameCase, signatureName, statementFilename } from './names.mjs';
import { makePdf } from './pdf.mjs';
import { connectMiniApp, miniAppPlatform } from './mini-app.mjs';
import { supportLink } from './support.mjs';

const $ = id => document.getElementById(id);
const schoolNamePrefix = 'Детский сад №';
const incompleteSchoolName = 'Укажите номер или полное название детского сада.';
let storage;
try { storage = window.localStorage; } catch { /* The current session can still work. */ }
const state = readState(storage);
const status = message => { $('status').textContent = message; };
const request = $('request');
const draft = $('draft');
const canvas = $('signature');
const ink = canvas.getContext('2d');
const photoInput = $('signature-photo');
const photoStatus = $('signature-photo-status');
let stroke = null;
let hasInk = false;
let signatureVersion = 0;
let manuallyEdited = false;
let lastDate = localDate();

document.querySelector('header').classList.toggle('new-year', isNewYearSeason());

function persist(message) {
  try {
    storage.setItem(storageKey, JSON.stringify(state));
    status(message);
  } catch {
    status('Устройство не сохранило изменения. Они доступны до закрытия страницы.');
  }
}

function options(select, records, current, placeholder) {
  select.replaceChildren(new Option(placeholder, ''), ...records.map(record => new Option(record.name, record.id)));
  select.value = current;
  if (select.selectedIndex < 0) select.value = '';
}

function selected(kind) {
  return state[kind].find(record => record.id === state[kind === 'children' ? 'childId' : 'parentId']);
}

function refreshSelections() {
  options($('child'), state.children, state.childId, 'Выберите ребёнка');
  options($('parent'), state.parents, state.parentId, 'Выберите родителя');
}

function requestDates() {
  return datesFor(request.elements.when.value, $('start').value, $('end').value);
}

function hasProfiles() {
  return Boolean(state.school.name && state.school.director && selected('children') && selected('parents'));
}

const includeMessage = $('include-message');
const messageBox = $('teacher-message');
const messagePref = 'kindergarten:include-message';
let messageContext;
let editedMessage = false;
try { includeMessage.checked = storage?.getItem(messagePref) !== 'false'; } catch { /* Session only. */ }
$('message-panel').hidden = !includeMessage.checked;
includeMessage.addEventListener('change', () => {
  $('message-panel').hidden = !includeMessage.checked;
  try { storage?.setItem(messagePref, String(includeMessage.checked)); } catch { /* Session only. */ }
});
messageBox.addEventListener('input', () => { editedMessage = true; });

function refreshMessage() {
  const child = selected('children');
  let dates;
  try { dates = requestDates(); } catch { dates = []; }
  const message = child ? teacherMessage(child.name, dates, manuallyEdited ? draft.value : '') : '';
  const context = JSON.stringify([child?.id, message]);
  if (context !== messageContext) editedMessage = false;
  messageContext = context;
  if (!editedMessage) messageBox.value = message;
}

$('copy-message').addEventListener('click', async () => {
  refreshMessage();
  if (!messageBox.value.trim()) return status('Введите сообщение или проверьте даты.');
  try {
    await navigator.clipboard.writeText(messageBox.value.trim());
    status('Сообщение скопировано.');
  } catch {
    messageBox.focus();
    messageBox.select();
    status('Текст выделен. Скопируйте его вручную.');
  }
});

function refreshDraft() {
  refreshMessage();
  const mode = request.elements.when.value;
  $('dates').hidden = mode === 'today' || mode === 'tomorrow';
  $('end-label').hidden = mode !== 'period';
  if (manuallyEdited) return;
  lastDate = localDate();
  const reason = $('reason').value.trim();
  try {
    draft.value = hasProfiles() && reason
      ? statement({ school: state.school, child: selected('children'), parent: selected('parents'), dates: requestDates(), reason })
      : '';
  } catch {
    draft.value = '';
  }
}

function clearInk() {
  signatureVersion++;
  const pointer = stroke?.pointer;
  stroke = null;
  if (pointer !== undefined && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
  ink.clearRect(0, 0, canvas.width, canvas.height);
  hasInk = false;
  photoStatus.textContent = '';
}

function drawSignatureImage(image) {
  const scale = Math.min(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
  const width = image.naturalWidth * scale;
  const height = image.naturalHeight * scale;
  ink.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
  hasInk = true;
}

function refreshInk() {
  clearInk();
  const saved = selected('parents')?.signature;
  if (!saved) return;
  const version = signatureVersion;
  const image = new Image();
  image.onload = () => {
    if (version !== signatureVersion) return;
    drawSignatureImage(image);
  };
  image.src = saved;
}

function bindNameCase(form, sourceField, caseField, grammaticalCase, preserveLegacy = true) {
  const source = form.elements[sourceField];
  const correction = form.elements[caseField];
  let legacyName;
  let previousName = '';

  function suggestion() {
    const name = source.value.trim();
    return name === legacyName ? name : inflectName(name, grammaticalCase);
  }

  source.addEventListener('input', () => {
    const name = source.value.trim();
    if (name !== previousName) correction.value = '';
    previousName = name;
    correction.placeholder = suggestion();
  });

  return {
    load(name = '', savedCase, manual) {
      source.value = name;
      previousName = name.trim();
      // Earlier versions stored the text that went directly into the statement.
      legacyName = preserveLegacy && savedCase === undefined ? previousName : undefined;
      const proposed = suggestion();
      const previous = resolveSavedNameCase(name, savedCase, grammaticalCase, manual);
      correction.value = previous !== undefined && (manual || previous !== proposed) ? previous : '';
      correction.placeholder = proposed;
    },
    fields(key = 'nameCase') {
      const explicit = correction.value.trim();
      return {
        [key]: explicit || suggestion(),
        [key + 'Manual']: Boolean(explicit) || source.value.trim() === legacyName,
      };
    },
  };
}

function bindProfiles(kind, fields, selection, selectId) {
  const form = $(`${kind}-form`);
  const picker = form.elements.record;
  const remove = form.querySelector('.remove');
  const isChild = kind === 'children';
  const caseKey = isChild ? 'nameDative' : 'nameCase';
  const nameCase = bindNameCase(form, 'name', 'nameCase', isChild ? 'dative' : 'genitive', !isChild);
  function loadEditor(id) {
    const record = state[kind].find(item => item.id === id);
    options(picker, state[kind], id, 'Новая карточка');
    for (const field of fields) form.elements[field].value = record?.[field] ?? '';
    nameCase.load(record?.name, record?.[caseKey], record?.[caseKey + 'Manual']);
    remove.disabled = !record;
  }
  function update(id) {
    const changed = state[selection] !== id;
    state[selection] = id;
    refreshSelections();
    refreshDraft();
    if (kind === 'parents' && changed) refreshInk();
  }
  picker.addEventListener('change', () => loadEditor(picker.value));
  $(selectId).addEventListener('change', event => {
    update(event.target.value);
    loadEditor(state[selection]);
    persist('Выбор сохранён.');
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const values = fields.map(field => [field, form.elements[field].value.trim()]);
    if (values.some(([, value]) => !value)) return status('Заполните все поля карточки.');
    const current = state[kind].find(item => item.id === picker.value);
    const record = current ?? { id: crypto.randomUUID() };
    Object.assign(record, Object.fromEntries(values), nameCase.fields(caseKey));
    if (!current) state[kind].push(record);
    update(record.id);
    // Keep the new-card form ready for another family member.
    loadEditor(current ? record.id : '');
    persist('Карточка сохранена.');
  });
  remove.addEventListener('click', () => {
    if (!picker.value) return;
    const id = picker.value;
    state[kind] = state[kind].filter(item => item.id !== id);
    update(state[selection] === id ? (state[kind][0]?.id ?? '') : state[selection]);
    loadEditor('');
    persist('Карточка удалена.');
  });
  loadEditor(state[selection]);
  return loadEditor;
}

const school = $('school-form');
const schoolDirectorCase = bindNameCase(school, 'director', 'directorCase', 'dative');
function loadSchoolEditor() {
  school.elements.name.value = state.school.name || schoolNamePrefix;
  school.elements.directorGender.value = state.school.directorGender ?? '';
  schoolDirectorCase.load(state.school.director, state.school.directorCase, state.school.directorCaseManual);
}
loadSchoolEditor();
school.addEventListener('submit', event => {
  event.preventDefault();
  const name = school.elements.name.value.trim();
  const director = school.elements.director.value.trim();
  if (!name || !director) return status('Заполните реквизиты детского сада.');
  if (name === schoolNamePrefix) {
    school.elements.name.focus();
    return status(incompleteSchoolName);
  }
  state.school = { name, director, directorGender: school.elements.directorGender.value, ...schoolDirectorCase.fields('directorCase') };
  refreshDraft();
  if (hasProfiles()) $('profiles').open = false;
  persist('Реквизиты детского сада сохранены.');
});

const loadChildEditor = bindProfiles('children', ['name', 'group'], 'childId', 'child');
const loadParentEditor = bindProfiles('parents', ['name'], 'parentId', 'parent');

const setup = $('setup');
const setupChildCase = bindNameCase(setup, 'childName', 'childNameCase', 'dative', false);
const setupParentCase = bindNameCase(setup, 'parentName', 'parentNameCase', 'genitive');
const setupDirectorCase = bindNameCase(setup, 'director', 'directorCase', 'dative');
const workspace = $('statement-workspace');
const setupChild = selected('children') ?? state.children[0];
const setupParent = selected('parents') ?? state.parents[0];
const needsSetup = !(state.school.name && state.school.director && setupChild && setupParent);
setup.hidden = !needsSetup;
workspace.hidden = needsSetup;

if (needsSetup) {
  setupChildCase.load(setupChild?.name, setupChild?.nameDative, setupChild?.nameDativeManual);
  setup.elements.group.value = setupChild?.group ?? '';
  setupParentCase.load(setupParent?.name, setupParent?.nameCase, setupParent?.nameCaseManual);
  setup.elements.schoolName.value = state.school.name || schoolNamePrefix;
  setup.elements.directorGender.value = state.school.directorGender ?? '';
  setupDirectorCase.load(state.school.director, state.school.directorCase, state.school.directorCaseManual);
} else {
  // Restore a usable default when no family member was selected at the last visit.
  state.childId = setupChild.id;
  state.parentId = setupParent.id;
  refreshSelections();
  loadChildEditor(state.childId);
  loadParentEditor(state.parentId);
}

setup.addEventListener('submit', event => {
  event.preventDefault();
  const values = ['childName', 'group', 'parentName', 'schoolName', 'director']
    .map(field => setup.elements[field].value.trim());
  if (values.some(value => !value)) {
    $('setup-status').textContent = 'Заполните все обязательные поля.';
    return;
  }
  const [childName, group, parentName, schoolName, director] = values;
  if (schoolName === schoolNamePrefix) {
    $('setup-status').textContent = incompleteSchoolName;
    setup.elements.schoolName.focus();
    return;
  }
  const child = setupChild ?? { id: crypto.randomUUID() };
  const parent = setupParent ?? { id: crypto.randomUUID() };
  Object.assign(child, { name: childName, group, ...setupChildCase.fields('nameDative') });
  Object.assign(parent, { name: parentName, ...setupParentCase.fields() });
  if (!setupChild) state.children.push(child);
  if (!setupParent) state.parents.push(parent);
  state.childId = child.id;
  state.parentId = parent.id;
  state.school = { name: schoolName, director, directorGender: setup.elements.directorGender.value, ...setupDirectorCase.fields('directorCase') };

  loadSchoolEditor();
  loadChildEditor(child.id);
  loadParentEditor(parent.id);
  refreshSelections();
  refreshDraft();
  refreshInk();
  persist('Реквизиты сохранены.');
  setup.hidden = true;
  workspace.hidden = false;
  $('request-heading').focus();
});
$('reset-personal-data').addEventListener('click', () => {
  const confirmed = window.confirm('Удалить карточки детей и родителей, ФИО заведующего и все подписи? Название детского сада сохранится.');
  if (!confirmed) return;

  const reset = emptyState();
  if (state.school.name) reset.school.name = state.school.name;
  try {
    storage?.setItem(storageKey, JSON.stringify(reset));
  } catch {
    const message = $('reset-status');
    message.textContent = 'Не удалось удалить сохранённые данные. Попробуйте ещё раз.';
    message.hidden = false;
    return;
  }
  window.location.reload();
});

window.addEventListener('storage', event => {
  if (event.storageArea !== storage || event.key !== storageKey) return;
  const saved = readState(storage);
  if (!saved.children.length && !saved.parents.length && !saved.school.director) window.location.reload();
});

$('reason').value = defaultReason;
$('start').value = $('end').value = localDate();
request.addEventListener('submit', event => event.preventDefault());
request.addEventListener('input', () => {
  refreshDraft();
  if (manuallyEdited) status('В тексте есть правки. Сверьте его с новыми параметрами или обновите из реквизитов и дат.');
});
draft.addEventListener('input', () => { manuallyEdited = true; refreshMessage(); });
$('reset-draft').addEventListener('click', () => {
  manuallyEdited = false;
  refreshDraft();
  status('Текст обновлён из реквизитов и дат.');
});
refreshDraft();

function sample(event, bounds) {
  return {
    x: (event.clientX - bounds.left) * canvas.width / bounds.width,
    y: (event.clientY - bounds.top) * canvas.height / bounds.height,
    time: event.timeStamp,
  };
}

function appendSignatureSample(next) {
  const { last, end, width } = stroke;
  const distance = Math.hypot(next.x - last.x, next.y - last.y);
  if (!distance) return;
  const speed = distance / Math.max(1, next.time - last.time);
  const targetWidth = 4.8 + 2.4 / (1 + speed);
  const smoothedWidth = width * .7 + targetWidth * .3;
  const midpoint = { x: (last.x + next.x) / 2, y: (last.y + next.y) / 2 };

  ink.lineWidth = smoothedWidth;
  ink.beginPath();
  ink.moveTo(end.x, end.y);
  ink.quadraticCurveTo(last.x, last.y, midpoint.x, midpoint.y);
  ink.stroke();
  stroke.last = next;
  stroke.end = midpoint;
  stroke.width = smoothedWidth;
}

function finishSignature(event) {
  if (event.pointerId !== stroke?.pointer) return;
  if (event.type === 'pointerup') appendSignatureSample(sample(event, canvas.getBoundingClientRect()));
  const { last, end, width } = stroke;
  if (end.x !== last.x || end.y !== last.y) {
    ink.lineWidth = width;
    ink.beginPath();
    ink.moveTo(end.x, end.y);
    ink.lineTo(last.x, last.y);
    ink.stroke();
  }
  stroke = null;
}

ink.strokeStyle = ink.fillStyle = '#152c50';
ink.lineCap = 'round';
ink.lineJoin = 'round';
canvas.addEventListener('pointerdown', event => {
  if (stroke || event.button !== 0) return;
  signatureVersion++;
  const point = sample(event, canvas.getBoundingClientRect());
  stroke = { pointer: event.pointerId, last: point, end: point, width: 6 };
  canvas.setPointerCapture(stroke.pointer);
  ink.beginPath();
  ink.arc(point.x, point.y, stroke.width / 2, 0, Math.PI * 2);
  ink.fill();
  hasInk = true;
});
canvas.addEventListener('pointermove', event => {
  if (event.pointerId !== stroke?.pointer) return;
  const bounds = canvas.getBoundingClientRect();
  const events = event.getCoalescedEvents?.();
  for (const point of events?.length ? events : [event]) appendSignatureSample(sample(point, bounds));
});
for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(name, finishSignature);
}
$('choose-signature-photo').addEventListener('click', () => photoInput.click());
photoInput.addEventListener('change', async () => {
  const [file] = photoInput.files;
  photoInput.value = '';
  if (!file) return;

  const version = ++signatureVersion;
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (version !== signatureVersion) return;
    clearInk();
    drawSignatureImage(image);
    photoStatus.textContent = 'Фото добавлено в заявление.';
  } catch {
    if (version === signatureVersion) photoStatus.textContent = 'Не удалось открыть фото. Попробуйте JPG или PNG.';
  } finally {
    URL.revokeObjectURL(url);
  }
});
$('clear').addEventListener('click', clearInk);
$('save-ink').addEventListener('click', () => {
  const parent = selected('parents');
  if (!parent || !hasInk) return status('Выберите родителя и поставьте подпись.');
  parent.signature = canvas.toDataURL('image/png');
  persist('Подпись сохранена для выбранного родителя.');
});
$('forget-ink').addEventListener('click', () => {
  const parent = selected('parents');
  if (!parent) return status('Выберите родителя.');
  delete parent.signature;
  clearInk();
  persist('Сохранённая подпись удалена.');
});
refreshInk();

function pdfFile() {
  if (!hasProfiles()) {
    $('profiles').open = true;
    throw new Error('Заполните реквизиты детского сада и выберите ребёнка и родителя.');
  }
  if (!manuallyEdited && localDate() !== lastDate) refreshDraft();
  if (!manuallyEdited) requestDates();
  if (!draft.value.trim()) throw new Error('Проверьте причину отсутствия и текст заявления.');
  const printedName = signatureName(selected('parents').name);
  const filename = statementFilename(selected('children').name, localDate());
  return new File([makePdf(draft.value, hasInk ? canvas : null, printedName)], filename, { type: 'application/pdf' });
}

function maxOnIOS() {
  const launch = new URLSearchParams(location.hash.slice(1));
  return (platform === 'max' || miniAppPlatform(location.hash) === 'max') &&
    (window.WebApp?.platform === 'ios' || launch.get('WebAppPlatform') === 'ios' ||
      /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1));
}

$('download').addEventListener('click', async () => {
  try {
    const file = pdfFile();
    const ios = maxOnIOS();
    if (ios && navigator.share) {
      // MAX on iOS may ignore a blob download. Offer just the file to the Files action.
      const payload = { files: [file] };
      try {
        if (!navigator.canShare || navigator.canShare(payload)) {
          status('В меню выберите «Сохранить в Файлы».');
          await navigator.share(payload);
          status('Если файл не сохранился, нажмите «Скачать PDF» и выберите «Сохранить в Файлы».');
          return;
        }
      } catch (error) {
        if (error.name === 'AbortError') {
          status('Сохранение отменено.');
          return;
        }
        // A restricted WebView may still support a direct download.
      }
    }
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = file.name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    status(ios
      ? 'Если загрузка не началась, нажмите «Открыть в браузере». В Safari может потребоваться заново заполнить заявление.'
      : 'PDF подготовлен.');
  } catch (error) { status(error.message); }
});
$('share').addEventListener('click', async () => {
  try {
    const files = [pdfFile()];
    if (!navigator.share || !navigator.canShare?.({ files })) {
      status($('open-browser').hidden
        ? 'Этот браузер не поддерживает передачу PDF через меню. Скачайте файл.'
        : 'Попробуйте скачать PDF. Если файл не открывается, оформите заявление в браузере.');
      return;
    }
    refreshMessage();
    const text = includeMessage.checked && messageBox.value.trim();
    if (text && !navigator.canShare({ files, text })) {
      status('Отправьте текст отдельно. Скопируйте его и снимите галочку для отправки PDF.');
      return;
    }
    await navigator.share(text ? { files, text } : { files });
  } catch (error) {
    if (error.name !== 'AbortError') status(error.message);
  }
});

// Keep invitations independent of form data, launch parameters and PDF sharing.
const invitation = `👋 Родители, делюсь бесплатным приложением для оформления заявлений в детский сад.

Один раз заполняете реквизиты, а дальше — готовое заявление с подписью за несколько секунд.

🔵 Telegram
https://t.me/KinderDocBot?startapp

🟣 MAX
https://max.ru/se1000001251_bot?startapp

🌐 В браузере
https://blumental-ndv.github.io/kindergarten/`;

const inviteStatus = $('invite-status');
const inviteText = $('invite-text');
$('share-app').addEventListener('click', async () => {
  inviteStatus.textContent = '';
  if (navigator.share) {
    try {
      await navigator.share({ text: invitation });
      return;
    } catch (error) {
      if (error.name === 'AbortError') return;
    }
  }
  inviteText.value = invitation;
  $('invite-fallback').hidden = false;
  inviteText.focus();
});
$('copy-invite').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(invitation);
    inviteStatus.textContent = 'Приглашение скопировано.';
  } catch {
    inviteText.focus();
    inviteText.select();
    inviteStatus.textContent = 'Текст выделен. Скопируйте его вручную.';
  }
});

const donation = supportLink();
if (donation) {
  $('support').querySelector('a').href = donation;
  $('support').hidden = false;
}

const platform = miniAppPlatform(location.hash);
void connectMiniApp($('open-browser'), $('project-credit'));

if (navigator.onLine) {
  const counter = document.createElement('iframe');
  counter.title = 'Яндекс Метрика';
  counter.hidden = true;
  counter.setAttribute('sandbox', 'allow-scripts');
  counter.referrerPolicy = 'no-referrer';
  counter.src = `./metrika.html?platform=${platform}`;
  document.body.append(counter);
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {
    // Core features remain available without offline caching.
  });
}
