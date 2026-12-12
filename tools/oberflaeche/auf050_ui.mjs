// Oberflaechenprobe AUF-050: CSV-Import unter "Mehr" > Daten-Backup. Zwei Beschaeftigungen (Vollzeit, Nebenjob), die
// Datenbank ist leer. Eine CSV mit vier Zeilen: zwei gueltige fuer den Nebenjob, eine fuer eine unbekannte Beschaeftigung und
// eine, die sich mit der ersten ueberschneidet. Geprueft werden Rueckfrage, Speichern, zweiter Import derselben Datei,
// Abbrechen und eine fremde Kopfzeile.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');
const [URL] = process.argv.slice(2);
const ergebnisse = [];
const pruefe = (name, ok, detail = '') => ergebnisse.push({ name, ok: Boolean(ok), detail });
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const KOPF = 'Datum;Start;Ende;Pause_min;Dauer_h;Quelle;Beschaeftigung;Taetigkeit;Notiz;Veranlassung';
const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'auf050-'));
const datei = (name, zeilen) => {
  const p = path.join(ordner, name);
  fs.writeFileSync(p, zeilen.join('\r\n') + '\r\n', 'utf8');
  return p;
};
const A = datei('a.csv', [
  KOPF,
  '24.11.2026;17:30;20:00;0;2,50;manuell;Nebenjob;Abendtermin;;',
  '10.12.2026;10:00;11:00;0;1,00;manuell;Nebenjob;Termin;;',
  '10.12.2026;12:00;13:00;0;1,00;manuell;Verein;x;;',
  '24.11.2026;19:00;19:30;0;0,50;manuell;Nebenjob;doppelt;;',
]);
const B = datei('b.csv', [KOPF, '01.12.2026;08:00;09:00;0;1,00;manuell;Vollzeit;abgebrochen;;']);
const C = datei('c.csv', ['Datum;Von;Bis', '01.12.2026;08:00;09:00']);

