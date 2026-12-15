# Rakuta - Pi Coding Agent

[![npm version](https://img.shields.io/npm/v/rakuta-pi-sdk?style=flat-square)](https://www.npmjs.com/package/rakuta-pi-sdk)
[![license](https://img.shields.io/github/license/cotapelu/jf?style=flat-square)](LICENSE)

Rakuta là một coding agent mạnh mẽ, tích hợp các công cụ phát triển phần mềm AI‑ready. Xây dựng trên nền tảng Pi SDK.

> **Ghi chú thương hiệu (2026-12-14):** tên lệnh và văn bản hướng dẫn đã chuẩn hoá về `rakuta` (quyết định Cycle 32). Ba bề mặt *cố ý giữ* tên cũ `jf`: (1) đường dẫn cài đặt `github:cotapelu/jf` — vị trí repository thật; (2) format dữ liệu session `jf_tags` — đổi tên sẽ hỏng việc đọc session cũ đã lưu trên đĩa; (3) tên metric Prometheus `jf_command_*` — hợp đồng observability. Xem CHANGELOG.

## Tính năng chính

- Quản lý session và context compaction
- Indexer codebase với AST
- Skills engine và test generation
- Extensions framework (Git, …)
- Logging configurable

## Cài đặt

Cài đặt nhanh bằng npm (lệnh ngắn nhất):

<button onclick="navigator.clipboard.writeText('npm i -g github:cotapelu/jf');alert('Đã copy vào clipboard!')">📋 Copy lệnh</button>

```bash
npm i -g github:cotapelu/jf
```

Sau đó chạy:

```bash
rakuta --help
```

Hoặc cài với tag cụ thể (ví dụ v0.0.7):

<button onclick="navigator.clipboard.writeText('npm i -g github:cotapelu/jf#v0.0.7');alert('Đã copy vào clipboard!')">📋 Copy lệnh (v0.0.7)</button>

```bash
npm i -g github:cotapelu/jf#v0.0.7
```

## Cách dùng cơ bản

```bash
# Khởi động agent (interactive TUI)
rakuta

# Chạy prompt không tương tác (in kết quả rồi thoát)
rakuta --print "Tóm tắt repo này"

# Chạy prompt: interactive khi có TTY, print mode khi không
rakuta "Viết test cho src/cli"

# Tiếp tục session gần nhất của thư mục hiện tại
rakuta --continue

# Mở một session cụ thể
rakuta --session <id|path>
```

### Quản lý session từ CLI

```bash
# Liệt kê session của project hiện tại (thêm --all để xem mọi project)
rakuta session list
rakuta session list --all

# Xem chi tiết một session
rakuta session info <id>

# Tạo session mới (tuỳ chọn tên và tag)
rakuta session create
rakuta session create --name "feature-x" --tag work

# Đặt session làm session gần nhất (dùng cho `rakuta --continue`)
rakuta session switch <id>

# Đổi tên hiển thị của session
rakuta session rename <id> "tên mới"

# Gắn / gỡ tag của session
rakuta session tag <id> urgent
rakuta session tag <id> urgent --remove

# Xoá session (bắt buộc xác nhận --yes)
rakuta session delete <id> --yes
```

### Tuỳ chọn khác

```bash
rakuta --help      # hướng dẫn sử dụng
rakuta --version   # phiên bản đang cài
rakuta --mode json "prompt"   # xuất JSON event thay vì text
```

> Session có thể quản lý trực tiếp trong phiên tương tác bằng lệnh `/session` của Pi SDK.

## Phát triển

```bash
git clone https://github.com/cotapelu/jf.git
cd rakuta
npm install
npm run build
npm test
```

### Vòng lặp nhanh khi sửa code

Toàn bộ gate (`npm test`, ~3-4 phút với 3400+ test) chỉ cần cho
pre-commit/CI. Khi đang sửa một module, dùng các lệnh scope bằng cache:

```bash
npm run check                                   # vp check: lint + type ~0.6-1.4s
npm run test:file -- src/tests/extensions/context-logger.test.ts   # ~2-3s
```

Toolchain là Vite+ (`vp`): `lint`/`check` = oxlint + tsrs, `test` =
vitest 5 qua vp, `build` = `vp pack`. Toàn bộ gate (~3 phút) chỉ chạy ở
pre-commit/CI.

Lưu ý: KHÔNG dùng `vitest --no-isolate` hay `--pool=threads` để "cho
nhanh" — cả hai làm leak state giữa các test file và fail 9-25 test giả.

## API Compatibility

**APIs Used:**
- Pi SDK family: `@earendil-works/pi-coding-agent`, `@earendil-works/pi-ai`, `@earendil-works/pi-tui`
- Build: TypeScript, Vite, Vitest, ESLint, Prettier
- Runtime: Node.js 18+

**Deprecation Status:**
- No deprecated APIs in use. Dependencies are pinned in `package-lock.json` and updates are performed via `npm update` within semver ranges.

**Fallback Strategy:**
- Not applicable (no deprecated APIs). If future deprecations arise, we will use feature detection and polyfills where appropriate.

**Migration Plan:**
- Monthly check for outdated dependencies (`npm outdated`).
- Test new major versions in a feature branch before upgrading.
- Track migration tasks in GitHub Issues.

**Version Pinning:**
- Exact versions committed in `package-lock.json`.
- Update schedule: monthly or as needed for security patches.

## Observability

Master tool provides a built-in `master_tool.stats` command to retrieve executor metrics:

```bash
# Human-readable (default)
master_tool({ command: "master_tool.stats", args: {} })

# Machine-readable JSON
master_tool({ command: "master_tool.stats", args: { format: "json" } })
```

Metrics include registered commands, total executions, success rate, per‑command count & average duration, cache stats, and recent errors. Useful for SLO monitoring and capacity planning.

## Production Standards

Rakuta follows the **GOAL.md** production-readiness framework. See `GOAL.md` for the full specification.

- Quality gates: Functions ≤20 lines, Complexity ≤10, Coverage ≥80%
- Security: Input validation, parameterized queries, TLS 1.2+, JWT RS256, rate limiting
- Performance: p50<100ms, p99<200ms, 1000+ RPS
- Observability: Structured logs, metrics, tracing, health checks
- Resilience: Retry, timeout, circuit breaker, bulkhead, fallback
- Error handling: Format `[ERROR] Component Action - Reason - Suggestion`
- Concurrency safety: mutexes, atomic ops, deadlock avoidance

## Compliance

See `docs/COMPLIANCE.md` for the compliance matrix (GDPR, HIPAA, PCI, SOX, COPPA) and audit evidence.

## License

Apache License 2.0 - xem file [LICENSE](LICENSE).
