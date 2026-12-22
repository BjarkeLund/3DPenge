// Fills the AU "Timeseddel" PDF form (template uploaded by the user).
// Pure module: no DOM access, so it can also run in Node for testing.
import { PDFDocument, StandardFonts, TextAlignment } from '../vendor/pdf-lib.esm.min.js';

const FONT_SIZE = 11;
const MIN_FONT_SIZE = 6;

export const ROWS_PER_PAGE = 16;

// Field names of the 16 activity rows on page 2, top to bottom.
// The names in the AU form are irregular, so they are listed explicitly.
const LAST_ROW = 'Lønnen bliver automatisk overført til din Nemkonto og den elektroniske lønseddel afleveres til din postkasse i wwwe boksdk';
const ROW_SUFFIXES = [
  ['Row1', 'Row1', 'Row1'],
  ['Studieretning', 'Studieretning', 'Studieretning'],
  ['Row3', 'Row3', 'Row3'],
  ['Row4', 'Row4', 'Row4'],
  ['Row5', 'Row5', 'Row5'],
  ['Row6', 'Row6', 'Row6'],
  ['Row7_2', 'Row7', 'Row7'],
  ['Row8', 'Row8', 'Row8'],
  ['Row9_2', 'Row9', 'Row9'],
  ['Row10', 'Row10', 'Row10'],
  ['Row11', 'Row11', 'Row11'],
  ['Row12', 'Row12', 'Row12'],
  ['Row13', 'Row13', 'Row13'],
  ['Row14', 'Row14', 'Row14'],
  ['Row15_2', 'Row15', 'Row15'],
  [LAST_ROW, LAST_ROW, LAST_ROW],
];
const ROWS = ROW_SUFFIXES.map(([a, d, t]) => ({
  activity: 'Aktivitet' + a,
  date: 'Dato' + d,
  hours: 'Timer med 2 decimaler' + t,
}));

const F = {
  auId: 'AUID',
  name: 'Navn',
  position: 'Stilling',
  date: 'Dato',
  shortYes: 'Ja',
  shortNo: 'Nej',
  studentNo: 'StudienummerRow1',
  study: 'StudieretningRow1',
  total: 'Timer med 2 decimalerI alt',
};

// Standard PDF fonts only cover WinAnsi (Latin-1 + a few extras; æøå are fine).
// Replace anything else so pdf-lib does not throw on e.g. emoji.
export function toWinAnsi(s) {
  return String(s ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\r?\n/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF€]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function formatHours(h) {
  return (Math.round(h * 100) / 100).toFixed(2).replace('.', ',');
}

export function formatDateDK(iso) {
  const [y, m, d] = iso.split('-');
  return `${d}-${m}-${y}`;
}

// Fixed font size (the template uses auto-size, which gives uneven rows);
// shrink only when the text would not fit the field width.
function setText(form, font, name, value) {
  const field = form.getTextField(name);
  const text = toWinAnsi(value);
  field.setText(text);
  const width = field.acroField.getWidgets()[0].getRectangle().width - 6;
  let size = FONT_SIZE;
  while (size > MIN_FONT_SIZE && font.widthOfTextAtSize(text, size) > width) size -= 0.5;
  field.setFontSize(size);
}

// The template's "Dato" field has a second widget in the empty cell to the
// right of it, so a date would be printed twice. Drop that extra widget.
function removeDuplicateDateWidget(doc, form) {
  const field = form.getTextField(F.date);
  const widgets = field.acroField.getWidgets();
  if (widgets.length < 2) return;
  const kids = field.acroField.Kids();
  if (!kids) return;
  const page = doc.getPage(0);
  for (let i = widgets.length - 1; i >= 0; i--) {
    if (widgets[i].getRectangle().x > 550) {
      const ref = kids.get(i);
      kids.remove(i);
      page.node.removeAnnot(ref);
    }
  }
}

async function fillPage2(templateBytes, info, rows, total, isLast) {
  const doc = await PDFDocument.load(templateBytes);
  const form = doc.getForm();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  setText(form, font, F.studentNo, info.studentNo);
  setText(form, font, F.study, info.study);
  rows.forEach((e, i) => {
    setText(form, font, ROWS[i].activity, e.activity);
    setText(form, font, ROWS[i].date, formatDateDK(e.date));
    setText(form, font, ROWS[i].hours, formatHours(e.hours));
  });
  if (isLast) {
    const t = form.getTextField(F.total);
    t.disableMultiline();
    t.setAlignment(TextAlignment.Center);
    setText(form, font, F.total, formatHours(total));
  }
  return { doc, form, font };
}

/** Throws a readable error if the file is not the expected AU form. */
export async function validateTemplate(bytes) {
  let doc;
  try {
    doc = await PDFDocument.load(bytes);
  } catch {
    throw new Error('Filen kunne ikke læses som PDF.');
  }
  const names = new Set(doc.getForm().getFields().map((f) => f.getName()));
  const needed = [...Object.values(F), ...ROWS.flatMap((r) => [r.activity, r.date, r.hours])];
  const missing = needed.filter((n) => !names.has(n));
  if (missing.length) {
    throw new Error(`PDF'en ligner ikke Timeseddel-blanketten (mangler ${missing.length} felter, fx "${missing[0]}").`);
  }
  if (doc.getPageCount() < 2) throw new Error('PDF\'en skal have 2 sider.');
}

/**
 * @param {Uint8Array|ArrayBuffer} templateBytes the blank Timeseddel PDF
 * @param {object} info {auId, name, position, studentNo, study, shortTerm: ''|'ja'|'nej', sendDate: 'YYYY-MM-DD'}
 * @param {Array<{date:string, hours:number, activity:string}>} entries
 * @returns {Promise<{bytes: Uint8Array, pages: number, total: number}>}
 */
export async function buildTimeseddel(templateBytes, info, entries) {
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date));
  const total = sorted.reduce((s, e) => s + Number(e.hours), 0);
  const chunks = [];
  for (let i = 0; i < sorted.length; i += ROWS_PER_PAGE) chunks.push(sorted.slice(i, i + ROWS_PER_PAGE));
  if (chunks.length === 0) chunks.push([]);

  // Main document: page 1 + first activity page, fields kept editable.
  const { doc, form, font } = await fillPage2(templateBytes, info, chunks[0], total, chunks.length === 1);
  setText(form, font, F.auId, info.auId);
  setText(form, font, F.name, info.name);
  setText(form, font, F.position, info.position);
  removeDuplicateDateWidget(doc, form);
  setText(form, font, F.date, info.sendDate ? formatDateDK(info.sendDate) : '');
  if (info.shortTerm === 'ja') form.getCheckBox(F.shortYes).check();
  if (info.shortTerm === 'nej') form.getCheckBox(F.shortNo).check();

  // Extra activity pages: fill a fresh copy, flatten it (so field names don't
  // clash) and append its page 2.
  for (let c = 1; c < chunks.length; c++) {
    const extra = await fillPage2(templateBytes, info, chunks[c], total, c === chunks.length - 1);
    extra.form.updateFieldAppearances(extra.font);
    extra.form.flatten();
    const [page] = await doc.copyPages(extra.doc, [1]);
    doc.addPage(page);
  }

  form.updateFieldAppearances(font);
  doc.setTitle('Timeseddel');
  const bytes = await doc.save();
  return { bytes, pages: doc.getPageCount(), total };
}
