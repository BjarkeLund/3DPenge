import { getState, update, subscribe, uid, getTemplate, saveTemplate, deleteTemplate, makeBackup, parseBackup, restoreBackup } from './store.js';
import { buildTimeseddel, validateTemplate, formatHours, formatDateDK, ROWS_PER_PAGE } from './timeseddel.js';
import { canShareFile, share, mailtoUrl, emlDraft } from './mail.js';

export const APP_VERSION = '0.3.0';

// ---------------------------------------------------------------- helpers
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const pad = (n) => String(n).padStart(2, '0');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function isoDate(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function addDays(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  return isoDate(new Date(y, m - 1, d + n));
}
function hhmm(d) {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function combine(dateIso, time) {
  const [y, m, d] = dateIso.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  return new Date(y, m - 1, d, h, mi);
}
const MONTHS = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];
const WEEKDAYS = ['søn', 'man', 'tir', 'ons', 'tor', 'fre', 'lør'];
function monthLabel(key) {
  const [y, m] = key.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}
function cap(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function dateParts(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return { wd: WEEKDAYS[dt.getDay()], day: `${d}. ${MONTHS[m - 1].slice(0, 3)}` };
}
function parseHours(str) {
  const s = String(str ?? '').trim().replace(',', '.');
  if (!s) return NaN;
  const hm = s.match(/^(\d{1,2}):(\d{2})$/); // "2:30"
  const h = hm ? Number(hm[1]) + Number(hm[2]) / 60 : Number(s);
  return Number.isFinite(h) && h > 0 && h <= 24 ? Math.round(h * 100) / 100 : NaN;
}
const fmtH = (h) => `${formatHours(h)} t`;
function fmtDuration(ms) {
  const min = Math.max(0, Math.round(ms / 60000));
  return `${Math.floor(min / 60)} t ${pad(min % 60)} min`;
}
function roundHours(h, step) {
  if (!step) return Math.round(h * 100) / 100;
  return Math.round(h / step) * step;
}
function daysSince(iso) {
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
}
const sum = (list) => list.reduce((s, e) => s + Number(e.hours), 0);
const byDateDesc = (a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || '');

let toastTimer;
function toast(msg, ms = 2800) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const isTouch = () => matchMedia('(pointer: coarse)').matches;

// ---------------------------------------------------------------- navigation
const VIEWS = ['home', 'history', 'export', 'settings'];
function showView(name) {
  if (!VIEWS.includes(name)) name = 'home';
  VIEWS.forEach((v) => ($(`#view-${v}`).hidden = v !== name));
  $$('.tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.goto === name));
  if (name === 'settings') fillSettingsForm();
  if (name === 'export') initSelection();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', () => showView(location.hash.slice(1)));
document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-goto]');
  if (go) {
    const v = go.dataset.goto;
    if (location.hash.slice(1) === v) showView(v);
    else location.hash = v;
  }
  const close = e.target.closest('[data-close]');
  if (close) close.closest('dialog').close();
  const act = e.target.closest('[data-action]');
  if (act) actions[act.dataset.action]?.();
});
// iOS does not shrink the page when the keyboard opens; it covers it. Track the
// keyboard height via visualViewport so sheets can sit above it, and keep the
// focused field visible.
if (window.visualViewport) {
  const vv = window.visualViewport;
  const syncKeyboard = () => {
    const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
    document.documentElement.style.setProperty('--kb', kb + 'px');
    document.documentElement.classList.toggle('kb-open', kb > 80);
  };
  vv.addEventListener('resize', syncKeyboard);
  vv.addEventListener('scroll', syncKeyboard);
}
document.addEventListener('focusin', (e) => {
  if (!e.target.matches('input, textarea, select') || !e.target.closest('dialog')) return;
  setTimeout(() => e.target.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 350);
});

// Tap on the backdrop closes a sheet.
$$('dialog').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));

const actions = {
  'quick-add': () => openEntry(),
  checkin: () => (getState().checkin ? openCheckout() : openCheckin()),
  checkout: () => openCheckout(),
  backup: () => doBackup(),
};

