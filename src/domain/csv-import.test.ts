import { describe, expect, it } from 'vitest';
import { CSV_HEADER, csvImportQuestion, planCsvImport, type CsvImportPlan } from './csv-import';
import { defaultEmployment } from './employment';
import { netMs } from './time';
import type { TimeEntry } from './types';

const KOPF = CSV_HEADER.join(';');
const EMPS = [
  { ...defaultEmployment, id: 'emp-1', name: 'Hauptjob' },
  { ...defaultEmployment, id: 'emp-b', name: 'Nebenjob' },
];
const at = (tag: number, h: number, m: number) => new Date(2026, 9, tag, h, m).getTime();
const csv = (...zeilen: string[]) => [KOPF, ...zeilen].join('\r\n');

describe('CSV-Import (AUF-050)', () => {
  it('liest eine Zeile im Exportformat als manuellen Eintrag', () => {
    const plan = planCsvImport(csv('05.10.2026;16:30;18:30;15;1,75;erfasst;Nebenjob;Sitzung;Raum 2;'), EMPS, []);
    expect(plan.skipped).toEqual([]);
    expect(plan.entries).toEqual([
      {
        employmentId: 'emp-b',
        start: at(5, 16, 30),
        end: at(5, 18, 30),
        breakMinutes: 15,
        activity: 'Sitzung',
        note: 'Raum 2',
        source: 'manual',
        clockodo: null,
      },
    ]);
  });

  it('ein Ende vor dem Beginn gehoert zum Folgetag', () => {
    const plan = planCsvImport(csv('05.10.2026;22:00;02:00;0;4,00;manuell;Hauptjob;Nacht;;'), EMPS, []);
    expect(plan.entries[0].end).toBe(at(6, 2, 0));
    expect(netMs(plan.entries[0])).toBe(4 * 3_600_000);
  });

  it('Anfuehrungszeichen, Semikolon und Formelschutz kommen zurueck', () => {
    const zeile = '05.10.2026;08:00;09:00;0;1,00;manuell;Hauptjob;"a;b ""c""";\'-x;"per Mail; Chef"';
    const plan = planCsvImport('\uFEFF' + csv(zeile) + '\r\n', EMPS, []);
    expect(plan.skipped).toEqual([]);
    expect(plan.entries[0]).toMatchObject({
      activity: 'a;b "c"',
      note: '-x',
      overtimeAuthorization: 'per Mail; Chef',
    });
  });

  it('laesst ungueltige Zeilen mit Zeilennummer und Grund aus', () => {
    const plan = planCsvImport(
      csv(
        '05.10.2026;08:00;09:00;0;1,00;manuell;Verein;x;;',
        '31.02.2026;08:00;09:00;0;1,00;manuell;Hauptjob;x;;',
        '05.10.2026;08:00;09:00;60;0,00;manuell;Hauptjob;x;;',
        '05.10.2026;08:00;09:00;0;1,00;manuell;Hauptjob;x;',
        '',
      ),
      EMPS,
      [],
    );
    expect(plan.entries).toEqual([]);
    expect(plan.skipped).toEqual([
      { row: 2, reason: 'Beschaeftigung "Verein" gibt es nicht' },
      { row: 3, reason: 'Datum oder Uhrzeit ungueltig' },
      { row: 4, reason: 'Pause nicht kuerzer als der Eintrag' },
      { row: 5, reason: '9 statt 10 Spalten' },
    ]);
  });

  it('laesst Ueberschneidungen derselben Beschaeftigung aus, auch innerhalb der Datei', () => {
    const vorhanden = [
      {
        employmentId: 'emp-b',
        start: at(5, 10, 0),
        end: at(5, 12, 0),
        breakMinutes: 0,
        activity: 'alt',
        note: '',
        source: 'manual',
        createdAt: 1,
        updatedAt: 1,
      },
    ] as TimeEntry[];
    const plan = planCsvImport(
      csv(
        '05.10.2026;11:00;13:00;0;2,00;manuell;Nebenjob;a;;',
        '05.10.2026;11:00;13:00;0;2,00;manuell;Hauptjob;b;;',
        '05.10.2026;12:00;13:00;0;1,00;manuell;Nebenjob;c;;',
        '05.10.2026;12:30;14:00;0;1,50;manuell;Nebenjob;d;;',
      ),
      EMPS,
      vorhanden,
    );
    expect(plan.entries.map((e) => e.activity)).toEqual(['b', 'c']);
    expect(plan.skipped).toEqual([
      { row: 2, reason: 'ueberschneidet 05.10.2026 10:00-12:00' },
      { row: 5, reason: 'ueberschneidet 05.10.2026 12:00-13:00' },
    ]);
  });

  it('eine fremde Kopfzeile bricht ab', () => {
    expect(() => planCsvImport('Datum;Von;Bis\r\n05.10.2026;08:00;09:00', EMPS, [])).toThrow(/Kopfzeile/);
  });

  it('die Rueckfrage nennt Zahl, Summe und hoechstens zehn ausgelassene Zeilen', () => {
    const plan: CsvImportPlan = {
      entries: [
        {
          employmentId: 'emp-1',
          start: at(5, 8, 0),
          end: at(5, 9, 45),
          breakMinutes: 0,
          activity: '',
          note: '',
          source: 'manual',
          clockodo: null,
        },
      ],
      skipped: Array.from({ length: 12 }, (_, i) => ({ row: i + 2, reason: 'x' })),
    };
    const zeilen = csvImportQuestion(plan).split('\n');
    expect(zeilen[0]).toBe('1 Eintrag, zusammen 1:45 h, als "manuell".');
    expect(zeilen).toContain('Ausgelassen: 12');
    expect(zeilen).toContain('Zeile 11: x');
    expect(zeilen).not.toContain('Zeile 12: x');
    expect(zeilen[zeilen.length - 1]).toBe('... und 2 weitere');
  });
});
