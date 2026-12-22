# 3DPenge

A small PWA for logging work hours and filling in AU's **Timeseddel** automatically.
It runs entirely in the browser. There's no server, and all data stays on your device.

## Features

- **Quick add:** date (today/yesterday), hours (preset buttons or typed in), and what you did, using preset activities and earlier texts.
- **Check in / check out:** set the time earlier or later if you forgot. Checking out asks for notes, and the hours are rounded to the nearest quarter or half hour (set in Settings).
- A banner shows while the time is running, including when you come back to the app.
- **History:** grouped by month with totals. Tap an entry to edit or delete it.
- **Timeseddel:** choose which entries to include. By default that's everything not yet submitted. Preview it, download it as a PDF, or send it by mail.
  - More than 16 entries → an extra page 2 is added, and the app warns you.
  - Entries are marked as submitted, and you can undo that under "Tidligere timesedler".
- **Backup:** a JSON file with all data plus the template. Restore it under Settings.

## The Timeseddel PDF is not in the repo

The blank form is uploaded under **Indstillinger → Timeseddel-blanket** and stored in the browser's IndexedDB on that device only.
`.gitignore` blocks `*.pdf`, `*.eml` and backup files, so they can't be committed by accident.

## Sending by mail

A browser can't attach a file to a `mailto:` link, so:

| Device | "Send på mail" does |
|---|---|
| Phone | Opens the share sheet with the PDF attached. Pick Outlook. The recipient is copied to the clipboard. |
| Computer | Downloads an `.eml` draft (To, subject, text and PDF). Opening it gives an editable draft in classic Outlook. |

The mail goes to the recipient and CC set in Settings. The subject is always "<name> - <month>", for example "Test Testesen - December 2026". The month is the one with the most hours in the selected entries.

"Åbn kun mail" opens a normal `mailto:` mail with no attachment.

## Hosting on GitHub Pages

The app is deployed by [.github/workflows/pages.yml](.github/workflows/pages.yml) on every push to `main`
(Settings → Pages → Source = *GitHub Actions*). Only the app files are published, not `tools/`.

Live at **https://bjarkelund.github.io/3DPenge/**. On your phone: open the link, then choose *Add to Home Screen* (iPhone: Share → Add to Home Screen).

## Releasing a new version

Bump `VERSION` in [sw.js](sw.js) (and `APP_VERSION` in [js/app.js](js/app.js)) whenever you change files. Otherwise phones keep the old cached version.

## Development

```powershell
node tools/serve.js
```

Open http://localhost:5173. Other scripts:

- `node tools/test-pdf.js <Timeseddel.pdf> <out.pdf> [count]`: fills the form with test data, to check the PDF layout.
- `node tools/make-icons.js`: regenerates the PNG icons.

pdf-lib 1.17.1 (MIT) is in `vendor/`, so the app also works offline.
