import { cowSummary, labels, resultText, today } from './domain.mjs';

const encode = value => new TextEncoder().encode(value);
const xml = value => String(value ?? '').replace(/[&<>"']/g, letter =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[letter]);
const prolog = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const sheetNamespace = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const partNamespace = 'http://schemas.openxmlformats.org/package/2006/relationships';
const relationshipNamespace = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const relationship = (id, type, target) => '<Relationship Id="rId' + id + '" Type="' +
  relationshipNamespace + '/' + type + '" Target="' + target + '"/>';
const relationships = body => prolog + '<Relationships xmlns="' + partNamespace + '">' + body + '</Relationships>';

const crcTable = Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc32(bytes) {
  let result = -1;
  for (const byte of bytes) result = crcTable[(result ^ byte) & 0xFF] ^ (result >>> 8);
  return (result ^ -1) >>> 0;
}

function zip(files) {
  const local = [];
  const central = [];
  let offset = 0;
  let centralLength = 0;
  for (const [name, content] of Object.entries(files)) {
    const path = encode(name);
    const body = encode(content);
    const checksum = crc32(body);
    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034B50, true);
    header.setUint16(4, 20, true);
    header.setUint16(12, 33, true);
    header.setUint32(14, checksum, true);
    header.setUint32(18, body.length, true);
    header.setUint32(22, body.length, true);
    header.setUint16(26, path.length, true);
    local.push(header.buffer, path, body);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014B50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(14, 33, true);
    entry.setUint32(16, checksum, true);
    entry.setUint32(20, body.length, true);
    entry.setUint32(24, body.length, true);
    entry.setUint16(28, path.length, true);
    entry.setUint32(42, offset, true);
    central.push(entry.buffer, path);
    centralLength += 46 + path.length;
    offset += 30 + path.length + body.length;
  }
  const footer = new DataView(new ArrayBuffer(22));
  footer.setUint32(0, 0x06054B50, true);
  footer.setUint16(8, Object.keys(files).length, true);
  footer.setUint16(10, Object.keys(files).length, true);
  footer.setUint32(12, centralLength, true);
  footer.setUint32(16, offset, true);
  return new Blob([...local, ...central, footer.buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

function worksheet(rows) {
  const table = rows.map((row, i) => '<row r="' + (i + 1) + '">' +
    row.map((value, col) => {
      const reference = String.fromCharCode(65 + col) + (i + 1);
      return typeof value === 'number'
        ? '<c r="' + reference + '" t="n"><v>' + value + '</v></c>'
        : '<c r="' + reference + '" t="inlineStr"><is><t>' + xml(value) + '</t></is></c>';
    }).join('') + '</row>').join('');
  return prolog + '<worksheet xmlns="' + sheetNamespace + '"><sheetData>' + table + '</sheetData></worksheet>';
}

export function excelWorkbook(data, asOf = today()) {
  const cows = [['個体識別番号', '自家番号', '生年月日', '産歴', '直近分娩日', '分娩予定日', '妊娠確認', '授精候補']];
  const records = [['個体識別番号', '自家番号', '日付', '種類', '結果']];
  const alerts = [['個体識別番号', '自家番号', '予定日', '通知内容', '備考']];
  const cowById = new Map(data.cows.map(cow => [cow.id, cow]));
  for (const cow of data.cows) {
    const summary = cowSummary(data, cow, asOf);
    cows.push([cow.id, cow.farmId, cow.birth, summary.parity, summary.lastCalving, summary.due,
      summary.positive ? '確認済み' : '', summary.eligible ? '候補' : '']);
    for (const item of summary.alerts) alerts.push([cow.id, cow.farmId, item.date, item.label, item.estimated ? '妊娠未確認の目安' : '']);
  }
  for (const event of [...data.events].sort((a, b) => b.date.localeCompare(a.date))) {
    records.push([event.cowId, cowById.get(event.cowId)?.farmId, event.date, labels[event.type], resultText(event.result)]);
  }
  const sheets = Object.entries({ 牛一覧: cows, 記録: records, 予定: alerts });
  const files = {
    '[Content_Types].xml': prolog + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      sheets.map((_, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) +
        '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') + '</Types>',
    '_rels/.rels': relationships(relationship(1, 'officeDocument', 'xl/workbook.xml')),
    'xl/workbook.xml': prolog + '<workbook xmlns="' + sheetNamespace + '" xmlns:r="' + relationshipNamespace +
      '"><sheets>' + sheets.map(([name], i) => '<sheet name="' + xml(name) + '" sheetId="' + (i + 1) +
        '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets></workbook>',
    'xl/_rels/workbook.xml.rels': relationships(sheets.map((_, i) =>
      relationship(i + 1, 'worksheet', 'worksheets/sheet' + (i + 1) + '.xml')).join('')),
  };
  sheets.forEach(([, rows], i) => { files['xl/worksheets/sheet' + (i + 1) + '.xml'] = worksheet(rows); });
  return zip(files);
}
