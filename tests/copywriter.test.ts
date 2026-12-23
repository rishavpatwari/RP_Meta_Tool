import { describe, expect, it } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import { ClaudeWriter, DemoWriter, cleanDrafts, copyPrompt, draftCount, type CopyRequest } from '@/lib/ai/copywriter';

const req: CopyRequest = {
  brandName: 'AkshayaVeda',
  voice: 'Warm and plain',
  product: {
    title: 'Madhu Care',
    description: 'Ayurvedic capsule with Karela and Jamun.',
    price: '₹899',
    compareAt: '₹1,299',
    heroIngredients: ['Karela', 'Jamun'],
    claimsToTest: ['Supports healthy sugar levels'],
    audienceNotes: 'Adults over 40',
    url: null
  },
  languages: ['English', 'Hindi'],
  angles: ['Ingredients'],
  perAngle: 2
};

function fakeClient(responses: unknown[]) {
  const calls: Record<string, unknown>[] = [];
  const client = {
    beta: {
      messages: {
        parse: async (params: Record<string, unknown>) => {
          calls.push(params);
          return responses.shift();
        }
      }
    }
  } as unknown as Anthropic;
  return { client, calls };
}

const good = {
  stop_reason: 'end_turn',
  parsed_output: {
    drafts: [
      { language: 'English', angle: 'Ingredients', headline: 'Karela and Jamun daily', primaryText: 'Karela and Jamun in one capsule.', description: '', cta: 'ORDER_NOW', backTranslation: 'ignored', claimsUsed: ['Supports healthy sugar levels', 'made up claim'] },
      { language: 'hindi', angle: 'ingredients', headline: 'करेला और जामुन', primaryText: 'एक कैप्सूल में करेला और जामुन।', description: '', cta: 'NOT_A_CTA', backTranslation: 'Karela and Jamun in one capsule.', claimsUsed: [] },
      { language: 'Tamil', angle: 'Ingredients', headline: 'x', primaryText: 'not asked for', description: '', cta: 'ORDER_NOW', backTranslation: null, claimsUsed: [] }
    ]
  }
};

describe('AI copy', () => {
  it('builds a prompt with the claims, offer rule and count', () => {
    const p = copyPrompt(req);
    expect(p).toContain('Supports healthy sugar levels');
    expect(p).toContain('Do not mention discounts');
    expect(p).toContain('4 drafts in all');
    expect(draftCount(req)).toBe(4);
  });

  it('keeps only asked-for languages and angles, known claims and valid buttons', () => {
    const out = cleanDrafts(good.parsed_output.drafts, req);
    expect(out).toHaveLength(2);
    expect(out[0].backTranslation).toBeNull();
    expect(out[0].claimsUsed).toEqual(['Supports healthy sugar levels']);
    expect(out[1].language).toBe('Hindi');
    expect(out[1].cta).toBe('ORDER_NOW');
    expect(out[1].backTranslation).toContain('Karela');
  });

  it('calls Claude with structured output, effort and fallbacks', async () => {
    const { client, calls } = fakeClient([good]);
    const out = await new ClaudeWriter(client).writeCopy(req);
    expect(out).toHaveLength(2);
    const call = calls[0] as { model: string; fallbacks: string; output_config: { effort: string; format: unknown } };
    expect(call.model).toBe('claude-opus-5-6');
    expect(call.fallbacks).toBe('default');
    expect(call.output_config.effort).toBe('medium');
    expect(call.output_config.format).toBeTruthy();
  });

  it('retries once when the output does not match the schema', async () => {
    const { client, calls } = fakeClient([{ stop_reason: 'schema_enforcement_failed', parsed_output: null }, good]);
    const out = await new ClaudeWriter(client).writeCopy(req);
    expect(calls).toHaveLength(2);
    expect(out).toHaveLength(2);
  });

  it('explains a refusal instead of saving anything', async () => {
    const { client } = fakeClient([{ stop_reason: 'refusal', parsed_output: null }]);
    await expect(new ClaudeWriter(client).writeCopy(req)).rejects.toThrow(/declined/);
  });

  it('refuses requests for too many drafts before calling Claude', async () => {
    const { client, calls } = fakeClient([]);
    await expect(new ClaudeWriter(client).writeCopy({ ...req, angles: ['A', 'B', 'C', 'D'], perAngle: 3 })).rejects.toThrow(/12 drafts or fewer/);
    expect(calls).toHaveLength(0);
  });

  it('demo writer fills every combination with labelled sample text', async () => {
    const out = await new DemoWriter().writeCopy(req);
    expect(out).toHaveLength(4);
    expect(out.every(d => /Demo|डेमो/.test(d.primaryText))).toBe(true);
    expect(out.filter(d => d.language === 'Hindi').every(d => d.backTranslation)).toBe(true);
  });
});