// ---------------------------------------------------------------- activity chips
function activityChips(container, textarea) {
  const s = getState();
  const quick = s.settings.quickActivities.filter(Boolean);
  const quickLower = new Set(quick.map((q) => q.toLowerCase()));
  const seen = new Set();
  const recent = [];
  for (const e of [...s.entries].sort(byDateDesc)) {
    const k = e.activity.trim().toLowerCase();
    if (!k || seen.has(k) || quickLower.has(k)) continue;
    seen.add(k);
    recent.push(e.activity.trim());
    if (recent.length >= 6) break;
  }
  container.innerHTML =
    quick.map((q) => `<button type="button" class="chip" data-text="${esc(q)}">${esc(q)}</button>`).join('') +
    recent.map((q) => `<button type="button" class="chip hist" title="Tidligere tekst" data-text="${esc(q)}" data-replace="1">↺ ${esc(q.length > 40 ? q.slice(0, 38) + '…' : q)}</button>`).join('');
  container.onclick = (e) => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    const text = chip.dataset.text;
    const cur = textarea.value.trim();
    if (chip.dataset.replace || !cur) textarea.value = text;
    else if (!cur.toLowerCase().includes(text.toLowerCase())) textarea.value = `${cur}, ${text.charAt(0).toLowerCase() + text.slice(1)}`;
    textarea.dispatchEvent(new Event('input'));
  };
}

function lengthHint(textarea, out) {
  const n = textarea.value.trim().length;
  out.textContent = n > 110 ? 'Meget lang tekst – den bliver lille og svær at læse i PDF\'en. Overvej at forkorte.'
    : n > 60 ? 'Lang tekst – skriften bliver gjort mindre i PDF\'en.' : '';
}

// ---------------------------------------------------------------- entry dialog
const dlgEntry = $('#dlg-entry');
const entryForm = $('#entry-form');
let editingId = null;

function openEntry(entry = null) {
  const s = getState();
  editingId = entry?.id ?? null;
  $('#entry-title').textContent = entry ? 'Redigér registrering' : 'Registrér tid';
  entryForm.date.value = entry?.date ?? isoDate();
  entryForm.hours.value = entry ? formatHours(entry.hours).replace(/,00$/, '') : '';
  entryForm.activity.value = entry?.activity ?? '';
  $('#entry-delete').hidden = !entry;
  const times = $('#entry-times');
  times.hidden = !(entry?.start && entry?.end);
  if (!times.hidden) {
    times.textContent = `Tjekket ind ${hhmm(new Date(entry.start))} – ud ${hhmm(new Date(entry.end))}` +
      (entry.submittedExportId ? ' · indsendt' : '');
  }
  $('#entry-hour-chips').innerHTML = s.settings.quickHours
    .map((h) => `<button type="button" class="chip" data-hours="${h}">${formatHours(h).replace(/,00$/, '').replace(/,50$/, ',5')}</button>`).join('');
  activityChips($('#entry-activity-chips'), entryForm.activity);
  syncEntryChips();
  lengthHint(entryForm.activity, $('#entry-length'));
  dlgEntry.showModal();
}

function syncEntryChips() {
  const h = parseHours(entryForm.hours.value);
  $$('#entry-hour-chips .chip').forEach((c) => c.classList.toggle('sel', Number(c.dataset.hours) === h));
  const today = isoDate();
  $$('#entry-date-chips .chip').forEach((c) => c.classList.toggle('sel', addDays(today, Number(c.dataset.day)) === entryForm.date.value));
}

$('#entry-hour-chips').addEventListener('click', (e) => {
  const c = e.target.closest('.chip');
  if (!c) return;
  entryForm.hours.value = formatHours(Number(c.dataset.hours)).replace(/,00$/, '');
  syncEntryChips();
});
$('#entry-date-chips').addEventListener('click', (e) => {
  const c = e.target.closest('.chip');
  if (!c) return;
  entryForm.date.value = addDays(isoDate(), Number(c.dataset.day));
  syncEntryChips();
});
entryForm.hours.addEventListener('input', syncEntryChips);
entryForm.date.addEventListener('input', syncEntryChips);
entryForm.activity.addEventListener('input', () => lengthHint(entryForm.activity, $('#entry-length')));

entryForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const hours = parseHours(entryForm.hours.value);
  const activity = entryForm.activity.value.trim();
  const date = entryForm.date.value;
  if (!date) return toast('Vælg en dato');
  if (!hours) return toast('Skriv et gyldigt antal timer (fx 2,5)');
  if (!activity) return toast('Skriv hvad du har lavet');
  const now = new Date().toISOString();
  update((s) => {
    if (editingId) {
      const en = s.entries.find((x) => x.id === editingId);
      if (en) Object.assign(en, { date, hours, activity, updatedAt: now });
    } else {
      s.entries.push({ id: uid(), date, hours, activity, createdAt: now, updatedAt: now });
    }
  });
  dlgEntry.close();
  toast(editingId ? 'Ændringer gemt' : `${fmtH(hours)} registreret`);
});

$('#entry-delete').addEventListener('click', () => {
  const en = getState().entries.find((x) => x.id === editingId);
  if (!en) return;
  const extra = en.submittedExportId ? '\n\nDen er allerede med på en indsendt timeseddel.' : '';
  if (!confirm(`Slet registreringen fra ${formatDateDK(en.date)} (${fmtH(en.hours)})?${extra}`)) return;
  update((s) => { s.entries = s.entries.filter((x) => x.id !== editingId); });
  dlgEntry.close();
  toast('Registrering slettet');
});

