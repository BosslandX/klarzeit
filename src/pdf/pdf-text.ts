import type { Employment } from '../domain/employment';
import type { Profile, TimeEntry } from '../domain/types';

/** Die 27 Zeichen, die Windows-1252 auf 0x80-0x9F legt; dazu kommen ASCII und 0xA0-0xFF (Latin-1). */
const WIN_ANSI_EXTRA = new Set([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x017d, 0x2018,
  0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x017e, 0x0178,
]);

/** Ersatz fuer Zeichen, die einen Sinn tragen: Pfeile, Vergleichszeichen, Minus und Bindestriche. */
const ERSATZ = new Map<number, string>([
  [0x2190, '<-'],
  [0x2192, '->'],
  [0x2194, '<->'],
  [0x21d0, '<='],
  [0x21d2, '=>'],
  [0x21d4, '<=>'],
  [0x2264, '<='],
  [0x2265, '>='],
  [0x2260, '!='],
  [0x2212, '-'],
  [0x2010, '-'],
  [0x2011, '-'],
]);

/** Kann Helvetica im PDF dieses Zeichen setzen? Tab, Zeilenumbruch und Wagenruecklauf zaehlen dazu. */
function inWinAnsi(ch: string): boolean {
  const c = ch.codePointAt(0) ?? 0;
  return (
    c === 0x09 ||
    c === 0x0a ||
    c === 0x0d ||
    (c >= 0x20 && c <= 0x7e) ||
    (c >= 0xa0 && c <= 0xff) ||
    WIN_ANSI_EXTRA.has(c)
  );
}

/**
 * Text fuer das PDF (AUF-051). Das PDF setzt alles in Helvetica und kennt damit nur die Zeichen von Windows-1252.
 * Steht ein anderes Zeichen in einer Zeile, setzt jsPDF die ganze Zeile anders kodiert: Luecken zwischen den
 * Buchstaben, ein Pfeil wird zu "!'", die Zeile laeuft ueber den Rand. Darum: Pfeile und Vergleichszeichen ersetzen
 * ("->", "<="), Buchstaben mit Akzent auf den Grundbuchstaben bringen, andere Buchstaben und Ziffern als "?",
 * Symbole und Emoji weglassen. Gespeichert wird nichts davon; die App zeigt die Eintraege unveraendert.
 */
export function pdfSafeText(text: string): string {
  return Array.from(text, (ch) => {
    if (inWinAnsi(ch)) return ch;
    const ersatz = ERSATZ.get(ch.codePointAt(0) ?? 0);
    if (ersatz !== undefined) return ersatz;
    const basis = ch.normalize('NFKD').replace(/\p{M}/gu, '');
    if (basis !== '' && Array.from(basis).every(inWinAnsi)) return basis;
    return /[\p{L}\p{N}]/u.test(ch) ? '?' : '';
  }).join('');
}

/** Profil mit PDF-tauglichen Texten (AUF-051). */
export function pdfSafeProfile(profile: Profile): Profile {
  return {
    ...profile,
    vorname: pdfSafeText(profile.vorname),
    nachname: pdfSafeText(profile.nachname),
    personalnummer: pdfSafeText(profile.personalnummer),
    arbeitgeber: pdfSafeText(profile.arbeitgeber),
    abteilung: pdfSafeText(profile.abteilung),
  };
}

/** Beschaeftigung mit PDF-tauglichem Namen, Arbeitgeber, Personalnummer, Abteilung und Kontohinweis (AUF-051). */
export function pdfSafeEmployment(employment: Employment): Employment {
  return {
    ...employment,
    name: pdfSafeText(employment.name),
    arbeitgeber: pdfSafeText(employment.arbeitgeber),
    personalnummer: pdfSafeText(employment.personalnummer),
    abteilung: pdfSafeText(employment.abteilung),
    balanceNote: pdfSafeText(employment.balanceNote),
  };
}

/** Eintrag mit PDF-tauglicher Taetigkeit, Notiz und Veranlassung (AUF-051). */
export function pdfSafeEntry(entry: TimeEntry): TimeEntry {
  return {
    ...entry,
    activity: pdfSafeText(entry.activity),
    note: pdfSafeText(entry.note),
    ...(entry.overtimeAuthorization === undefined
      ? {}
      : { overtimeAuthorization: pdfSafeText(entry.overtimeAuthorization) }),
  };
}
