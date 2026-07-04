const API_URL = process.env.NEXT_PUBLIC_API_URL!;
const AUTH_URL = process.env.NEXT_PUBLIC_AUTH_URL!;

let accessToken: string | null = null;

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken() {
  return accessToken;
}

function getDeviceId(): string {
  let id = localStorage.getItem("device_id");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("device_id", id);
  }
  return id;
}

async function refreshAccessToken(): Promise<string | null> {
  const res = await fetch(`${AUTH_URL}/api/v1/refresh`, {
    method: "POST",
    credentials: "include",
  });
  if (!res.ok) return null;
  const data = await res.json();
  accessToken = data.access_token;
  return accessToken;
}

export async function api(path: string, options: RequestInit = {}): Promise<Response> {
  if (!accessToken) {
    const refreshed = await refreshAccessToken();
    if (!refreshed) throw new Error("not_authenticated");
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${accessToken}`,
    "X-Device-ID": getDeviceId(),
    ...(options.headers as Record<string, string> || {}),
  };

  let res = await fetch(`${API_URL}${path}`, { ...options, headers });

  if (res.status === 401) {
    const refreshed = await refreshAccessToken();
    if (!refreshed) throw new Error("not_authenticated");
    headers.Authorization = `Bearer ${accessToken}`;
    res = await fetch(`${API_URL}${path}`, { ...options, headers });
  }

  return res;
}

export async function login(email: string, password: string) {
  const res = await fetch(`${AUTH_URL}/api/v1/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ email, password }),
  });

  if (!res.ok) {
    const data = await res.json().catch(() => null);
    const err = new Error(data?.message || "Login failed") as any;
    err.code = data?.error;
    throw err;
  }

  const data = await res.json();
  accessToken = data.access_token;
  return data;
}

export async function register(email: string, password: string, username?: string) {
  const res = await fetch(`${AUTH_URL}/api/v1/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ email, password, username }),
  });

  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.message || "Registration failed");
  }

  const data = await res.json();
  return data;
}

export async function logout() {
  // Remove current device (revokes all its sources)
  const deviceId = localStorage.getItem("device_id");
  if (deviceId && accessToken) {
    await api(`/api/devices/${deviceId}`, { method: "DELETE" }).catch(() => {});
  }
  localStorage.removeItem("device_id");

  await fetch(`${AUTH_URL}/api/v1/logout`, {
    method: "POST",
    credentials: "include",
  }).catch(() => {});
  accessToken = null;
}
