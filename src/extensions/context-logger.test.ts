import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { join } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { appendFile } from "node:fs/promises";

vi.mock("node:fs", () => ({
  existsSync: vi.fn(() => true),
  mkdirSync: vi.fn(),
}));

vi.mock("node:fs/promises", () => ({
  appendFile: vi.fn(),
}));

vi.mock("@earendil-works/pi-coding-agent", () => ({
  getAgentDir: () => "/home/user/.rakuta",
}));

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import contextLogger from "./context-logger.js";

const mockExistsSync = vi.mocked(existsSync);
const mockMkdirSync = vi.mocked(mkdirSync);
const mockAppendFile = vi.mocked(appendFile);

function makePi(flagValue: string | undefined): ExtensionAPI {
  return {
    registerFlag: vi.fn(),
    getFlag: () => flagValue,
    on: vi.fn(),
  } as unknown as ExtensionAPI;
}

describe("context-logger extension", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockExistsSync.mockReturnValue(true);
    mockMkdirSync.mockImplementation(() => undefined);
    mockAppendFile.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("viết log entry khi contextLogFile được chỉ định", async () => {
    // Arrange
    const pi = makePi("/tmp/context.log");
    const event = {
      payload: {
        model: "claude-3",
        context: { messages: [{ role: "user", content: "hello" }] },
        options: { temperature: 0.7 },
      },
    };

    // Act
    contextLogger(pi);
    const handler = vi.mocked(pi.on).mock.calls.find(
      (call: unknown[]) => call[0] === "before_provider_request"
    )?.[1] as (evt: any) => Promise<void>;
    await handler(event);

    // Assert
    expect(mockAppendFile).toHaveBeenCalledTimes(1);
    const [file, content] = mockAppendFile.mock.calls[0];
    expect(file).toBe("/tmp/context.log");
    expect(JSON.parse(content as string)).toMatchObject({
      model: "claude-3",
      context: { messages: [{ role: "user", content: "hello" }] },
    });
  });

  it("không ghi log khi contextLogFile rỗng", async () => {
    // Arrange
    const pi = makePi("");
    const event = { payload: { model: "test" } };

    // Act
    contextLogger(pi);
    const handler = vi.mocked(pi.on).mock.calls.find(
      (call: unknown[]) => call[0] === "before_provider_request"
    )?.[1] as (evt: any) => Promise<void>;
    await handler(event);

    // Assert
    expect(mockAppendFile).not.toHaveBeenCalled();
  });

  it("không ghi log khi contextLogFile là 'false'", async () => {
    // Arrange
    const pi = makePi("false");
    const event = { payload: { model: "test" } };

    // Act
    contextLogger(pi);
    const handler = vi.mocked(pi.on).mock.calls.find(
      (call: unknown[]) => call[0] === "before_provider_request"
    )?.[1] as (evt: any) => Promise<void>;
    await handler(event);

    // Assert
    expect(mockAppendFile).not.toHaveBeenCalled();
  });

  it("tạo thư mục log nếu chưa tồn tại", async () => {
    // Arrange
    mockExistsSync.mockReturnValue(false);
    const pi = makePi("/tmp/new-dir/context.log");
    const event = { payload: { model: "test" } };

    // Act
    contextLogger(pi);
    const handler = vi.mocked(pi.on).mock.calls.find(
      (call: unknown[]) => call[0] === "before_provider_request"
    )?.[1] as (evt: any) => Promise<void>;
    await handler(event);

    // Assert
    expect(mockMkdirSync).toHaveBeenCalledWith("/tmp/new-dir", { recursive: true });
  });

  it("trả về object rỗng để extension discovery", () => {
    // Arrange
    const pi = makePi(undefined);

    // Act
    const result = contextLogger(pi);

    // Assert
    expect(result).toEqual({});
  });
});
