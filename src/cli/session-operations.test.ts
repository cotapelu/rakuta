import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { join } from "node:path";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { SessionManager } from "@earendil-works/pi-coding-agent";

// Mock SessionManager để tránh phụ thuộc vào SDK thật
vi.mock("@earendil-works/pi-coding-agent", () => ({
  SessionManager: {
    open: vi.fn(),
  },
}));

// Mock node:fs để readFileSync trả về header JSON hợp lệ
vi.mock("node:fs", () => ({
  ...(vi.importActual("node:fs") as Record<string, unknown>),
  existsSync: vi.fn(() => true),
  mkdirSync: vi.fn(),
  readFileSync: vi.fn(() => '{"id":"test-id","timestamp":"2024-01-01T12:00:00.000Z"}' + "\n"),
  renameSync: vi.fn(),
  rmSync: vi.fn(),
  writeFileSync: vi.fn(),
  promises: {
    mkdir: vi.fn(),
    readFile: vi.fn(() => '{"id":"test-id","timestamp":"2024-01-01T12:00:00.000Z"}' + "\n"),
    writeFile: vi.fn(),
    rename: vi.fn(),
    rm: vi.fn(),
    access: vi.fn(),
    stat: vi.fn(() => ({ mtimeMs: 1234567890 })),
    utimes: vi.fn(),
  },
}));

import { existsSync, mkdirSync as fsMkdirSync, readFileSync as fsReadFileSync, renameSync, rmSync as fsRmSync, writeFileSync as fsWriteFileSync } from "node:fs";

const mockOpen = vi.mocked(SessionManager.open);

describe("createSession", () => {
  const testDir = "/tmp/test-sessions";
  const originalCwd = process.cwd();

  beforeEach(() => {
    vi.clearAllMocks();
    process.chdir("/tmp");
    vi.mocked(existsSync).mockReturnValue(true);
    vi.mocked(fsReadFileSync).mockReturnValue('{"id":"test-id","timestamp":"2024-01-01T12:00:00.000Z"}' + "\n");
  });

  afterEach(() => {
    process.chdir(originalCwd);
    rmSync(testDir, { recursive: true, force: true });
  });

  it("tạo session thành công với tên và tags", async () => {
    // Arrange
    vi.mocked(fsMkdirSync).mockImplementation(() => undefined);
    const mockId = "test-id-123";

    mockOpen.mockReturnValue({
      getSessionId: () => mockId,
      setSessionFile: vi.fn(),
      appendSessionInfo: vi.fn(),
      appendCustomEntry: vi.fn(),
    } as any);

    vi.spyOn(Date, "now").mockReturnValue(new Date("2024-01-01T12:00:00.000Z").getTime());

    // Act
    const { createSession } = await import("./session-operations.js");
    const result = await createSession({
      cwd: "/tmp",
      sessionDir: testDir,
      name: "My Session",
      tags: ["tag1", "tag2"],
    });

    // Assert
    expect(result.id).toBe(mockId);
    expect(result.filePath).toContain(mockId);
    expect(result.filePath).toMatch(/\.jsonl$/);
    expect(result.tags).toEqual(["tag1", "tag2"]);
    expect(mockOpen).toHaveBeenCalledTimes(1);
  });

  it("tạo session không có tên và tags", async () => {
    // Arrange
    vi.mocked(fsMkdirSync).mockImplementation(() => undefined);
    const mockId = "test-id-456";

    mockOpen.mockReturnValue({
      getSessionId: () => mockId,
      setSessionFile: vi.fn(),
      appendSessionInfo: vi.fn(),
      appendCustomEntry: vi.fn(),
    } as any);

    vi.spyOn(Date, "now").mockReturnValue(new Date("2024-01-02T08:30:00.000Z").getTime());

    // Act
    const { createSession } = await import("./session-operations.js");
    const result = await createSession({
      cwd: "/tmp",
      sessionDir: testDir,
    });

    // Assert
    expect(result.id).toBe(mockId);
    expect(result.tags).toEqual([]);
    expect(result.filePath).toContain(mockId);
  });

  it("normalise tags (loại trùng, trim)", async () => {
    // Arrange
    vi.mocked(fsMkdirSync).mockImplementation(() => undefined);
    const mockId = "test-id-789";

    mockOpen.mockReturnValue({
      getSessionId: () => mockId,
      setSessionFile: vi.fn(),
      appendSessionInfo: vi.fn(),
      appendCustomEntry: vi.fn(),
    } as any);

    vi.spyOn(Date, "now").mockReturnValue(new Date("2024-01-03T09:00:00.000Z").getTime());

    // Act
    const { createSession } = await import("./session-operations.js");
    const result = await createSession({
      cwd: "/tmp",
      sessionDir: testDir,
      name: "",
      tags: ["  tag1  ", "tag1", "tag2", "", "TAG2"],
    });

    // Assert - tag normalization không case-insensitive (TAG2 ≠ tag2)
    expect(result.tags).toEqual(["tag1", "tag2", "TAG2"]);
  });

  it("tạo thư mục session nếu chưa tồn tại", async () => {
    // Arrange
    const newDir = join(testDir, "new-subdir");
    const mockId = "test-id-new";

    mockOpen.mockReturnValue({
      getSessionId: () => mockId,
      setSessionFile: vi.fn(),
      appendSessionInfo: vi.fn(),
      appendCustomEntry: vi.fn(),
    } as any);

    vi.spyOn(Date, "now").mockReturnValue(new Date("2024-01-04T10:00:00.000Z").getTime());

    // Act
    const { createSession } = await import("./session-operations.js");
    const result = await createSession({
      cwd: "/tmp",
      sessionDir: newDir,
    });

    // Assert
    expect(result.id).toBe(mockId);
    expect(result.filePath).toContain(newDir);
  });
});