// ---------------------------------------------------------------- check in / out
const dlgCheckin = $('#dlg-checkin');
const checkinForm = $('#checkin-form');
const dlgCheckout = $('#dlg-checkout');
const checkoutForm = $('#checkout-form');
let checkoutHoursTouched = false;

function bindOffsetChips(form) {
  $$('[data-offset-for]', form).forEach((group) => {
    const input = form[group.dataset.offsetFor];
    group.addEventListener('click', (e) => {
      const c = e.target.closest('.chip');
      if (!c) return;
      input.value = hhmm(new Date(Date.now() + Number(c.dataset.offset) * 60000));
      $$('.chip', group).forEach((x) => x.classList.toggle('sel', x === c));
      input.dispatchEvent(new Event('input'));
    });
    input.addEventListener('input', (e) => { if (e.isTrusted) $$('.chip', group).forEach((x) => x.classList.remove('sel')); });
  });
}
bindOffsetChips(checkinForm);
bindOffsetChips(checkoutForm);

function openCheckin() {
  checkinForm.time.value = hhmm(new Date());
  $$('.chip', checkinForm).forEach((c) => c.classList.toggle('sel', c.dataset.offset === '0'));
  dlgCheckin.showModal();
}

checkinForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const now = new Date();
  let start = combine(isoDate(now), checkinForm.time.value);
  if (start - now > 5 * 60000) start = new Date(start.getTime() - 86400000); // e.g. 23:50 entered just after midnight
  update((s) => { s.checkin = { start: start.toISOString() }; });
  dlgCheckin.close();
  toast(`Tjekket ind kl. ${hhmm(start)}`);
});

function checkoutTimes() {
  const ci = getState().checkin;
  const startDate = isoDate(new Date(ci.start));
  const start = combine(startDate, checkoutForm.start.value);
  let end = combine(startDate, checkoutForm.end.value);
  if (end <= start) end = new Date(end.getTime() + 86400000); // past midnight
  return { start, end, date: startDate };
}

// A check-out more than a minute ahead is "scheduled": the entry is created
// automatically once that time has passed.
const isFuture = (d) => d.getTime() - Date.now() > 60000;

function recalcCheckout() {
  if (!checkoutForm.start.value || !checkoutForm.end.value) return;
  const { start, end } = checkoutTimes();
  const raw = (end - start) / 3600000;
  const step = Number(getState().settings.rounding);
  const rounded = roundHours(raw, step);
  if (!checkoutHoursTouched) checkoutForm.hours.value = formatHours(rounded);
  const planned = isFuture(end);
  $('#checkout-calc').textContent = `Tid: ${fmtDuration(end - start)}` + (step ? ` → afrundet ${fmtH(rounded)}` : '') +
    (planned ? ` · du tjekker automatisk ud kl. ${hhmm(end)}` : '');
  $('#checkout-submit').textContent = planned ? 'Planlæg tjek ud' : 'Tjek ud';
}

function openCheckout() {
  const ci = getState().checkin;
  if (!ci) return openCheckin();
  checkoutHoursTouched = !!ci.hoursManual;
  checkoutForm.start.value = hhmm(new Date(ci.start));
  checkoutForm.end.value = hhmm(ci.scheduledEnd ? new Date(ci.scheduledEnd) : new Date());
  checkoutForm.hours.value = ci.hours ? formatHours(ci.hours) : '';
  checkoutForm.activity.value = ci.draft ?? '';
  $$('[data-offset-for] .chip', checkoutForm).forEach((c) => c.classList.toggle('sel', !ci.scheduledEnd && c.dataset.offset === '0'));
  activityChips($('#checkout-activity-chips'), checkoutForm.activity);
  recalcCheckout();
  dlgCheckout.showModal();
}

checkoutForm.start.addEventListener('input', recalcCheckout);
checkoutForm.end.addEventListener('input', recalcCheckout);
checkoutForm.hours.addEventListener('input', () => { checkoutHoursTouched = true; });

checkoutForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const hours = parseHours(checkoutForm.hours.value);
  const activity = checkoutForm.activity.value.trim();
  if (!hours) return toast('Skriv et gyldigt antal timer');
  if (!activity) return toast('Skriv hvad du har lavet');
  const { start, end, date } = checkoutTimes();
  if (isFuture(end)) {
    update((s) => {
      s.checkin = { start: start.toISOString(), scheduledEnd: end.toISOString(), hours, hoursManual: checkoutHoursTouched, draft: activity };
    });
    dlgCheckout.close();
    toast(`Du tjekker automatisk ud kl. ${hhmm(end)} (${fmtH(hours)})`);
    return;
  }
  const now = new Date().toISOString();
  update((s) => {
    s.entries.push({ id: uid(), date, hours, activity, start: start.toISOString(), end: end.toISOString(), createdAt: now, updatedAt: now });
    s.checkin = null;
  });
  dlgCheckout.close();
  toast(`Tjekket ud – ${fmtH(hours)} registreret`);
});

