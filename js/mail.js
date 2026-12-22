// Ways to get the PDF into a mail. Browsers cannot attach files to a mailto:
// link, so we offer:
//  - share(): the OS share sheet (phones) – attaches the PDF, user picks Outlook.
//  - emlDraft(): an .eml file with X-Unsent: 1 that classic Outlook (and most
//    desktop mail apps) open as an editable draft with recipient + attachment.
//  - mailtoUrl(): recipient/subject/body only, no attachment.
import { toBase64 } from './store.js';

export function canShareFile(file) {
  return !!(navigator.canShare && navigator.canShare({ files: [file] }));
}

export async function share(file, subject, body) {
  await navigator.share({ files: [file], title: subject, text: body });
}

export function mailtoUrl(to, subject, body, cc = '') {
  const q = (cc ? `cc=${encodeURIComponent(cc).replace(/%40/g, '@')}&` : '') + `subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  return `mailto:${encodeURIComponent(to).replace(/%40/g, '@')}?${q}`;
}

function encWord(s) {
  // RFC 2047 encoded-word for non-ASCII headers.
  return /^[\x20-\x7E]*$/.test(s) ? s : `=?UTF-8?B?${btoa(unescape(encodeURIComponent(s)))}?=`;
}

function wrap76(b64) {
  return b64.replace(/.{1,76}/g, '$&\r\n');
}

export function emlDraft({ to, cc, subject, body, filename, pdfBytes }) {
  const boundary = '----3dpenge' + Math.random().toString(36).slice(2);
  const bodyB64 = btoa(unescape(encodeURIComponent(body.replace(/\r?\n/g, '\r\n'))));
  const lines = [
    `To: ${to}`,
    ...(cc ? [`Cc: ${cc}`] : []),
    `Subject: ${encWord(subject)}`,
    'X-Unsent: 1',
    'MIME-Version: 1.0',
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset="utf-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(bodyB64),
    `--${boundary}`,
    `Content-Type: application/pdf; name="${filename}"`,
    'Content-Transfer-Encoding: base64',
    `Content-Disposition: attachment; filename="${filename}"`,
    '',
    wrap76(toBase64(pdfBytes)),
    `--${boundary}--`,
    '',
  ];
  return new Blob([lines.join('\r\n')], { type: 'message/rfc822' });
}
