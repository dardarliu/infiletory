import { describe, it, expect } from "vitest";
import { formatSize, formatDate, timeRemaining } from "@/lib/format";

describe("formatSize", () => {
  it("formats bytes", () => {
    expect(formatSize(500)).toBe("500 B");
  });
  it("formats kilobytes", () => {
    expect(formatSize(1536)).toBe("1.5 KB");
  });
  it("formats megabytes", () => {
    expect(formatSize(5242880)).toBe("5.0 MB");
  });
  it("formats gigabytes", () => {
    expect(formatSize(2147483648)).toBe("2.0 GB");
  });
  it("handles zero", () => {
    expect(formatSize(0)).toBe("0 B");
  });
});

describe("formatDate", () => {
  it("formats ISO date string", () => {
    const result = formatDate("2026-07-04T00:00:00Z");
    expect(result).toBeTruthy();
    expect(typeof result).toBe("string");
  });
});

describe("timeRemaining", () => {
  it("shows expired for past dates", () => {
    expect(timeRemaining("2020-01-01T00:00:00Z")).toBe("expired");
  });
  it("shows days remaining for future dates", () => {
    const future = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
    expect(timeRemaining(future)).toBe("3d left");
  });
});
