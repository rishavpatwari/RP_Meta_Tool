import { describe, expect, it, afterEach } from 'vitest';
import { tokenFrom, tokenShapeProblem } from '@/lib/meta';

describe('Meta token from the server settings', () => {
  afterEach(() => { delete process.env.T_TEST; });
  it('drops spaces, line breaks and quotes around it', () => {
    process.env.T_TEST = '  "EAAabc123"\n';
    expect(tokenFrom('T_TEST')).toBe('EAAabc123');
  });
  it('is null when missing or empty', () => {
    expect(tokenFrom('T_TEST')).toBeNull();
    process.env.T_TEST = ' \n';
    expect(tokenFrom('T_TEST')).toBeNull();
  });
  it('spots values that are not an access token', () => {
    expect(tokenShapeProblem('EAAGabcDEF123')).toBeNull();
    expect(tokenShapeProblem('1234567890')).toMatch(/app ID/);
    expect(tokenShapeProblem('0123456789abcdef0123456789abcdef')).toMatch(/app secret/);
    expect(tokenShapeProblem('123|abc')).toMatch(/app token/);
    expect(tokenShapeProblem('EAA abc')).toMatch(/space/);
    expect(tokenShapeProblem('xyz')).toMatch(/start with/);
  });
});
