import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSession, getSession, onSessionChange, saveSession, tokenExpiry } from '../src/session.ts';
import { aneSession, fakeToken } from './helpers.ts';

beforeEach(() => {
  clearSession();
  localStorage.clear();
});

describe('session', () => {
  it('keeps the session in localStorage', () => {
    saveSession(aneSession());

    expect(getSession()?.user.name).toBe('Ane');
    expect(JSON.parse(localStorage.getItem('grantlens.session')!).user.email).toBe('ane@example.com');
  });

  it('forgets a session whose token has expired', () => {
    saveSession(aneSession(Math.floor(Date.now() / 1000) - 10));

    expect(getSession()).toBeNull();
    expect(localStorage.getItem('grantlens.session')).toBeNull();
  });

  it('tells the listeners when the user logs in and out', () => {
    const listener = vi.fn();
    const stop = onSessionChange(listener);

    saveSession(aneSession());
    clearSession();
    clearSession(); // nothing to clear: no call
    stop();

    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('reads the expiry date of a token', () => {
    expect(tokenExpiry(fakeToken({ sub: 'x', exp: 1800000000 }))).toBe(1800000000);
    expect(tokenExpiry('not-a-token')).toBeNull();
  });
});
