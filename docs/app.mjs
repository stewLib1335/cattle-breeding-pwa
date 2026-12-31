import { addDays, cowLabel, cowSummary, daysBetween, freshData, labels, resultText, today, validateCow, validateEvent } from './domain.mjs';
import { mergeBackup, readData, updateData } from './storage.mjs';
import { excelWorkbook } from './export.mjs';

const page = document.querySelector('#page');
const dialog = document.querySelector('#dialog');
const toast = document.querySelector('#toast');
const views = {
  home: ['ホーム', 'home'], breeding: ['繁殖管理', 'activity'],
  calving: ['分娩管理', 'calendar'], cows: ['牛一覧', 'cow'], data: ['データ・設定', 'settings'],
};
const typeIcons = { heat: 'activity', service: 'crosshair', check: 'clipboard', pregnancy: 'check', calving: 'calendar' };
const dateFormat = new Intl.DateTimeFormat('ja-JP', { month: 'long', day: 'numeric', weekday: 'short' });
let view = 'home';
let data = freshData();
let dataset = 'farm';
let cowSearch = '';
let toastTimer;
let ready = false;
let loadingError;
let offlineReady = false;
let selectedCow;
let currentDay = today();
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('cattle-breeding-data') : null;

const h = value => String(value ?? '').replace(/[&<>"']/g, letter =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[letter]);
const icon = name => `<i class="icon" data-icon="${name}" aria-hidden="true"></i>`;
const dateLabel = value => value ? value.replaceAll('-', '/') : '—';
const shortDate = value => value ? `${Number(value.slice(5, 7))}/${Number(value.slice(8))}` : '—';
const matchesCow = (cow, value) => {
  const query = value.normalize('NFKC').replace(/[\s()－-]/g, '');
  return !query || cow.id.includes(query) || cow.farmId.includes(query) ||
    `${cow.id.slice(-4)}${cow.farmId}`.includes(query);
};
const cowList = () => [...data.cows].sort((a, b) => a.farmId.localeCompare(b.farmId) || a.id.localeCompare(b.id));
const summaries = () => cowList().map(cow => ({ cow, ...cowSummary(data, cow) }));
const allAlerts = cows => cows.flatMap(cow => cow.alerts).sort((a, b) => a.date.localeCompare(b.date));
const looseDate = value => value ? value.replaceAll('-', '/') : '';
const btnView = (target, label) => `<button class="text-button" type="button" data-view="${target}">${label}${icon('chevron')}</button>`;
const button = (action, label, name, style = 'primary') =>
  `<button class="button ${style}" type="button" data-action="${action}">${name ? icon(name) : ''}${label}</button>`;

function notify(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, 4500);
}

function dayChip() {
  const date = new Date();
  document.querySelector('#clock').innerHTML = `${icon('calendar')}<span>${h(dateFormat.format(date))}</span>`;
}

function renderNav() {
  document.querySelector('#nav').innerHTML = Object.entries(views).filter(([key]) => key !== 'data')
    .map(([key, [label, name]]) => `<a href="#${key}" ${view === key ? 'aria-current="page"' : ''}>${icon(name)}<span>${label}</span></a>`).join('');
  document.querySelector('#desktop-data').classList.toggle('active', view === 'data');
}

function section(title, body, action = '') {
  return `<section class="panel"><div class="panel-head"><h2>${title}</h2>${action}</div>${body}</section>`;
}

function empty(name, title, body = '', action = '') {
  return `<div class="empty"><span class="empty-icon">${icon(name)}</span><div><strong>${title}</strong>${body ? `<p>${body}</p>` : ''}</div>${action}</div>`;
}

function metric({ target, name, title, value, info, tone }) {
  return `<button type="button" class="metric" data-view="${target}"><span class="metric-icon ${tone}">${icon(name)}</span>
    <span class="metric-copy"><span class="metric-label">${title}</span><span class="metric-value">${value}<small>頭</small></span>
    <span class="metric-info">${info}</span></span><span class="metric-arrow">${icon('chevron')}</span></button>`;
}

function alertsList(items) {
  return `<ul class="rows">${items.map(item => {
    const difference = daysBetween(today(), item.date);
    const due = difference < 0 ? `<span class="status late">${-difference}日経過</span>`
      : difference === 0 ? '<span class="status today">今日</span>' : '';
    return `<li><button type="button" class="row" data-cow="${item.cow.id}"><span class="row-date">${shortDate(item.date)}</span>
      <span class="row-text"><strong>${item.label}</strong><small>${cowLabel(item.cow)}${item.estimated ? ' · 妊娠未確認' : ''}</small></span>
      ${due}${icon('chevron')}</button></li>`;
  }).join('')}</ul>`;
}

function recordList(records, includeCow) {
  return `<ul class="rows">${[...records].reverse().sort((a, b) => b.date.localeCompare(a.date)).map(event => {
    const cow = data.cows.find(item => item.id === event.cowId);
    return `<li><button type="button" class="row" ${includeCow ? `data-cow="${cow.id}"` : `data-event="${h(event.id)}"`}>
      <span class="row-icon">${icon(typeIcons[event.type])}</span><span class="row-text"><strong>${labels[event.type]}</strong>
      <small>${includeCow ? cowLabel(cow) : h(resultText(event.result) || '記録を編集')}</small></span>
      <time class="record-date" datetime="${event.date}">${shortDate(event.date)}</time>${icon('chevron')}</button></li>`;
  }).join('')}</ul>`;
}

function heading(title, description, actions = '') {
  return `<div class="heading"><div><h1>${title}</h1>${description ? `<p>${description}</p>` : ''}</div>${actions}</div>`;
}

function home() {
  const cows = summaries();
  const end = addDays(today(), 14);
  const alerts = allAlerts(cows);
  const upcoming = alerts.filter(item => item.date <= end).slice(0, 4);
  const recent = [...data.events].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
  return `${heading('ホーム', '牛の記録と今日からの予定', button('new-cow', '牛を登録', 'plus', 'secondary home-register'))}
    <section class="hero"><div class="hero-content">
      <div class="hero-label">${icon('activity')} 毎日の記録</div>
      <h2>発情を記録する</h2><p>牛番号を選んで、発情日を保存。</p>
      ${button('heat', '発情を記録', 'plus', 'hero-button')}
    </div></section>
    <div class="metrics">
      ${metric({ target: 'breeding', name: 'activity', title: '授精候補', value: cows.filter(cow => cow.eligible).length, info: '検診後に発情を確認', tone: 'mint' })}
      ${metric({ target: 'breeding', name: 'clipboard', title: '繁殖検診', value: new Set(alerts.filter(alert => alert.label === '繁殖検診' && alert.date <= today()).map(alert => alert.cow.id)).size, info: '今日までの検診対象', tone: 'sand' })}
      ${metric({ target: 'calving', name: 'calendar', title: '分娩間近', value: cows.filter(cow => cow.due && cow.due >= today() && cow.due <= end).length, info: '今日から2週間以内', tone: 'lavender' })}
    </div>
    <div class="panels">
      ${section('直近の予定', upcoming.length ? alertsList(upcoming) :
        empty('calendar', '直近の予定はありません', '授精日や分娩日を記録すると、予定が表示されます。'), btnView('calving', '分娩管理'))}
      ${section('最近の記録', recent.length ? recordList(recent, true) :
        empty('clipboard', 'まだ記録がありません', '牛を登録して、発情や授精を記録できます。'), btnView('cows', '牛一覧'))}
    </div>`;
}

function cowRows(cows, candidate = false) {
  return `<ul class="rows">${cows.map(cow => `<li><button class="row cow-row" type="button" data-cow="${cow.id}">
    <span class="row-icon">${icon('cow')}</span><span class="row-text"><strong>${cowLabel(cow)}</strong>
    <small>${candidate ? `発情日 ${dateLabel(cowSummary(data, cow).history.findLast(event => event.type === 'heat')?.date)}` : cow.id}</small></span>
    ${candidate ? '<span class="status today">授精候補</span>' : ''}${icon('chevron')}</button></li>`).join('')}</ul>`;
}

function management(kind) {
  const cows = summaries();
  const breeding = kind === 'breeding';
  const selected = allAlerts(cows).filter(item => item.kind === kind);
  const eligible = cows.filter(cow => cow.eligible).map(cow => cow.cow);
  const actions = breeding
    ? `<div class="inline-actions">${button('heat', '発情を記録', 'plus', 'secondary')}${button('service', '授精を記録', 'plus')}${button('check', '繁殖検診を記録', 'plus', 'secondary')}</div>`
    : button('calving', '分娩を記録', 'plus');
  return `${heading(views[kind][0], breeding ? '授精候補・繁殖検診・次回発情を確認' : '乾乳と分娩の予定を確認', actions)}
    <div class="panel-stack">
      ${breeding ? section('授精候補', eligible.length ? cowRows(eligible, true) :
        empty('activity', '授精候補の牛はいません', '検診で「次の発情で授精」を選び、発情を記録すると表示されます。')) : ''}
      ${section(breeding ? '繁殖の予定' : '乾乳・分娩の予定',
        selected.length ? alertsList(selected) : empty('calendar', '予定はありません',
          breeding ? '分娩または授精を記録すると、次の予定が表示されます。' : '授精を記録すると、分娩の目安と乾乳予定が表示されます。'))}
    </div>`;
}

function cowsPage() {
  return `${heading('牛一覧', '牛番号で検索して、記録や予定を確認', button('new-cow', '牛を登録', 'plus'))}
    <section class="panel search-panel">
      <label class="search">${icon('search')}<input id="cow-search" type="search" autocomplete="off" inputmode="numeric" value="${h(cowSearch)}" placeholder="牛番号・自家番号で検索" aria-label="牛番号・自家番号で検索"></label>
      <div id="cow-list">${cowSearchResults()}</div>
    </section>`;
}

function cowSearchResults() {
  const filtered = cowList().filter(cow => matchesCow(cow, cowSearch));
  if (filtered.length) return cowRows(filtered);
  return data.cows.length ? empty('search', '該当する牛が見つかりません') :
    empty('cow', 'まだ牛が登録されていません', '10桁の個体識別番号と3桁の自家番号を使います。', button('new-cow', '最初の牛を登録', 'plus', 'secondary'));
}

function dataPage() {
  const sample = dataset === 'sample';
  return `${heading('データ・設定', 'バックアップ、Excel出力、iPhoneへの追加')}
    <div class="panel-stack">
      ${section('データの出力・取り込み', `<div class="panel-body"><p>記録はこの端末に保存されます。バックアップをファイルとして保管し、機種変更や別端末への受け渡しに使えます。</p>
        <div class="inline-actions">${button('excel', 'Excelを保存', 'download')}${button('backup', 'バックアップを保存', 'download', 'secondary')}${button('import', 'バックアップを取り込む', 'upload', 'secondary')}</div>
        <input id="backup-file" type="file" accept=".json,application/json" hidden>
      </div>`)}
      ${section('発情周期', `<form class="panel-body settings-form" id="cycle-form">
        <label for="cycle-days">授精から次の発情までの目安（日）</label>
        <div class="inline-actions"><input id="cycle-days" name="cycleDays" type="number" min="14" max="35" value="${data.cycleDays}" required>
        <button class="button primary" type="submit">保存</button></div><small>初期値は21日です。予定日は入力された日数で計算されます。</small>
      </form>`)}
      ${section('iPhoneに追加', '<div class="panel-body"><p>Safariでこのページを開き、共有メニューから「ホーム画面に追加」を選びます。</p><p>追加後に一度、通信できる状態でアプリを開くと、次回からオフラインで使えます。</p><p id="offline-state">' +
        (offlineReady ? 'オフラインで利用できます。' : '現在の画面でオフライン用の読み込みを確認中です。') + '</p></div>')}
      ${section('サンプルデータ', `<div class="panel-body"><p>架空の牛と記録で使い方を試せます。実際の記録とは別に保存されます。</p>
        ${button('sample', sample ? '実際の記録に戻る' : 'サンプルを開く', sample ? 'home' : 'cow', 'secondary')}</div>`)}
    </div>`;
}

function render() {
  renderNav();
  dayChip();
  if (loadingError) {
    page.innerHTML = empty('clipboard', '端末内の保存領域を開けませんでした', 'Safariの設定や空き容量を確認して、ページを開き直してください。');
    return;
  }
  if (!ready) return;
  const screen = { home, breeding: () => management('breeding'), calving: () => management('calving'), cows: cowsPage, data: dataPage }[view]();
  page.innerHTML = (dataset === 'sample'
    ? `<div class="sample-bar">${icon('cow')}<span>サンプルデータを表示中</span>${button('sample', '実際の記録に戻る', '', 'secondary')}</div>` : '') + screen;
}

function navigate(focus = true) {
  const next = location.hash.slice(1);
  view = Object.hasOwn(views, next) ? next : 'home';
  render();
  if (focus) {
    window.scrollTo(0, 0);
    document.querySelector('main').focus({ preventScroll: true });
  }
}

function openDialog(title, body) {
  dialog.innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${title}</h2>
    <button class="icon-button" type="button" data-action="close" aria-label="閉じる">${icon('close')}</button></div><div class="dialog-body">${body}</div>`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  dialog.querySelector('[data-action="close"]').focus({ preventScroll: true });
}

function details(id) {
  const cow = data.cows.find(item => item.id === id);
  if (!cow) return;
  const summary = cowSummary(data, cow);
  selectedCow = cow.id;
  openDialog(cowLabel(cow), `<div class="detail-top"><p class="detail-id">個体識別番号 ${cow.id}</p>
    ${button('edit-cow', '登録内容を編集', '', 'secondary')}</div>
    <dl class="detail-grid"><div><dt>産歴</dt><dd>${summary.parity}回</dd></div>
    <div><dt>生年月日</dt><dd>${dateLabel(cow.birth)}</dd></div><div><dt>直近の分娩</dt><dd>${dateLabel(summary.lastCalving)}</dd></div>
    <div><dt>分娩予定日${summary.due && !summary.positive ? 'の目安' : ''}</dt><dd>${dateLabel(summary.due)}</dd></div></dl>
    ${summary.eligible ? '<p class="callout">繁殖検診後の発情を確認した授精候補です。</p>' : ''}
    <div class="record-actions">${Object.entries(labels).map(([type, label]) =>
      button(type, label + 'を記録', typeIcons[type], type === 'heat' ? 'primary' : 'secondary')).join('')}</div>
    <h3>今後の予定</h3>${summary.alerts.length ? alertsList([...summary.alerts].sort((a, b) => a.date.localeCompare(b.date))) :
      '<p class="muted">表示する予定はありません。</p>'}
    <h3>記録履歴</h3>${summary.history.length ? recordList(summary.history, false) : '<p class="muted">記録はありません。</p>'}`);
}

function cowForm(cow = null, next = '') {
  const parityLabel = cow ? '登録時点の産歴（今回以降の分娩記録は自動加算）' : '産歴（これまでの分娩回数）';
  openDialog(cow ? '牛の登録内容を編集' : '牛を登録', `<form id="cow-form" data-id="${cow?.id ?? ''}" data-next="${next}" class="form">
    <label>10桁の個体識別番号<input name="id" inputmode="numeric" autocomplete="off" required ${cow ? 'readonly' : ''}
      placeholder="例 0123456789" value="${cow?.id ?? ''}"></label>
    <label>3桁の自家番号<input name="farmId" inputmode="numeric" autocomplete="off" required
      placeholder="例 007" value="${cow?.farmId ?? ''}"></label>
    <label>${parityLabel}<input name="parity" inputmode="numeric" required value="${cow?.parity ?? 0}"></label>
    <label>生年月日 <span class="muted">任意</span><input name="birth" autocomplete="off" placeholder="例 24-9-6"
      value="${looseDate(cow?.birth)}"></label>
    <label>登録時点で直近の分娩日 <span class="muted">任意</span><input name="lastCalving" autocomplete="off" placeholder="例 24 5 12"
      value="${looseDate(cow?.lastCalving)}"></label>
    <p class="form-error" role="alert" hidden></p>
    <button class="button primary save" type="submit">${cow ? '変更を保存' : '牛を登録'}</button></form>`);
}

function cowOptions(query, chosen) {
  const filtered = cowList().filter(cow => matchesCow(cow, query));
  if (!filtered.length) return '<p class="muted">該当する牛がいません。</p>';
  return filtered.map(cow => `<label class="cow-option"><input type="radio" name="cowId" required value="${cow.id}" ${cow.id === chosen ? 'checked' : ''}>
    <span><strong>${cowLabel(cow)}</strong><small>${cow.id}</small></span></label>`).join('');
}

function recordForm(type, chosen = '', previous = null) {
  if (!data.cows.length) {
    openDialog(`${labels[type]}を記録`, empty('cow', '先に牛を登録してください', '登録が終わると、この記録に戻ります。',
      button('new-cow-' + type, '牛を登録', 'plus')));
    return;
  }
  const fixed = data.cows.find(cow => cow.id === chosen);
  const results = type === 'check' ? [['ready', '次の発情で授精'], ['hold', '見送り']]
    : type === 'pregnancy' ? [['yes', '妊娠を確認'], ['no', '妊娠を確認できず']] : [];
  openDialog(`${labels[type]}${previous ? 'の記録を編集' : 'を記録'}`, `<form id="record-form" class="form" data-type="${type}" data-id="${h(previous?.id ?? '')}">
    ${fixed ? `<div class="fixed-cow">${icon('cow')}<strong>${cowLabel(fixed)}</strong></div><input type="hidden" name="cowId" value="${fixed.id}">` :
      `<label>牛番号 <input id="record-search" type="search" inputmode="numeric" autocomplete="off" placeholder="番号で検索"></label>
       <div id="cow-options" class="cow-options" role="group" aria-label="牛を選ぶ">${cowOptions('', '')}</div>`}
    <label>日付<input name="date" type="text" autocomplete="off" required placeholder="例 24-9-6 / 24 5 12"
      value="${looseDate(previous?.date || today())}"></label>
    ${results.length ? `<fieldset><legend>結果</legend>${results.map(([value, label]) =>
      `<label class="radio-option"><input type="radio" name="result" value="${value}" required ${previous?.result === value ? 'checked' : ''}>${label}</label>`).join('')}</fieldset>` : ''}
    <p class="form-error" role="alert" hidden></p>
    <label class="warning-confirm" hidden><input type="checkbox" name="confirmed"><span></span></label>
    <button type="submit" class="button primary save">保存</button>
    ${previous ? button('delete-event', 'この記録を削除', '', 'danger') : ''}</form>`);
}

function sampleData() {
  const now = today();
  const initial = freshData();
  initial.cows = [
    { id: '0000001234', farmId: '007', parity: 2, birth: addDays(now, -1600), lastCalving: addDays(now, -68) },
    { id: '0000005682', farmId: '014', parity: 3, birth: addDays(now, -1870), lastCalving: addDays(now, -350) },
    { id: '0000009016', farmId: '021', parity: 1, birth: addDays(now, -1050), lastCalving: addDays(now, -60) },
  ];
  initial.events = [
    ['0000001234', 'check', -6, 'ready'], ['0000001234', 'heat', 0, ''],
    ['0000005682', 'service', -287, ''], ['0000005682', 'pregnancy', -247, 'yes'],
  ].map(([cowId, type, days, result]) => ({ id: crypto.randomUUID(), cowId, type, date: addDays(now, days), result }));
  return initial;
}


async function save(update) {
  data = await updateData(dataset, update);
  channel?.postMessage(dataset);
  render();
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

async function switchSample() {
  const next = dataset === 'sample' ? 'farm' : 'sample';
  data = await readData(next);
  if (next === 'sample' && !data.cows.length) {
    data = await updateData(next, current => current.cows.length ? current : sampleData());
  }
  dataset = next;
  cowSearch = '';
  selectedCow = undefined;
  location.hash = next === 'sample' ? 'home' : 'data';
  navigate(false);
}

function ensurePregnancyRecords(state, cowId) {
  for (const event of state.events.filter(item => item.type === 'pregnancy' && item.cowId === cowId)) {
    validateEvent(event, state, event);
  }
}

async function action(name) {
  if (name === 'close') {
    dialog.close();
    return;
  }
  if (name === 'sample') return switchSample();
  if (name === 'new-cow') return cowForm();
  if (name.startsWith('new-cow-')) return cowForm(null, name.slice(8));
  if (name === 'edit-cow') return cowForm(data.cows.find(cow => cow.id === selectedCow));
  if (Object.hasOwn(labels, name)) return recordForm(name, dialog.open ? selectedCow : '');
  if (name === 'excel') return download(excelWorkbook(data), `牛舎ノート-${today()}.xlsx`);
  if (name === 'backup') return download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `牛舎ノート-${today()}.json`);
  if (name === 'import') return document.querySelector('#backup-file').click();
  if (name === 'delete-event') {
    const eventId = dialog.querySelector('form').dataset.id;
    const event = data.events.find(item => item.id === eventId);
    if (!event) return;
    openDialog('記録を削除しますか？', `<form id="delete-form" class="form" data-id="${h(eventId)}">
      <p>${dateLabel(event.date)}の${labels[event.type]}記録を削除します。</p>
      <p class="form-error" role="alert" hidden></p>
      <button class="button danger save" type="submit">削除する</button>${button('close', 'キャンセル', '', 'secondary')}</form>`);
  }
}

document.addEventListener('click', async event => {
  const control = event.target.closest('[data-view], [data-action], [data-cow], [data-event]');
  if (!control || !ready) return;
  const { view: next, action: name, cow, event: eventId } = control.dataset;
  try {
    if (next) location.hash = next;
    else if (cow) details(cow);
    else if (eventId) {
      const previous = data.events.find(item => item.id === eventId);
      if (previous) recordForm(previous.type, previous.cowId, previous);
    } else await action(name);
  } catch (error) {
    notify(error.message || '操作を完了できませんでした。');
  }
});

dialog.addEventListener('close', () => {
  selectedCow = undefined;
});

document.addEventListener('input', event => {
  const field = event.target;
  if (field.id === 'cow-search') {
    cowSearch = field.value;
    document.querySelector('#cow-list').innerHTML = cowSearchResults();
  }
  if (field.id === 'record-search') {
    const chosen = dialog.querySelector('[name="cowId"]:checked')?.value;
    dialog.querySelector('#cow-options').innerHTML = cowOptions(field.value, chosen);
  }
  const form = field.closest('#record-form');
  const warning = form?.querySelector('.warning-confirm');
  if (warning && field.name !== 'confirmed' && !warning.hidden) {
    warning.hidden = true;
    warning.querySelector('input').checked = false;
  }
});

document.addEventListener('submit', async event => {
  const form = event.target;
  const formId = form.getAttribute('id');
  if (!['cow-form', 'record-form', 'delete-form', 'cycle-form'].includes(formId)) return;
  event.preventDefault();
  const values = Object.fromEntries(new FormData(form));
  const errorBox = form.querySelector('.form-error');
  const submit = form.querySelector('[type="submit"]');
  if (errorBox) errorBox.hidden = true;
  submit.disabled = true;
  try {
    if (formId === 'cow-form') {
      const id = values.id.normalize('NFKC').trim();
      await save(state => {
        const existing = state.cows.find(cow => cow.id === form.dataset.id);
        if (form.dataset.id && !existing) throw Error('登録内容が変更されました。開き直してください。');
        const cow = validateCow(values, state, existing);
        if (existing) state.cows[state.cows.indexOf(existing)] = cow;
        else state.cows.push(cow);
        return state;
      });
      notify(form.dataset.id ? '登録内容を保存しました。' : '牛を登録しました。');
      if (form.dataset.next) recordForm(form.dataset.next, id);
      else details(id);
    }
    if (formId === 'record-form') {
      const { type, id } = form.dataset;
      const current = data.events.find(item => item.id === id);
      const fields = { ...values, type };
      const result = validateEvent(fields, data, current);
      const warning = form.querySelector('.warning-confirm');
      if (result.warnings.length && !values.confirmed) {
        warning.hidden = false;
        warning.querySelector('span').textContent = result.warnings.join(' ') + ' 確認して保存する';
        warning.querySelector('input').focus();
        return;
      }
      await save(state => {
        const existing = state.events.find(item => item.id === id);
        if (id && !existing) throw Error('この記録は別の画面で変更されました。');
        const { warnings, ...record } = validateEvent(fields, state, existing);
        if (warnings.length && !values.confirmed) throw Error('日付をもう一度確認してください。');
        if (existing) Object.assign(existing, record);
        else state.events.push({ ...record, id: crypto.randomUUID() });
        if (type === 'service' || type === 'calving') ensurePregnancyRecords(state, record.cowId);
        return state;
      });
      notify(`${labels[type]}の記録を保存しました。`);
      if (id || selectedCow) details(result.cowId);
      else dialog.close();
    }
    if (formId === 'delete-form') {
      let cowId;
      await save(state => {
        const existing = state.events.find(item => item.id === form.dataset.id);
        if (!existing) throw Error('この記録はすでに削除されています。');
        cowId = existing.cowId;
        state.events = state.events.filter(item => item.id !== existing.id);
        if (existing.type === 'service' || existing.type === 'calving') ensurePregnancyRecords(state, cowId);
        return state;
      });
      details(cowId);
      notify('記録を削除しました。');
    }
    if (formId === 'cycle-form') {
      await save(state => {
        state.cycleDays = Number(values.cycleDays);
        return state;
      });
      notify('発情周期を保存しました。');
    }
  } catch (error) {
    if (errorBox) {
      errorBox.textContent = error.message || '保存できませんでした。';
      errorBox.hidden = false;
    } else notify(error.message || '保存できませんでした。');
  } finally {
    submit.disabled = false;
  }
});

document.addEventListener('change', async event => {
  if (event.target.id !== 'backup-file') return;
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const incoming = JSON.parse(await file.text());
    await save(state => {
      const updated = mergeBackup(state, incoming);
      for (const cow of updated.cows) ensurePregnancyRecords(updated, cow.id);
      return updated;
    });
    notify('バックアップを取り込みました。');
  } catch (error) {
    notify(error instanceof SyntaxError ? 'バックアップファイルを読み取れませんでした。' : error.message);
  } finally {
    event.target.value = '';
  }
});

window.addEventListener('hashchange', () => navigate());
channel?.addEventListener('message', async event => {
  if (event.data !== dataset) return;
  try {
    data = await readData(dataset);
    render();
  } catch {
    notify('端末内の記録を読み込めませんでした。');
  }
});

function refreshDay() {
  if (currentDay === today()) return;
  currentDay = today();
  render();
}
document.addEventListener('visibilitychange', refreshDay);
setInterval(refreshDay, 60_000);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready).then(() => {
    offlineReady = true;
    const status = document.querySelector('#offline-state');
    if (status) status.textContent = 'オフラインで利用できます。';
  }).catch(() => {
    document.querySelector('#storage-label').textContent = 'オフライン準備に失敗';
    const status = document.querySelector('#offline-state');
    if (status) status.textContent = 'オフラインの準備ができませんでした。通信を確認して開き直してください。';
  });
}

try {
  data = await readData(dataset);
  ready = true;
} catch (error) {
  loadingError = error;
}
navigate(false);
