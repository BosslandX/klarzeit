import { addDays } from 'date-fns';
import type { Employment } from './employment';
import { cleanOvertimeAuthorization } from './overtime-authorization';
import { formatClock, formatDate, formatDuration, MINUTE, netMs } from './time';
import type { TimeEntry } from './types';

/** Kopfzeile der Klarzeit-CSV, genau wie `entriesToCsv` in `src/db/backup.ts` sie schreibt (AUF-050). */
export const CSV_HEADER = [
  'Datum',
  'Start',
  'Ende',
  'Pause_min',
  'Dauer_h',
  'Quelle',
  'Beschaeftigung',
  'Taetigkeit',
  'Notiz',
  'Veranlassung',
] as const;

/** Ein Eintrag aus der CSV, noch ohne Datenbankfelder (AUF-050). */
export type CsvEntry = Omit<TimeEntry, 'id' | 'createdAt' | 'updatedAt'>;

/** Was der Import anlegt und welche Zeilen er warum auslaesst; `row` zaehlt ab 1, die Kopfzeile ist Zeile 1. */
export interface CsvImportPlan {
  entries: CsvEntry[];
  skipped: { row: number; reason: string }[];
}

/**
 * Zerlegt eine CSV mit Semikolon in Zeilen und Zellen (AUF-050). Eine Zelle in doppelten Anfuehrungszeichen darf
 * Semikolon, Zeilenumbruch und verdoppelte Anfuehrungszeichen tragen, wie `csvCell` in `src/db/backup.ts` sie
 * schreibt. Ein BOM am Anfang faellt weg, ebenso der Zeilenumbruch am Dateiende.
 */
export function splitCsv(text: string): string[][] {
  const src = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        cell += c;
      }
    } else if (c === '"' && cell === '') {
      quoted = true;
    } else if (c === ';') {
      row.push(cell);
      cell = '';
    } else if (c === '\r' || c === '\n') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += c;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/**
 * Prueft eine Klarzeit-CSV vor dem Import (AUF-050), rein und ohne zu speichern. Jede Zeile wird ein manueller
 * Eintrag ohne Clockodo-Auswahl, und zwar der Beschaeftigung, deren Name in "Beschaeftigung" steht (oder deren ID,
 * die der Export bei einer unbekannten Beschaeftigung schreibt). Liegt "Ende" nicht nach "Start", gehoert es zum
 * Folgetag, denn der Export traegt nur das Datum des Beginns. "Dauer_h" und "Quelle" liest der Import nicht.
 * Ausgelassen wird eine Zeile mit ungueltigem Wert oder unbekannter Beschaeftigung und eine, die sich mit einem
 * vorhandenen oder einem schon uebernommenen Eintrag derselben Beschaeftigung ueberschneidet. Eine fremde Kopfzeile
 * bricht ab.
 */
export function planCsvImport(
  text: string,
  employments: readonly Employment[],
  existing: readonly TimeEntry[],
): CsvImportPlan {
  const [header, ...rows] = splitCsv(text);
  if (header === undefined || header.join(';') !== CSV_HEADER.join(';')) {
    throw new Error('Keine Klarzeit-CSV: die Kopfzeile passt nicht.');
  }
  const entries: CsvEntry[] = [];
  const skipped: CsvImportPlan['skipped'] = [];
  rows.forEach((cells, i) => {
    const row = i + 2;
    if (cells.every((c) => c.trim() === '')) return;
    const parsed = entryFromCells(cells, employments);
    if (typeof parsed === 'string') {
      skipped.push({ row, reason: parsed });
      return;
    }
    const clash = [...existing, ...entries].find(
      (e) => e.employmentId === parsed.employmentId && e.start < parsed.end && parsed.start < e.end,
    );
    if (clash) {
      const when = `${formatDate(clash.start)} ${formatClock(clash.start)}-${formatClock(clash.end)}`;
      skipped.push({ row, reason: `ueberschneidet ${when}` });
      return;
    }
    entries.push(parsed);
  });
  return { entries, skipped };
}

/** Nimmt den Formelschutz von `csvCell` zurueck: ein vorangestelltes ' vor = + - @, Tab oder CR. */
function unescapeCell(cell: string): string {
  return /^'[=+\-@\t\r]/.test(cell) ? cell.slice(1) : cell;
}

/** Lokale Zeit aus "dd.MM.yyyy" und "HH:mm"; null bei ungueltigem Datum oder ungueltiger Uhrzeit. */
function localTime(date: string, clock: string): number | null {
  const d = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(date.trim());
  const c = /^(\d{2}):(\d{2})$/.exec(clock.trim());
  if (!d || !c) return null;
  const [day, month, year, hour, minute] = [d[1], d[2], d[3], c[1], c[2]].map(Number);
  if (hour > 23 || minute > 59) return null;
  const t = new Date(year, month - 1, day, hour, minute);
  return t.getFullYear() === year && t.getMonth() === month - 1 && t.getDate() === day ? t.getTime() : null;
}

/** Ein Eintrag aus den Zellen einer Zeile, sonst der Grund, warum nicht. */
function entryFromCells(cells: readonly string[], employments: readonly Employment[]): CsvEntry | string {
  if (cells.length !== CSV_HEADER.length) return `${cells.length} statt ${CSV_HEADER.length} Spalten`;
  const [datum, von, bis, pause, , , name, taetigkeit, notiz, veranlassung] = cells.map(unescapeCell);
  const start = localTime(datum, von);
  const endSameDay = localTime(datum, bis);
  if (start === null || endSameDay === null) return 'Datum oder Uhrzeit ungueltig';
  const end = endSameDay > start ? endSameDay : addDays(endSameDay, 1).getTime();
  if (!/^\d+$/.test(pause.trim())) return 'Pause ungueltig';
  const breakMinutes = Number(pause.trim());
  if (breakMinutes * MINUTE >= end - start) return 'Pause nicht kuerzer als der Eintrag';
  const key = name.trim();
  const byName = employments.filter((e) => e.name.trim() === key);
  if (byName.length > 1) return `Beschaeftigung "${key}" ist nicht eindeutig`;
  const employment = byName[0] ?? employments.find((e) => e.id === key);
  if (employment === undefined) return `Beschaeftigung "${key}" gibt es nicht`;
  const authorization = cleanOvertimeAuthorization(veranlassung);
  return {
    employmentId: employment.id,
    start,
    end,
    breakMinutes,
    activity: taetigkeit.trim(),
    note: notiz.trim(),
    source: 'manual',
    clockodo: null,
    ...(authorization === undefined ? {} : { overtimeAuthorization: authorization }),
  };
}

/** Text der Rueckfrage vor dem Import (AUF-050): Zahl und Summe, dazu hoechstens zehn ausgelassene Zeilen einzeln. */
export function csvImportQuestion(plan: CsvImportPlan): string {
  const n = plan.entries.length;
  const total = plan.entries.reduce((sum, e) => sum + netMs(e), 0);
  const head = `${n} ${n === 1 ? 'Eintrag' : 'Eintraege'}, zusammen ${formatDuration(total)}, als "manuell".`;
  if (plan.skipped.length === 0) return head;
  const shown = plan.skipped.slice(0, 10).map((s) => `Zeile ${s.row}: ${s.reason}`);
  const more = plan.skipped.length > 10 ? [`... und ${plan.skipped.length - 10} weitere`] : [];
  return [head, '', `Ausgelassen: ${plan.skipped.length}`, ...shown, ...more].join('\n');
}
