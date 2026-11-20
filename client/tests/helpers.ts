import { vi } from 'vitest';
import type { Session } from '../src/session.ts';

// A JWT-looking token: only the payload is read by the client (the gateway checks the rest).
export function fakeToken(payload: Record<string, unknown>): string {
  const base64url = (value: object) =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${base64url({ alg: 'HS256', typ: 'JWT' })}.${base64url(payload)}.signature`;
}

export const ANE = '11111111-1111-4111-8111-111111111111';

export function aneSession(exp = Math.floor(Date.now() / 1000) + 3600): Session {
  return {
    token: fakeToken({ sub: ANE, exp }),
    user: { id: ANE, email: 'ane@example.com', name: 'Ane', created_at: '2026-11-20T10:00:00.000Z' },
  };
}

// Replaces fetch with a function that answers `status` and `body`, and records the calls.
export function stubFetch(status: number, body?: unknown) {
  const fetchMock = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(body === undefined ? null : JSON.stringify(body), { status }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

// Waits for pending promises (a view that awaits the API).
export function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}
