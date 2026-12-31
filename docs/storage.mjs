import { freshData, validateCow, validateEvent, cowLabel } from './domain.mjs';

const database = new Promise((resolve, reject) => {
  const request = indexedDB.open('cattle-breeding-pwa', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('datasets');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
  request.onblocked = () => reject(Error('別の画面を閉じてから再度お試しください。'));
});

export async function readData(key) {
  const db = await database;
  return new Promise((resolve, reject) => {
    const request = db.transaction('datasets').objectStore('datasets').get(key);
    request.onsuccess = () => resolve(request.result ?? freshData());
    request.onerror = () => reject(request.error);
  });
}

export async function updateData(key, update) {
  const db = await database;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('datasets', 'readwrite');
    const store = tx.objectStore('datasets');
    const request = store.get(key);
    let updated;
    let failure;
    request.onsuccess = () => {
      try {
        updated = update(request.result ?? freshData());
        store.put(updated, key);
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
    tx.oncomplete = () => resolve(updated);
    tx.onabort = () => reject(failure || tx.error || Error('保存できませんでした。'));
  });
}

export function mergeBackup(current, backup) {
  if (backup?.version !== 1 || !Array.isArray(backup.cows) || !Array.isArray(backup.events) ||
      !Number.isInteger(backup.cycleDays) || backup.cycleDays < 14 || backup.cycleDays > 35) {
    throw Error('このアプリで作成したバックアップを選んでください。');
  }
  const incoming = freshData();
  for (const item of backup.cows) {
    const cow = validateCow({ ...item, birth: item?.birth ?? '', lastCalving: item?.lastCalving ?? '' }, incoming);
    incoming.cows.push(cow);
  }
  const sorted = [...backup.events].sort((a, b) => String(a?.date).localeCompare(String(b?.date)));
  for (const item of sorted) {
    const { warnings, ...fields } = validateEvent(item ?? {}, incoming);
    incoming.events.push({ ...fields, id: crypto.randomUUID() });
  }

  for (const cow of incoming.cows) {
    const old = current.cows.find(item => item.id === cow.id);
    if (!old) current.cows.push(cow);
    else if (Object.keys(cow).some(key => cow[key] !== old[key])) {
      throw Error(`${cowLabel(cow)}の登録内容が端末とファイルで異なります。内容を確認してください。`);
    }
  }
  for (const event of incoming.events) {
    const old = current.events.find(item => item.cowId === event.cowId && item.date === event.date && item.type === event.type);
    if (!old) current.events.push(event);
    else if (old.result !== event.result) throw Error('同じ牛・日付の記録に異なる結果があります。内容を確認してください。');
  }
  if (current.cows.length === incoming.cows.length && current.events.length === incoming.events.length) {
    const sameCowIds = current.cows.every(cow => incoming.cows.some(item => item.id === cow.id));
    if (sameCowIds) current.cycleDays = backup.cycleDays;
  }
  return current;
}