// Turns a scheduled check-out into an entry once its time has passed.
function completeScheduled() {
  const ci = getState().checkin;
  if (!ci?.scheduledEnd || new Date(ci.scheduledEnd) > new Date()) return false;
  const now = new Date().toISOString();
  update((s) => {
    s.entries.push({
      id: uid(), date: isoDate(new Date(ci.start)), hours: ci.hours, activity: ci.draft || '',
      start: ci.start, end: ci.scheduledEnd, createdAt: now, updatedAt: now,
    });
    s.checkin = null;
  });
  toast(`Tjekket ud kl. ${hhmm(new Date(ci.scheduledEnd))} – ${fmtH(ci.hours)} registreret`, 5000);
  return true;
}

// Closing the checkout sheet without saving keeps the text as a draft.
dlgCheckout.addEventListener('close', () => {
  const ci = getState().checkin;
  if (ci && checkoutForm.activity.value !== (ci.draft ?? '')) {
    update((s) => { s.checkin.draft = checkoutForm.activity.value; }, { dataChange: false });
  }
});

$('#checkin-cancel').addEventListener('click', () => {
  if (!confirm('Slet dette tjek ind? Der bliver ikke registreret nogen tid.')) return;
  update((s) => { s.checkin = null; });
  dlgCheckout.close();
  toast('Tjek ind slettet');
});

function renderRunning() {
  const ci = getState().checkin;
  $('#running').hidden = !ci;
  const btn = $('#btn-checkin');
  btn.classList.toggle('is-running', !!ci);
  btn.querySelector('span:last-child').textContent = ci ? (ci.scheduledEnd ? 'Ret tjek ud' : 'Tjek ud') : 'Tjek ind';
  $('#running-btn').textContent = ci?.scheduledEnd ? 'Ret' : 'Tjek ud';
  if (!ci) return;
  const start = new Date(ci.start);
  const ms = Date.now() - start;
  const sameDay = isoDate(start) === isoDate();
  let txt = `Siden ${sameDay ? '' : formatDateDK(isoDate(start)) + ' '}kl. ${hhmm(start)} · ${fmtDuration(ms)}`;
  if (ci.scheduledEnd) txt += ` · tjekker ud kl. ${hhmm(new Date(ci.scheduledEnd))}`;
  else if (ms > 12 * 3600000) txt += ' – har du glemt at tjekke ud?';
  $('#running-text').textContent = txt;
}

function tick() {
  if (!completeScheduled()) renderRunning();
}
setInterval(tick, 30000);

function greetRunning() {
  if (completeScheduled()) return;
  const ci = getState().checkin;
  if (ci && !ci.scheduledEnd) toast('Tiden kører stadig – husk at tjekke ud');
}

// Banner pops up again when coming back to the app with time running.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    renderRunning();
    greetRunning();
  }
});

// ---------------------------------------------------------------- home / history
function entryLi(e, { showTag = true } = {}) {
  const p = dateParts(e.date);
  const tag = showTag && e.submittedExportId ? '<span class="tag">Indsendt</span>' : '';
  return `<li data-id="${e.id}">
    <div class="when"><b>${p.day}</b>${p.wd}</div>
    <div class="what">${esc(e.activity)}${tag}</div>
    <div class="hrs">${formatHours(e.hours)}</div>
  </li>`;
}

function bindEntryClicks(container) {
  container.onclick = (ev) => {
    const li = ev.target.closest('li[data-id]');
    if (!li) return;
    const en = getState().entries.find((x) => x.id === li.dataset.id);
    if (en) openEntry(en);
  };
}

let templateInfo = null; // cached {name, addedAt} or null
async function refreshTemplateInfo() {
  const t = await getTemplate().catch(() => null);
  templateInfo = t ? { name: t.name, addedAt: t.addedAt } : null;
  renderTemplateStatus();
  render();
}

const REQUIRED = { auId: 'AU-ID', name: 'Navn', position: 'Stilling', studentNo: 'Studienummer', study: 'Studieretning' };
function missingSettings() {
  const st = getState().settings;
  return Object.entries(REQUIRED).filter(([k]) => !String(st[k] || '').trim()).map(([, v]) => v);
}

