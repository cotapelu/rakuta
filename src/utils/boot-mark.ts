/**
 * Boot marker: in ra stderr thời gian từng đoạn.
 * Format: [BOOT-MARK] <module> booted at <tong tu 0> ms
 * Sau khi xong, chỉ cần xóa dòng gọi bootMark(...) là hết.
 */

const _start = process.hrtime.bigint();

const AFTER_PREFIX = "after-";
const BEFORE_PREFIX = "before-";
const START_SUFFIX = "-start";
const MS_PER_NS = 1_000_000;

/** Chuẩn hóa label thành tên module dễ đọc. */
function formatLabel(label: string): string {
  if (label.startsWith(AFTER_PREFIX)) return `${label.slice(AFTER_PREFIX.length)} booted at`;
  if (label.startsWith(BEFORE_PREFIX)) return `${label.slice(BEFORE_PREFIX.length)} booted at`;
  if (label.endsWith(START_SUFFIX)) return `${label.slice(0, -START_SUFFIX.length)} booted at`;
  if (label === "factory-start") return "factory booted at";
  if (label === "createRuntime-start") return "createRuntime booted at";
  if (label === "runAgent-start") return "runAgent booted at";
  if (label === "parseAgentCommand-after-import-sdk") return "sdk booted at";
  if (label === "after-import-index") return "index booted at";
  if (label.startsWith("detect")) return `${label} booted at`;
  return `${label} booted at`;
}

export function bootMark(label: string): void {
  const now = process.hrtime.bigint();
  const fromStart = Number(now - _start) / MS_PER_NS;
  process.stderr.write(
    `[BOOT-MARK] ${formatLabel(label)}: ${fromStart.toFixed(1)} ms\n`
  );
}