import { GeminiWriter, geminiSchema, writerKind, copySchema } from '@/lib/ai/copywriter';
import { z } from 'zod';

function fakeGemini(responses: unknown[]) {
  const calls: Record<string, unknown>[] = [];
  const client = {
    models: {
      generateContent: async (params: Record<string, unknown>) => {
        calls.push(params);
        return responses.shift();
      }
    }
  } as unknown as ConstructorParameters<typeof GeminiWriter>[0];
  return { client, calls };
}

const geminiDrafts = { drafts: good.parsed_output.drafts.map(d => ({ ...d, cta: 'ORDER_NOW', backTranslation: d.backTranslation ?? '' })) };
const geminiGood = { text: JSON.stringify(geminiDrafts), candidates: [{ finishReason: 'STOP' }] };

describe('Gemini on Vertex AI', () => {
  it('is picked by AI_PROVIDER=gemini only when a project is set', () => {
    expect(writerKind({ AI_PROVIDER: 'gemini', GOOGLE_CLOUD_PROJECT: 'rp-meta-tool-2026' })).toBe('gemini');
    expect(writerKind({ AI_PROVIDER: 'gemini' })).toBe('demo');
    expect(writerKind({ ANTHROPIC_API_KEY: 'x' })).toBe('claude');
    expect(writerKind({})).toBe('demo');
  });

  it('sends the same rules with a JSON schema Gemini accepts', async () => {
    const { client, calls } = fakeGemini([geminiGood]);
    const out = await new GeminiWriter(client).writeCopy(req);
    expect(out).toHaveLength(2);
    expect(out[1].backTranslation).toContain('Karela');
    const call = calls[0] as { model: string; contents: string; config: { systemInstruction: string; responseMimeType: string; responseJsonSchema: unknown } };
    expect(call.model).toBe('gemini-3.8-flash');
    expect(call.config.systemInstruction).toContain('Do not invent other health claims');
    expect(call.config.responseMimeType).toBe('application/json');
    expect(JSON.stringify(call.config.responseJsonSchema)).not.toContain('null');
    expect(call.contents).toContain('Supports healthy sugar levels');
  });

  it('retries once on broken JSON, then gives up with a plain message', async () => {
    const ok = fakeGemini([{ text: '{not json', candidates: [{ finishReason: 'STOP' }] }, geminiGood]);
    expect(await new GeminiWriter(ok.client).writeCopy(req)).toHaveLength(2);
    const bad = fakeGemini([{ text: '{}', candidates: [{ finishReason: 'STOP' }] }, { text: '{}', candidates: [{ finishReason: 'STOP' }] }]);
    await expect(new GeminiWriter(bad.client).writeCopy(req)).rejects.toThrow(/wrong shape/);
  });

  it('explains a safety block instead of saving anything', async () => {
    const { client } = fakeGemini([{ text: '', candidates: [{ finishReason: 'SAFETY' }] }]);
    await expect(new GeminiWriter(client).writeCopy(req)).rejects.toThrow(/declined/);
  });

  it('turns nullable types into plain ones', () => {
    const js = z.toJSONSchema(copySchema);
    expect(JSON.stringify(js)).toContain('"null"');
    expect(JSON.stringify(geminiSchema(js))).not.toContain('"null"');
  });
});
