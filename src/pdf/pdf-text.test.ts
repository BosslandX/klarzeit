import { describe, expect, it } from 'vitest';
import { defaultEmployment } from '../domain/employment';
import type { Profile, TimeEntry } from '../domain/types';
import { pdfSafeEmployment, pdfSafeEntry, pdfSafeProfile, pdfSafeText } from './pdf-text';

describe('Text fuer das PDF (AUF-051)', () => {
  it('laesst Windows-1252 unveraendert', () => {
    const text = 'Gr\u00fc\u00dfe \u00e4\u00f6\u00fc \u20ac 5 \u201eSitzung\u201c \u2013 \u00a7 3 \u2026 \u00b0 \u00bd';
    expect(pdfSafeText(text)).toBe(text);
  });

  it('ersetzt Pfeile und Vergleichszeichen', () => {
    expect(pdfSafeText('Directus 11.17.2 \u2192 12.5.0')).toBe('Directus 11.17.2 -> 12.5.0');
    expect(pdfSafeText('a \u2264 b \u2212 c')).toBe('a <= b - c');
  });

  it('Akzente auf den Grundbuchstaben, fremde Buchstaben als ?, Symbole und Emoji weg', () => {
    expect(pdfSafeText('Dvo\u0159\u00e1k \u0141ukasz')).toBe('Dvor\u00e1k ?ukasz');
    expect(pdfSafeText('Server-Repo \u2691 \ud83d\ude00!')).toBe('Server-Repo  !');
  });

  it('Profil, Beschaeftigung und Eintrag: nur die Texte, alles andere bleibt', () => {
    const profil: Profile = {
      vorname: 'Ana',
      nachname: 'Dvo\u0159ak',
      personalnummer: 'P\u21921',
      arbeitgeber: 'Firma \u2691',
      abteilung: 'IT',
    };
    expect(pdfSafeProfile(profil)).toEqual({
      vorname: 'Ana',
      nachname: 'Dvorak',
      personalnummer: 'P->1',
      arbeitgeber: 'Firma ',
      abteilung: 'IT',
    });
    const emp = {
      ...defaultEmployment,
      name: 'Neben\u2192job',
      arbeitgeber: 'A \u2192 B',
      personalnummer: '7',
      abteilung: '\u0141',
      balanceNote: 'x \u2265 y',
    };
    expect(pdfSafeEmployment(emp)).toEqual({
      ...emp,
      name: 'Neben->job',
      arbeitgeber: 'A -> B',
      abteilung: '?',
      balanceNote: 'x >= y',
    });
    const eintrag: TimeEntry = {
      employmentId: 'emp-1',
      start: 1,
      end: 2,
      breakMinutes: 0,
      activity: 'a \u2192 b',
      note: '\u2691',
      source: 'manual',
      createdAt: 0,
      updatedAt: 0,
      overtimeAuthorization: 'per \u2192 Mail',
    };
    expect(pdfSafeEntry(eintrag)).toEqual({
      ...eintrag,
      activity: 'a -> b',
      note: '',
      overtimeAuthorization: 'per -> Mail',
    });
  });
});
