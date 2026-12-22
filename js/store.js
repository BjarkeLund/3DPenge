// Local persistence. Entries/settings live in localStorage (small JSON);
// the uploaded Timeseddel template lives in IndexedDB (binary).

const KEY = '3dpenge.v1';

export const DEFAULT_SETTINGS = {
  auId: '',
  name: '',
  position: '',
  studentNo: '',
  study: '',
  shortTerm: '', // '', 'ja', 'nej'
  recipient: '',
  cc: '',
  mailBody: 'Hej\n\nHermed min timeseddel for {måned} ({timer} timer).\n\nVenlig hilsen\n{navn}',
  rounding: 0.25, // hours; 0 = no rounding
  quickActivities: ['Filamentskifte', 'Oprydning', 'Print', 'Vedligehold af printere'],
  quickHours: [1, 1.5, 2, 2.5, 3, 4],
};

function emptyState() {
  return {
    entries: [],
    exports: [],
    checkin: null, // { start: ISO string }
    settings: { ...DEFAULT_SETTINGS },
    lastBackup: null,
    lastChange: null,
  };
}

let state = load();
const listeners = new Set();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return emptyState();
    const s = JSON.parse(raw);
    const settings = { ...DEFAULT_SETTINGS, ...(s.settings || {}) };
    // v0.2: subject is fixed (name + month); old default body used {periode}.
    delete settings.mailSubject;
    if (settings.mailBody === 'Hej\n\nHermed min timeseddel for {periode} ({timer} timer).\n\nVenlig hilsen\n{navn}') {
      settings.mailBody = DEFAULT_SETTINGS.mailBody;
    }
    return { ...emptyState(), ...s, settings };
  } catch (e) {
    console.error('Kunne ikke læse data', e);
    return emptyState();
  }
}

export function getState() {
  return state;
}

export function update(fn, { dataChange = true } = {}) {
  fn(state);
  if (dataChange) state.lastChange = new Date().toISOString();
  localStorage.setItem(KEY, JSON.stringify(state));
  requestPersistence();
  listeners.forEach((l) => l(state));
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

let persistAsked = false;
function requestPersistence() {
  if (persistAsked || !navigator.storage?.persist) return;
  persistAsked = true;
  navigator.storage.persist().catch(() => {});
}

// ---------- Template PDF (IndexedDB) ----------

function db() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('3dpenge', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction('files', mode);
    const req = fn(t.objectStore('files'));
    t.oncomplete = () => { d.close(); resolve(req?.result); };
    t.onerror = () => { d.close(); reject(t.error); };
  });
}

/** @returns {Promise<{name:string, bytes:ArrayBuffer, addedAt:string}|undefined>} */
export function getTemplate() {
  return tx('readonly', (s) => s.get('timeseddel'));
}

export function saveTemplate(name, bytes) {
  return tx('readwrite', (s) => s.put({ name, bytes, addedAt: new Date().toISOString() }, 'timeseddel'));
}

export function deleteTemplate() {
  return tx('readwrite', (s) => s.delete('timeseddel'));
}

// ---------- Backup ----------

function toBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

function fromBase64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

export { toBase64 };

export async function makeBackup() {
  const tpl = await getTemplate();
  return {
    app: '3dpenge',
    version: 1,
    exportedAt: new Date().toISOString(),
    data: { entries: state.entries, exports: state.exports, checkin: state.checkin, settings: state.settings },
    template: tpl ? { name: tpl.name, base64: toBase64(tpl.bytes) } : null,
  };
}

export function parseBackup(text) {
  const b = JSON.parse(text);
  if (b?.app !== '3dpenge' || !b.data || !Array.isArray(b.data.entries)) {
    throw new Error('Filen er ikke en 3DPenge-backup.');
  }
  return b;
}

export async function restoreBackup(b) {
  if (b.template?.base64) await saveTemplate(b.template.name, fromBase64(b.template.base64));
  update((s) => {
    s.entries = b.data.entries || [];
    s.exports = b.data.exports || [];
    s.checkin = b.data.checkin || null;
    s.settings = { ...DEFAULT_SETTINGS, ...(b.data.settings || {}) };
    s.lastBackup = b.exportedAt || new Date().toISOString();
  }, { dataChange: false });
}
