import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, errorMessage, getMe, login, request } from '../src/api.ts';
import { clearSession, getSession, saveSession } from '../src/session.ts';
import { aneSession, stubFetch } from './helpers.ts';

beforeEach(() => {
  clearSession();
  localStorage.clear();
});

afterEach(() => vi.unstubAllGlobals());

function sentHeaders(fetchMock: ReturnType<typeof stubFetch>): Record<string, string> {
  return fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
}

describe('api', () => {
  it('calls the gateway under /api and sends the body as JSON', async () => {
    const fetchMock = stubFetch(200, aneSession());
    const session = await login('ane@example.com', 'secreto123');

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/auth/login');
    expect(init).toMatchObject({ method: 'POST', body: '{"email":"ane@example.com","password":"secreto123"}' });
    expect(sentHeaders(fetchMock)['Content-Type']).toBe('application/json');
    expect(session.user.name).toBe('Ane');
  });

  it('sends the token of the session', async () => {
    const session = aneSession();
    saveSession(session);
    const fetchMock = stubFetch(200, { ...session.user, profile: {} });

    await getMe();
    expect(sentHeaders(fetchMock).Authorization).toBe(`Bearer ${session.token}`);
  });

  it('sends no token without a session', async () => {
    const fetchMock = stubFetch(200, {});
    await request('GET', '/grants/search?q=becas');
    expect(sentHeaders(fetchMock).Authorization).toBeUndefined();
  });

  it('does not say "JSON" in a request without a body (Fastify answers 400)', async () => {
    const fetchMock = stubFetch(204);

    expect(await request('DELETE', '/favorites/1')).toBeUndefined();
    expect(sentHeaders(fetchMock)['Content-Type']).toBeUndefined();
    expect(fetchMock.mock.calls[0][1]?.body).toBeUndefined();
  });

  it('turns an error answer into an ApiError with its code', async () => {
    stubFetch(401, { error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } });

    const err = await login('ane@example.com', 'mala').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 401, code: 'INVALID_CREDENTIALS' });
    expect(errorMessage(err)).toBe('El email o la contraseña no son correctos.');
  });

  it('ends the session when the gateway refuses its token', async () => {
    saveSession(aneSession());
    stubFetch(401, { error: { code: 'UNAUTHORIZED', message: 'Authorization token expired' } });

    await expect(getMe()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(getSession()).toBeNull();
  });

  it('reports a network failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );

    const err = await getMe().catch((e: unknown) => e);
    expect(err).toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
    expect(errorMessage(err)).toContain('No se ha podido conectar');
  });

  it('has a generic message for unknown errors', () => {
    expect(errorMessage(new ApiError(500, 'INTERNAL_ERROR', 'x'))).toBe('Ha ocurrido un error inesperado.');
  });
});
