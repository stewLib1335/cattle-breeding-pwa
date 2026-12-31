export const labels = {
  heat: '発情', service: '授精', check: '繁殖検診', pregnancy: '妊娠確認', calving: '分娩',
};

export const freshData = () => ({ version: 1, cycleDays: 21, cows: [], events: [] });
const digits = value => String(value).normalize('NFKC').trim();
const dateString = date => date.toISOString().slice(0, 10);

export function today() {
  const date = new Date();
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((number, index) => String(number).padStart(index ? 2 : 4, '0')).join('-');
}

export function parseDate(value) {
  const match = /^(\d{2}|\d{4})[-/.\s]+(\d{1,2})[-/.\s]+(\d{1,2})$/.exec(digits(value));
  if (!match) return null;
  const year = match[1].length === 2 ? '20' + match[1] : match[1];
  const iso = [year, ...match.slice(2).map(part => part.padStart(2, '0'))].join('-');
  const date = new Date(iso + 'T00:00:00Z');
  return Number(year) >= 1900 && Number.isFinite(date.valueOf()) && dateString(date) === iso ? iso : null;
}

export function addDays(iso, days) {
  const date = new Date(iso + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + days);
  return dateString(date);
}

export function daysBetween(first, second) {
  return Math.round((Date.parse(second) - Date.parse(first)) / 86_400_000);
}

export function cowLabel(cow) {
  return `牛番号 ${cow.id.slice(-4)}（${cow.farmId}）`;
}

const eventOrder = { calving: 0, check: 1, heat: 2, service: 3, pregnancy: 4 };
function ordered(events) {
  return [...events].sort((a, b) => a.date.localeCompare(b.date) || eventOrder[a.type] - eventOrder[b.type]);
}

export function cowSummary(data, cow, asOf = today()) {
  const history = ordered(data.events.filter(event => event.cowId === cow.id && event.date <= asOf));
  const calvings = history.filter(event => event.type === 'calving');
  const lastCalving = calvings.at(-1)?.date ?? cow.lastCalving;
  const earliest = cow.lastCalving || cow.birth || '1900-01-01';
  const active = history.filter(event => lastCalving ? event.date >= lastCalving : event.date >= earliest);
  const last = type => active.findLast(event => event.type === type);
  const check = last('check');
  const heat = last('heat');
  const service = last('service');
  const pregnancy = active.findLast(event => event.type === 'pregnancy' && service && event.date >= service.date);
  const positive = pregnancy?.result === 'yes';
  const due = service && pregnancy?.result !== 'no' ? addDays(service.date, 290) : null;
  const eligible = Boolean(!positive && check?.result === 'ready' && heat && heat.date >= check.date &&
    (!service || heat.date > service.date));

  const alerts = [];
  const alert = (kind, label, date, estimated = false) => alerts.push({ kind, label, date, estimated, cow });
  if (lastCalving && !check) alert('breeding', '繁殖検診', addDays(lastCalving, 60));
  if (service && !pregnancy && (!heat || heat.date <= service.date)) {
    alert('breeding', '次回発情の目安', addDays(service.date, data.cycleDays));
  }
  if (due) {
    alert('calving', '乾乳開始', addDays(due, -60), !positive);
    alert('calving', '乾乳後期', addDays(due, -20), !positive);
    alert('calving', '分娩2週間前', addDays(due, -14), !positive);
    alert('calving', '分娩3日前', addDays(due, -3), !positive);
    alert('calving', '分娩予定日', due, !positive);
  }
  return { history, lastCalving, parity: cow.parity + calvings.length, eligible, due, positive, alerts };
}

export function validateCow(values, data, original) {
  const id = digits(values.id);
  const farmId = digits(values.farmId);
  const parityText = digits(values.parity);
  const birth = String(values.birth).trim() ? parseDate(values.birth) : null;
  const lastCalving = String(values.lastCalving).trim() ? parseDate(values.lastCalving) : null;
  if (!/^\d{10}$/.test(id)) throw Error('個体識別番号を数字10桁で入力してください。');
  if (!/^\d{3}$/.test(farmId)) throw Error('自家番号を数字3桁で入力してください。');
  if (!/^\d{1,2}$/.test(parityText)) throw Error('産歴を0〜99の整数で入力してください。');
  const parity = Number(parityText);
  if (data.cows.some(cow => cow.id === id && cow.id !== original?.id)) throw Error('この個体識別番号は登録済みです。');
  if (String(values.birth).trim() && (!birth || birth > today())) throw Error('生年月日には今日以前の有効な日付を入力してください。');
  if (String(values.lastCalving).trim() && (!lastCalving || lastCalving > today())) throw Error('直近の分娩日には今日以前の有効な日付を入力してください。');
  if (lastCalving && parity === 0) throw Error('直近の分娩日を入力する場合、産歴は1以上にしてください。');
  if (birth && lastCalving && birth >= lastCalving) throw Error('分娩日は生年月日より後の日付にしてください。');
  const records = original ? data.events.filter(event => event.cowId === original.id) : [];
  if (records.some(event => (birth && event.date < birth) ||
    (lastCalving && (event.date < lastCalving || (event.date === lastCalving && event.type === 'calving'))))) {
    throw Error('この日付は保存済みの記録と重なります。先に記録の日付を確認してください。');
  }
  return { id, farmId, parity, birth, lastCalving };
}

export function validateEvent(values, data, original) {
  const { cowId, type } = values;
  const cow = data.cows.find(item => item.id === cowId);
  const date = parseDate(values.date);
  const result = values.result || '';
  if (!cow || !Object.hasOwn(labels, type)) throw Error('牛と記録の種類を選んでください。');
  if (!date || date > today()) throw Error('今日以前の有効な日付を入力してください。');
  if (cow.birth && date < cow.birth) throw Error('生年月日より前の日付は保存できません。');
  if (cow.lastCalving && (date < cow.lastCalving || (type === 'calving' && date === cow.lastCalving))) {
    throw Error('登録時の直近分娩日を確認してください。');
  }
  const events = data.events.filter(event => event.cowId === cowId && event.id !== original?.id);
  if (events.some(event => event.date === date && event.type === type)) throw Error('同じ牛の同じ日に、この種類の記録がすでにあります。');
  if (type === 'check' && !['ready', 'hold'].includes(result)) throw Error('繁殖検診の結果を選択してください。');
  if (type === 'pregnancy' && !['yes', 'no'].includes(result)) throw Error('妊娠確認の結果を選択してください。');
  const previous = ordered(events.filter(event => event.date <= date));
  const lastCalving = previous.findLast(event => event.type === 'calving')?.date || cow.lastCalving;
  const service = previous.findLast(event => event.type === 'service' && (!lastCalving || event.date >= lastCalving));
  if (type === 'pregnancy' && (!service || service.date >= date)) throw Error('妊娠確認より前の授精記録を入力してください。');

  const warnings = [];
  if (type === 'service' && cow.birth && daysBetween(cow.birth, date) < 365) {
    warnings.push('生後12か月未満の授精日です。生年月日と授精日を確認してください。');
  }
  if (type === 'calving' && service && daysBetween(service.date, date) < 250) {
    warnings.push('直近の授精から250日未満です。授精日と分娩日を確認してください。');
  }
  return { cowId, type, date, result, warnings };
}

export const resultText = result => ({
  ready: '次の発情で授精', hold: '見送り', yes: '妊娠を確認', no: '妊娠を確認できず',
})[result] || '';
