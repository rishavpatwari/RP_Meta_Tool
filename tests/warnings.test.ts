import { describe, expect, it } from 'vitest';
import { checkWording, lengthNotes } from '@/lib/warnings';

describe('wording warnings', () => {
  it('flags cure and guarantee words', () => {
    const w = checkWording('This herbal tea cures sugar, guaranteed!');
    expect(w.map(x => x.term)).toEqual(expect.arrayContaining(['cure', 'guaranteed / 100%']));
  });
  it('flags personal-attribute questions', () => {
    expect(checkWording('Do you have diabetes?').map(x => x.term)).toContain('personal attributes');
  });
  it('flags Hindi cure wording', () => {
    expect(checkWording('शुगर का इलाज').length).toBeGreaterThan(0);
  });
  it('leaves supportive wording alone', () => {
    expect(checkWording('Supports healthy blood sugar levels as part of a balanced diet')).toEqual([]);
  });
  it('adds brand words, case-insensitive, once each', () => {
    expect(checkWording('Try our DETOX kit', ['detox', 'Detox'])).toHaveLength(1);
  });
  it('notes long text but never blocks', () => {
    expect(lengthNotes({ primaryText: 'x'.repeat(130), headline: 'short', description: '' })).toHaveLength(1);
  });
});
