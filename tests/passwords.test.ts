import { describe, expect, it } from 'vitest';
import { hashPassword, readSession, signSession, verifyPassword } from '@/lib/passwords';
import { safeKey } from '@/lib/storage';

describe('logins', () => {
  it('hashes and checks passwords', () => {
    const h = hashPassword('correct horse');
    expect(verifyPassword('correct horse', h)).toBe(true);
    expect(verifyPassword('wrong', h)).toBe(false);
  });
  it('signs sessions and rejects tampering or expiry', () => {
    const secret = 'x'.repeat(40);
    const t = signSession({ uid: 'u1', exp: Date.now() + 1000 }, secret);
    expect(readSession(t, secret)?.uid).toBe('u1');
    expect(readSession(t + 'a', secret)).toBeNull();
    expect(readSession(t, 'y'.repeat(40))).toBeNull();
    expect(readSession(signSession({ uid: 'u1', exp: 1 }, secret), secret)).toBeNull();
  });
});

describe('storage keys', () => {
  it('rejects paths that leave the storage folder', () => {
    expect(safeKey('brands/av/assets/ab/abc.jpg')).toBe('brands/av/assets/ab/abc.jpg');
    expect(() => safeKey('../etc/passwd')).toThrow();
    expect(() => safeKey('/abs/path')).toThrow();
  });
});