function setupNotices() {
  const out = [];
  if (!templateInfo) out.push(`<div class="notice">Upload Timeseddel-blanketten for at kunne lave timesedler. <button class="btn small" data-goto="settings">Indstillinger</button></div>`);
  const miss = missingSettings();
  if (miss.length) out.push(`<div class="notice">Mangler i indstillinger: ${miss.join(', ')}. <button class="btn small" data-goto="settings">Udfyld</button></div>`);
  return out;
}

function backupNotice() {
  const s = getState();
  if (!s.entries.length) return '';
  if (!s.lastBackup) {
    const oldest = s.entries.reduce((m, e) => (e.createdAt < m ? e.createdAt : m), s.entries[0].createdAt);
    if (daysSince(oldest) < 3) return '';
    return `<div class="notice info">Du har ikke taget backup endnu. Data ligger kun i denne browser. <button class="btn small" data-action="backup">Lav backup</button></div>`;
  }
  if (s.lastChange > s.lastBackup && daysSince(s.lastBackup) >= 14) {
    return `<div class="notice info">${daysSince(s.lastBackup)} dage siden sidste backup. <button class="btn small" data-action="backup">Lav backup</button></div>`;
  }
  return '';
}

function renderHome() {
  const s = getState();
  const monthKey = isoDate().slice(0, 7);
  const month = s.entries.filter((e) => e.date.startsWith(monthKey));
  const pending = s.entries.filter((e) => !e.submittedExportId);
  $('#top-month').textContent = cap(monthLabel(monthKey));
  $('#stat-month-label').textContent = cap(MONTHS[Number(monthKey.slice(5)) - 1]);
  $('#stat-month').textContent = fmtH(sum(month));
  $('#stat-month-sub').textContent = `${month.length} registrering${month.length === 1 ? '' : 'er'}`;
  $('#stat-pending').textContent = fmtH(sum(pending));
  $('#stat-pending-sub').textContent = `${pending.length} registrering${pending.length === 1 ? '' : 'er'}`;
  $('#notices').innerHTML = [...setupNotices(), backupNotice()].join('');
  const recent = [...s.entries].sort(byDateDesc).slice(0, 5);
  $('#recent').innerHTML = recent.length ? recent.map((e) => entryLi(e)).join('') : '<li class="empty">Ingen registreringer endnu</li>';
  bindEntryClicks($('#recent'));
}

function renderHistory() {
  const s = getState();
  const groups = new Map();
  for (const e of [...s.entries].sort(byDateDesc)) {
    const k = e.date.slice(0, 7);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(e);
  }
  const html = [...groups].map(([k, list]) => `
    <div class="month">
      <div class="month-head"><span>${cap(monthLabel(k))}</span><span>${fmtH(sum(list))}</span></div>
      <ul class="entries">${list.map((e) => entryLi(e)).join('')}</ul>
    </div>`).join('');
  $('#history').innerHTML = html || '<p class="empty">Ingen registreringer endnu</p>';
  bindEntryClicks($('#history'));
}

// ---------------------------------------------------------------- export
let selected = new Set();
let selectionInit = false;
const knownIds = new Set();

function initSelection() {
  const s = getState();
  if (!selectionInit) {
    selected = new Set(s.entries.filter((e) => !e.submittedExportId).map((e) => e.id));
    s.entries.forEach((e) => knownIds.add(e.id));
    selectionInit = true;
  }
  renderExport();
}

function syncSelection() {
  // New unsubmitted entries are selected by default; deleted ones dropped.
  const s = getState();
  const ids = new Set(s.entries.map((e) => e.id));
  for (const e of s.entries) {
    if (!knownIds.has(e.id)) {
      knownIds.add(e.id);
      if (!e.submittedExportId) selected.add(e.id);
    }
  }
  for (const id of selected) if (!ids.has(id)) selected.delete(id);
}

function selectedEntries() {
  return getState().entries.filter((e) => selected.has(e.id)).sort((a, b) => a.date.localeCompare(b.date));
}

function periodLabel(list) {
  if (!list.length) return '';
  const first = list[0].date;
  const last = list[list.length - 1].date;
  if (first.slice(0, 7) === last.slice(0, 7)) return monthLabel(first.slice(0, 7));
  return `${formatDateDK(first)} – ${formatDateDK(last)}`;
}

// The month the timesheet is for: the month with the most hours
// (a sheet can include a few days from the previous month).
function mainMonth(list) {
  const hours = new Map();
  for (const e of list) {
    const k = e.date.slice(0, 7);
    hours.set(k, (hours.get(k) || 0) + Number(e.hours));
  }
  let best = null;
  for (const [k, h] of hours) if (!best || h > hours.get(best) || (h === hours.get(best) && k > best)) best = k;
  return best ? cap(monthLabel(best)) : '';
}

function mailSubject(list) {
  const name = getState().settings.name.trim();
  return name ? `${name} - ${mainMonth(list)}` : `Timeseddel ${mainMonth(list)}`;
}

