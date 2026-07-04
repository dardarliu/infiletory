import { describe, it, expect, vi, beforeEach } from "vitest";

vi.stubGlobal("localStorage", {
  store: {} as Record<string, string>,
  getItem(key: string) { return this.store[key] || null; },
  setItem(key: string, val: string) { this.store[key] = val; },
  removeItem(key: string) { delete this.store[key]; },
});

vi.stubEnv("NEXT_PUBLIC_API_URL", "http://localhost:8080");
vi.stubEnv("NEXT_PUBLIC_AUTH_URL", "https://auth.example.com");

describe("api module", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.store = {};
  });

  it("generates device_id in localStorage if missing", async () => {
    vi.stubGlobal("crypto", { randomUUID: () => "test-uuid" });
    const { setAccessToken } = await import("@/lib/api");
    setAccessToken("fake-token");

    const mockFetch = vi.fn().mockResolvedValue({ status: 200, ok: true, json: async () => ({}) });
    vi.stubGlobal("fetch", mockFetch);

    const { api } = await import("@/lib/api");
    await api("/api/devices");

    expect(localStorage.store["device_id"]).toBeDefined();
    expect(mockFetch).toHaveBeenCalledWith(
      "http://localhost:8080/api/devices",
      expect.objectContaining({
        headers: expect.objectContaining({
          "X-Device-ID": expect.any(String),
          Authorization: "Bearer fake-token",
        }),
      })
    );
  });
});
