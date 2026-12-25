export const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || '/api/v1';

export interface ApiHealth {
  status: string;
  service: string;
  version: string;
  storage_driver: string;
  persistence_mode?: string;
  database_connected: boolean;
  database_used_for_application_state?: boolean;
  payment_provider: string;
  timestamp: string;
}

export function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null;
  return window.localStorage.getItem('zy4_access_token');
}

export function setStoredToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  if (token) window.localStorage.setItem('zy4_access_token', token);
  else window.localStorage.removeItem('zy4_access_token');
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token && !headers.Authorization) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    credentials: 'include',
    cache: 'no-store',
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `API request failed (${res.status})`);
  }
  return data as T;
}

export function getApiHealth(): Promise<ApiHealth> {
  return apiFetch<ApiHealth>('/health');
}