function fillTemplate(str, list) {
  const st = getState().settings;
  return String(str || '')
    .replaceAll('{periode}', periodLabel(list))
    .replaceAll('{måned}', mainMonth(list))
    .replaceAll('{timer}', formatHours(sum(list)))
    .replaceAll('{navn}', st.name || '');
}

function pdfFilename(list) {
  const st = getState().settings;
  const first = list[0]?.date ?? isoDate();
  const last = list[list.length - 1]?.date ?? isoDate();
  const period = first.slice(0, 7) === last.slice(0, 7) ? first.slice(0, 7) : `${first}_${last}`;
  const name = (st.name || '').normalize('NFKD').replace(/[^\w]+/g, '_').replace(/^_|_$/g, '');
  return `Timeseddel${name ? '_' + name : ''}_${period}.pdf`;
}

function renderExport() {
  syncSelection();
  const s = getState();
  const showSub = $('#exp-show-submitted').checked;
  const list = [...s.entries].filter((e) => showSub || !e.submittedExportId || selected.has(e.id)).sort(byDateDesc);
  $('#exp-list').innerHTML = list.length ? list.map((e) => {
    const p = dateParts(e.date);
    const on = selected.has(e.id);
    const tag = e.submittedExportId ? '<span class="tag">Indsendt</span>' : '';
    return `<li class="${on ? '' : 'off'}">
      <input type="checkbox" data-id="${e.id}" ${on ? 'checked' : ''} aria-label="Medtag ${esc(e.date)}">
      <div class="when"><b>${p.day}</b>${p.wd}</div>
      <div class="what">${esc(e.activity)}${tag}</div>
      <div class="hrs">${formatHours(e.hours)}</div>
    </li>`;
  }).join('') : '<li class="empty">Ingen registreringer, der mangler at blive indsendt</li>';

  const sel = selectedEntries();
  const extraPages = Math.max(0, Math.ceil(sel.length / ROWS_PER_PAGE) - 1);
  $('#exp-summary').innerHTML = sel.length
    ? `<strong>${sel.length}</strong> registrering${sel.length === 1 ? '' : 'er'} · <strong>${fmtH(sum(sel))}</strong> · ${cap(periodLabel(sel))}`
    : 'Ingen registreringer valgt.';

  const notes = setupNotices();
  if (extraPages) {
    notes.push(`<div class="notice">Der er ${sel.length} registreringer, men blanketten har kun plads til ${ROWS_PER_PAGE} pr. side. Der tilføjes ${extraPages} ekstra side${extraPages > 1 ? 'r' : ''} med samme layout – tjek at det er OK for modtageren.</div>`);
  }
  $('#export-notices').innerHTML = notes.join('');

  const ready = sel.length > 0 && !!templateInfo;
  ['#exp-preview', '#exp-mail', '#exp-download'].forEach((id) => ($(id).disabled = !ready));
  $('#exp-mailto').href = mailtoUrl(s.settings.recipient || '', mailSubject(sel), fillTemplate(s.settings.mailBody, sel), s.settings.cc);

  const ex = [...s.exports].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  $('#exp-history').innerHTML = ex.length ? ex.map((x) => `
    <li><span>${formatDateDK(x.createdAt.slice(0, 10))} · ${x.entryIds.length} reg. · ${fmtH(x.total)}<br><span class="hint">${esc(x.period || '')}</span></span>
    <button class="btn small" data-undo="${x.id}">Fortryd</button></li>`).join('')
    : '<li class="hint">Ingen endnu</li>';
}

$('#exp-list').addEventListener('change', (e) => {
  const id = e.target.dataset.id;
  if (!id) return;
  if (e.target.checked) selected.add(id);
  else selected.delete(id);
  renderExport();
});
$('#exp-show-submitted').addEventListener('change', renderExport);
$('#exp-all').addEventListener('click', () => {
  const showSub = $('#exp-show-submitted').checked;
  getState().entries.filter((e) => showSub || !e.submittedExportId).forEach((e) => selected.add(e.id));
  renderExport();
});
$('#exp-none').addEventListener('click', () => { selected.clear(); renderExport(); });

$('#exp-history').addEventListener('click', (e) => {
  const id = e.target.dataset.undo;
  if (!id) return;
  const x = getState().exports.find((y) => y.id === id);
  if (!x || !confirm(`Fortryd timesedlen fra ${formatDateDK(x.createdAt.slice(0, 10))}? De ${x.entryIds.length} registreringer bliver markeret som ikke indsendt igen.`)) return;
  x.entryIds.forEach((eid) => selected.add(eid));
  update((s) => {
    s.exports = s.exports.filter((y) => y.id !== id);
    s.entries.forEach((en) => { if (en.submittedExportId === id) { delete en.submittedExportId; delete en.submittedAt; } });
  });
  toast('Markering fortrudt');
});

