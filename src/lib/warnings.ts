/**
 * Wording checks are WARNINGS ONLY. Nothing here blocks an ad: the reviewer decides.
 * The list holds words and patterns Meta's ad review often rejects for health products,
 * plus any extra words a brand adds in Settings.
 */
export type WordingWarning = { term: string; reason: string };

type Rule = { pattern: RegExp; term: string; reason: string };

const RULES: Rule[] = [
  { pattern: /\bcure[sd]?\b|\bcuring\b/i, term: 'cure', reason: 'Cure claims are often rejected by Meta' },
  { pattern: /\breverse[sd]?\b|\breversal\b/i, term: 'reverse', reason: 'Reversal claims are often rejected by Meta' },
  { pattern: /\bguarantee[sd]?\b|\b100\s?%/i, term: 'guaranteed / 100%', reason: 'Guaranteed results are often rejected by Meta' },
  { pattern: /\bpermanent(ly)?\b/i, term: 'permanent', reason: 'Permanent-result claims are often rejected' },
  { pattern: /\bno (more )?(medicine|medicines|tablets|insulin)\b/i, term: 'no more medicine', reason: 'Telling people to stop medicine is often rejected' },
  { pattern: /\bbefore\s*(and|&|\/)\s*after\b/i, term: 'before and after', reason: 'Before-and-after content is rejected by Meta' },
  { pattern: /\bin\s+\d+\s+(days?|weeks?)\b/i, term: 'results in N days', reason: 'Time-bound results are often rejected' },
  { pattern: /\bdo you (have|suffer)|\bare you (diabetic|obese|overweight)\b|\byour (diabetes|sugar|bp|blood pressure|cholesterol)\b/i, term: 'personal attributes', reason: 'Text that assumes the viewer has a condition breaks Meta\u2019s personal attributes policy' },
  { pattern: /\b(miracle|magic)\b/i, term: 'miracle / magic', reason: 'Miracle claims are often rejected' },
  { pattern: /\bdoctor[s]? (recommend|approved)|\bclinically proven\b/i, term: 'doctor approved / clinically proven', reason: 'Needs proof on file; Meta may ask for it' },
  // Hindi
  { pattern: /इलाज|जड़ से|हमेशा के लिए|गारंटी|दवा (छोड़|बंद)/, term: 'इलाज / जड़ से / गारंटी', reason: 'Cure or guarantee wording in Hindi is often rejected' }
];

export function checkWording(text: string, extraWords: string[] = []): WordingWarning[] {
  const found: WordingWarning[] = [];
  const seen = new Set<string>();
  const t = String(text || '');
  for (const r of RULES) {
    if (r.pattern.test(t) && !seen.has(r.term)) {
      seen.add(r.term);
      found.push({ term: r.term, reason: r.reason });
    }
  }
  for (const w of extraWords) {
    const word = w.trim();
    if (!word || seen.has(word.toLowerCase())) continue;
    if (t.toLowerCase().includes(word.toLowerCase())) {
      seen.add(word.toLowerCase());
      found.push({ term: word, reason: 'On this brand\u2019s warning list' });
    }
  }
  return found;
}

/** Meta shows about 125 characters of primary text before "See more"; headlines are cut near 40. */
export function lengthNotes(copy: { primaryText: string; headline: string; description: string }): string[] {
  const notes: string[] = [];
  if (copy.primaryText.length > 125) notes.push(`Primary text is ${copy.primaryText.length} characters; about 125 show before "See more".`);
  if (copy.headline.length > 40) notes.push(`Headline is ${copy.headline.length} characters; it may be cut after about 40.`);
  if (copy.description.length > 30) notes.push(`Description is ${copy.description.length} characters; it may be cut after about 30.`);
  return notes;
}
