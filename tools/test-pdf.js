// Fills a Timeseddel with sample data: node tools/test-pdf.js <template.pdf> <out.pdf> [count]
import { readFileSync, writeFileSync } from 'node:fs';
import { buildTimeseddel } from '../js/timeseddel.js';

const [tpl, out, count = '20'] = process.argv.slice(2);
if (!tpl || !out) {
  console.error('usage: node tools/test-pdf.js <template.pdf> <out.pdf> [count]');
  process.exit(1);
}
const texts = ['Filamentskifte', 'Oprydning', 'Print af reservedele til værksted', 'Vedligehold af printere 😀 og kalibrering'];
const entries = Array.from({ length: Number(count) }, (_, i) => ({
  date: `2026-12-${String((i % 28) + 1).padStart(2, '0')}`,
  hours: [1, 1.5, 2, 2.25, 3, 4][i % 6],
  activity: texts[i % texts.length],
}));
const res = await buildTimeseddel(readFileSync(tpl), {
  auId: 'au123456', name: 'Test Testesen', position: 'Studentermedhjælper',
  studentNo: '201912345', study: 'Ingeniør', shortTerm: 'nej', sendDate: '2026-12-22',
}, entries);
writeFileSync(out, res.bytes);
console.log(`pages=${res.pages} total=${res.total}`);