async function generate() {
  const tpl = await getTemplate();
  if (!tpl) throw new Error('Ingen blanket uploadet');
  const st = getState().settings;
  const list = selectedEntries();
  const res = await buildTimeseddel(tpl.bytes, { ...st, sendDate: $('#exp-date').value || isoDate() }, list);
  return { ...res, list, filename: pdfFilename(list) };
}

async function withBusy(btn, fn) {
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Arbejder…';
  try {
    await fn();
  } catch (err) {
    if (err?.name !== 'AbortError') {
      console.error(err);
      toast('Fejl: ' + (err?.message || err), 5000);
    }
  } finally {
    btn.textContent = label;
    renderExport();
  }
}

function markSubmitted(res) {
  if (!$('#exp-mark').checked) return;
  const id = uid();
  const now = new Date().toISOString();
  const ids = res.list.map((e) => e.id);
  update((s) => {
    s.exports.push({ id, createdAt: now, entryIds: ids, total: res.total, period: periodLabel(res.list), sendDate: $('#exp-date').value });
    s.entries.forEach((en) => { if (ids.includes(en.id)) { en.submittedExportId = id; en.submittedAt = now; } });
  });
  selected.clear();
}

$('#exp-download').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
  const res = await generate();
  downloadBlob(new Blob([res.bytes], { type: 'application/pdf' }), res.filename);
  markSubmitted(res);
  toast('PDF downloadet');
}));

$('#exp-mail').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
  const st = getState().settings;
  const res = await generate();
  const subject = mailSubject(res.list);
  const body = fillTemplate(st.mailBody, res.list);
  const file = new File([res.bytes], res.filename, { type: 'application/pdf' });
  if (isTouch() && canShareFile(file)) {
    // Share sheets cannot preset recipients, so put the address on the clipboard.
    if (st.recipient) await navigator.clipboard?.writeText(st.recipient).catch(() => {});
    await share(file, subject, body);
    markSubmitted(res);
    toast(st.recipient ? `Modtager (${st.recipient}) er kopieret – indsæt den i mailen${st.cc ? `, og sæt ${st.cc} på CC` : ''}` : 'Delt', 7000);
  } else {
    if (!st.recipient) toast('Tip: Sæt en modtager i indstillinger');
    const eml = emlDraft({ to: st.recipient || '', cc: st.cc || '', subject, body, filename: res.filename, pdfBytes: res.bytes });
    downloadBlob(eml, res.filename.replace(/\.pdf$/, '.eml'));
    markSubmitted(res);
    toast('Mailkladde downloadet – åbn .eml-filen, så åbner den i Outlook', 6000);
  }
}));

let previewUrl = null;
$('#exp-preview').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
  const res = await generate();
  const st = getState().settings;
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(new Blob([res.bytes], { type: 'application/pdf' }));
  const short = { ja: 'Ja', nej: 'Nej' }[st.shortTerm] || '–';
  const rows = res.list.map((en, i) => {
    const brk = i > 0 && i % ROWS_PER_PAGE === 0 ? `<tr class="pagebreak"><td colspan="3">Ny side ${i / ROWS_PER_PAGE + 2}</td></tr>` : '';
    return `${brk}<tr><td>${formatDateDK(en.date)}</td><td>${esc(en.activity)}</td><td class="num">${formatHours(en.hours)}</td></tr>`;
  }).join('');
  $('#preview-body').innerHTML = `
    <dl class="preview-head">
      <dt>AU-ID</dt><dd>${esc(st.auId) || '–'}</dd>
      <dt>Navn</dt><dd>${esc(st.name) || '–'}</dd>
      <dt>Stilling</dt><dd>${esc(st.position) || '–'}</dd>
      <dt>Dato</dt><dd>${formatDateDK($('#exp-date').value || isoDate())}</dd>
      <dt>Korttidsansættelse</dt><dd>${short}</dd>
      <dt>Studienummer</dt><dd>${esc(st.studentNo) || '–'}</dd>
      <dt>Studieretning</dt><dd>${esc(st.study) || '–'}</dd>
      <dt>Sider</dt><dd>${res.pages}</dd>
    </dl>
    <table class="preview-table">
      <thead><tr><th>Dato</th><th>Aktivitet</th><th class="num">Timer</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><th colspan="2">I alt</th><th class="num">${formatHours(res.total)}</th></tr></tfoot>
    </table>
    ${isTouch() ? '' : `<iframe class="preview-frame" src="${previewUrl}" title="PDF"></iframe>`}`;
  $('#dlg-preview').showModal();
}));
$('#preview-open').addEventListener('click', () => { if (previewUrl) window.open(previewUrl, '_blank'); });