const browser = await puppeteer.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--lang=de-DE'] });
try {
  const page = await browser.newPage();
  let confirmAntwort = true;
  const dialoge = [];
  page.on('dialog', async (dlg) => {
    dialoge.push({ typ: dlg.type(), text: dlg.message() });
    if (dlg.type() === 'confirm' && !confirmAntwort) await dlg.dismiss();
    else await dlg.accept();
  });
  await page.setViewport({ width: 390, height: 844 });
  await page.goto(URL, { waitUntil: 'networkidle0' });
  await page.evaluate((start) => {
    const P = 'CapacitorStorage.';
    localStorage.clear();
    localStorage.setItem(P + 'profile', JSON.stringify({ vorname: 'Max', nachname: 'Mustermann', personalnummer: '', arbeitgeber: '', abteilung: '' }));
    const basis = { arbeitgeber: '', personalnummer: '', abteilung: '', startDate: start, endDate: null, weeklyHours: 40, workdaysPerWeek: 5, vacationYearMode: 'both', openingBalanceMs: 0, contractVacationDays: null, includedOvertimeHoursPerMonth: null, balanceNote: '', clockodo: null };
    localStorage.setItem(P + 'employments', JSON.stringify([{ ...basis, id: 'emp-1', name: 'Vollzeit' }, { ...basis, id: 'emp-b', name: 'Nebenjob', weeklyHours: 10 }]));
    localStorage.setItem(P + 'activeEmployment', 'emp-1');
  }, new Date(2025, 0, 1).getTime());
  await page.reload({ waitUntil: 'networkidle0' });
  await page.evaluate(() => [...document.querySelectorAll('.bottom-nav .nav-item')].find((b) => b.textContent.trim().startsWith('Mehr')).click());
  await pause(600);

  const eintraege = () => page.evaluate(() => new Promise((res, rej) => {
    const r = indexedDB.open('zeiterfassung');
    r.onerror = () => rej(r.error);
    r.onsuccess = () => {
      const db = r.result;
      const g = db.transaction('entries', 'readonly').objectStore('entries').getAll();
      g.onerror = () => rej(g.error);
      g.onsuccess = () => {
        db.close();
        res(g.result.map((e) => ({ emp: e.employmentId, act: e.activity, src: e.source, start: e.start, end: e.end, cl: e.clockodo })));
      };
    };
  }));
  // Laedt eine Datei in die Eingabe des CSV-Imports; false, wenn es sie nicht gibt.
  const hochladen = async (p) => {
    const input = await page.$('input[type="file"][accept*=".csv"]');
    if (!input) return false;
    await input.uploadFile(p);
    await pause(1500);
    return true;
  };

  const knopf = await page.evaluate(() => [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'CSV importieren \u2026'));
  const accept = await page.evaluate(() => document.querySelector('input[type="file"][accept*=".csv"]')?.getAttribute('accept') ?? '');
  pruefe('U1 Knopf "CSV importieren ..." und eine Dateieingabe fuer .csv', knopf && accept.includes('.csv'), `${knopf} ${accept}`);

  dialoge.length = 0;
  const ok2 = await hochladen(A);
  const frage = dialoge.find((d) => d.typ === 'confirm')?.text ?? '';
  pruefe('U2 Rueckfrage nennt 2 Eintraege, 3:30 h und die zwei ausgelassenen Zeilen mit Grund',
    ok2 && frage.startsWith('CSV importieren?') && frage.includes('2 Eintraege, zusammen 3:30 h, als "manuell".')
      && frage.includes('Ausgelassen: 2') && frage.includes('Zeile 4: Beschaeftigung "Verein" gibt es nicht')
      && frage.includes('Zeile 5: ueberschneidet 24.11.2026 17:30-20:00'), JSON.stringify(dialoge));

  const e3 = await eintraege();
  const melde3 = dialoge.find((d) => d.typ === 'alert')?.text ?? '';
  const sitzung = e3.find((e) => e.act === 'Abendtermin');
  pruefe('U3 nach Zustimmung: "2 Eintraege importiert.", beide beim Nebenjob, manuell, ohne Clockodo, Zeiten richtig',
    melde3 === '2 Eintraege importiert.' && e3.length === 2 && e3.every((e) => e.emp === 'emp-b' && e.src === 'manual' && e.cl === null)
      && sitzung?.start === new Date(2026, 10, 24, 17, 30).getTime() && sitzung?.end === new Date(2026, 10, 24, 20, 0).getTime(),
    `${melde3} | ${JSON.stringify(e3)}`);

  dialoge.length = 0;
  await hochladen(A);
  const e4 = await eintraege();
  const melde4 = dialoge.map((d) => `${d.typ}:${d.text}`).join(' || ');
  pruefe('U4 dieselbe Datei noch einmal: "Nichts zu importieren.", 4 ausgelassen, keine Rueckfrage, weiter 2 Eintraege',
    dialoge.length === 1 && dialoge[0].typ === 'alert' && dialoge[0].text.startsWith('Nichts zu importieren.')
      && dialoge[0].text.includes('Ausgelassen: 4') && e4.length === 2, `${melde4} | ${e4.length}`);

  dialoge.length = 0;
  confirmAntwort = false;
  await hochladen(B);
  confirmAntwort = true;
  const e5 = await eintraege();
  pruefe('U5 Rueckfrage abgebrochen: nichts gespeichert, keine Meldung danach',
    dialoge.length === 1 && dialoge[0].typ === 'confirm' && e5.length === 2, `${JSON.stringify(dialoge)} | ${e5.length}`);

  dialoge.length = 0;
  await hochladen(C);
  const e6 = await eintraege();
  pruefe('U6 fremde Kopfzeile: Meldung "CSV-Import fehlgeschlagen: Keine Klarzeit-CSV ...", nichts gespeichert',
    dialoge.length === 1 && dialoge[0].text === 'CSV-Import fehlgeschlagen: Keine Klarzeit-CSV: die Kopfzeile passt nicht.' && e6.length === 2,
    `${JSON.stringify(dialoge)} | ${e6.length}`);
} catch (err) {
  pruefe('ABBRUCH', false, String(err?.message ?? err));
} finally {
  await browser.close();
  fs.rmSync(ordner, { recursive: true, force: true });
}
for (const r of ergebnisse) console.log(`${r.ok ? 'OK  ' : 'ROT '} ${r.name}${r.ok ? '' : '  <- ' + r.detail}`);
const ok = ergebnisse.filter((r) => r.ok).length;
console.log(`${ok}/${ergebnisse.length}`);
process.exit(ok === ergebnisse.length ? 0 : 1);
