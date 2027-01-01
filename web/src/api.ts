export interface User {
  id: number;
  username: string;
  displayName: string;
  role: 'admin' | 'author' | 'tester';
  active?: boolean;
}

export async function api<T = unknown>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && path !== '/login') window.dispatchEvent(new Event('signed-out'));
    throw new Error(data?.message ?? 'The server could not be reached');
  }
  return data as T;
}