// ---------------------------------------------------------------- settings
const settingsForm = $('#settings-form');

function fillSettingsForm() {
  const st = getState().settings;
  for (const el of settingsForm.elements) {
    if (!el.name) continue;
    if (el.name === 'quickActivities') el.value = st.quickActivities.join('\n');
    else if (el.name === 'quickHours') el.value = st.quickHours.map((h) => formatHours(h).replace(/,00$/, '').replace(/,50$/, ',5')).join(' ');
    else el.value = st[el.name] ?? '';
  }
  renderTemplateStatus();
  renderBackupStatus();
}

settingsForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const f = settingsForm.elements;
  const hours = f.quickHours.value.split(/[\s;]+/).map(parseHours).filter(Boolean);
  update((s) => {
    Object.assign(s.settings, {
      auId: f.auId.value.trim(),
      name: f.name.value.trim(),
      position: f.position.value.trim(),
      shortTerm: f.shortTerm.value,
      studentNo: f.studentNo.value.trim(),
      study: f.study.value.trim(),
      recipient: f.recipient.value.trim(),
      cc: f.cc.value.trim(),
      mailBody: f.mailBody.value,
      rounding: Number(f.rounding.value),
      quickActivities: f.quickActivities.value.split('\n').map((x) => x.trim()).filter(Boolean),
      quickHours: hours.length ? [...new Set(hours)].sort((a, b) => a - b) : s.settings.quickHours,
    });
  });
  fillSettingsForm();
  toast('Indstillinger gemt');
});

function renderTemplateStatus() {
  $('#tpl-status').innerHTML = templateInfo
    ? `✅ <strong>${esc(templateInfo.name)}</strong> (tilføjet ${formatDateDK(templateInfo.addedAt.slice(0, 10))})`
    : '⚠️ Ingen blanket valgt endnu.';
  $('#tpl-delete').hidden = !templateInfo;
}

$('#tpl-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const bytes = await file.arrayBuffer();
    await validateTemplate(bytes);
    await saveTemplate(file.name, bytes);
    toast('Blanket gemt');
    await refreshTemplateInfo();
  } catch (err) {
    toast(err.message || String(err), 6000);
  }
});
$('#tpl-delete').addEventListener('click', async () => {
  if (!confirm('Fjern den gemte blanket fra denne enhed?')) return;
  await deleteTemplate();
  await refreshTemplateInfo();
});

function renderBackupStatus() {
  const s = getState();
  $('#backup-status').textContent = s.lastBackup
    ? `Sidste backup: ${formatDateDK(s.lastBackup.slice(0, 10))} (${daysSince(s.lastBackup)} dage siden)`
    : 'Du har ikke taget backup endnu.';
}

async function doBackup() {
  const b = await makeBackup();
  downloadBlob(new Blob([JSON.stringify(b)], { type: 'application/json' }), `3dpenge-backup-${isoDate()}.json`);
  update((s) => { s.lastBackup = b.exportedAt; }, { dataChange: false });
  renderBackupStatus();
  toast('Backup downloadet – gem filen et sikkert sted');
}
$('#backup-make').addEventListener('click', doBackup);

$('#backup-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const b = parseBackup(await file.text());
    const cur = getState().entries.length;
    const msg = `Gendan backup fra ${formatDateDK(b.exportedAt.slice(0, 10))} med ${b.data.entries.length} registreringer?` +
      (cur ? `\n\nDet erstatter dine nuværende data (${cur} registreringer).` : '');
    if (!confirm(msg)) return;
    await restoreBackup(b);
    selectionInit = false;
    knownIds.clear();
    await refreshTemplateInfo();
    fillSettingsForm();
    toast('Backup gendannet');
  } catch (err) {
    toast(err.message || 'Kunne ikke læse backup', 6000);
  }
});

// ---------------------------------------------------------------- render loop
function render() {
  renderRunning();
  renderHome();
  renderHistory();
  if (selectionInit) renderExport();
}
subscribe(render);

$('#exp-date').value = isoDate();
$('#app-version').textContent = `3DPenge v${APP_VERSION}`;
render();
showView(location.hash.slice(1));
refreshTemplateInfo();
greetRunning();

// App shortcuts (long-press the home screen icon): ?action=quick-add / checkin
const startAction = new URLSearchParams(location.search).get('action');
if (startAction && actions[startAction]) {
  history.replaceState(null, '', location.pathname + location.hash);
  actions[startAction]();
}

// ---------------------------------------------------------------- service worker
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      nw?.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller) {
          toast('Ny version klar – genåbn appen for at opdatere', 6000);
        }
      });
    });
  }).catch((err) => console.warn('SW fejl', err));
}
