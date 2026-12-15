# TODO: Port full vendor/tau/ sang src/

Quy tắc: KHÔNG BỎ DÒNG CODE NÀO. Kiểm tra nguồn (vendor/tau/) và đích (src/) trước khi copy. Nếu cấu trúc thư mục khác, đặt ở vị trí tương ứng trong src/ và điều chỉnh import paths.

## Nhóm 1: Core & Entry (ĐÃ KIỂM TRA)
- [x] cli.ts (3 dòng) → src/cli.ts
- [x] main.ts (106 dòng) → src/main.ts
- [x] tools/builtin-tools.ts → src/tools/builtin-tools.ts
- [x] addon/index.ts → src/index.ts
- [x] addon/registry.ts → gộp vào src/index.ts
- [x] addon/logger.ts → src/logger.ts (refactor: stderr, tag, Error flatten)
- [x] addon/runtime-context.ts → src/runtime/context.ts
- [x] addon/types/extensions.d.ts → src/types/extensions.d.ts

## Nhóm 2: Extensions factory & core (ĐÃ KIỂM TRA)
- [x] addon/extensions/index.ts → src/extensions/index.ts
- [x] addon/extensions/factory.ts → src/extensions/factory.ts (thêm safeRegister, master-tool)
- [x] addon/extensions/context-logger.ts → src/extensions/context-logger.ts
- [x] addon/extensions/piclaw-header.ts → src/extensions/piclaw-header.ts
- [x] addon/extensions/hooks/auto-compact-85.ts → src/extensions/hooks/auto-compact-85.ts
- [x] addon/extensions/hooks/auto-continue.ts → src/extensions/hooks/auto-continue.ts + auto-continue-controller.ts + auto-continue-reminder.ts (refactor)
- [x] addon/extensions/keybinding/keybinding-extension.ts → src/extensions/keybinding/keybinding-extension.ts

## Nhóm 3: Providers (ĐÃ KIỂM TRA)
- [x] addon/extensions/providers/registry.ts → src/extensions/providers/registry.ts
- [x] addon/extensions/providers/kilo-provider.ts → src/extensions/providers/kilo-provider.ts
- [x] addon/extensions/providers/ofm-provider-provider.ts → src/extensions/providers/ofm-provider-provider.ts
- [x] addon/extensions/providers/index.ts → src/extensions/providers/index.ts
- [x] addon/extensions/providers/models/index.ts → src/extensions/providers/models/index.ts
- [x] addon/extensions/providers/models/kilo-models.ts → src/extensions/providers/models/kilo-models.ts
- [x] addon/extensions/providers/models/custom-models.generated.ts → src/extensions/providers/models/custom-models.generated.ts (khác ngày sinh)

## Nhóm 4: ofm-provider (19 file) (ĐÃ KIỂM TRA)
- [x] addon/extensions/providers/ofm-provider/index.ts → src/extensions/providers/ofm-provider/index.ts (refactor: tách runtime.ts, commands.ts)
- [x] addon/extensions/providers/ofm-provider/catalog.ts → src/extensions/providers/ofm-provider/catalog.ts
- [x] addon/extensions/providers/ofm-provider/kilo.ts → src/extensions/providers/ofm-provider/kilo.ts
- [x] addon/extensions/providers/ofm-provider/opencode.ts → src/extensions/providers/ofm-provider/opencode.ts
- [x] addon/extensions/providers/ofm-provider/lane.ts → src/extensions/providers/ofm-provider/lane.ts
- [x] addon/extensions/providers/ofm-provider/fingerprint.ts → src/extensions/providers/ofm-provider/fingerprint.ts
- [x] addon/extensions/providers/ofm-provider/chains.ts → src/extensions/providers/ofm-provider/chains.ts
- [x] addon/extensions/providers/ofm-provider/transport.ts → src/extensions/providers/ofm-provider/transport.ts
- [x] addon/extensions/providers/ofm-provider/chain-store.ts → src/extensions/providers/ofm-provider/chain-store.ts
- [x] addon/extensions/providers/ofm-provider/saver-store.ts → src/extensions/providers/ofm-provider/saver-store.ts
- [x] addon/extensions/providers/ofm-provider/saver-stats.ts → src/extensions/providers/ofm-provider/saver-stats.ts
- [x] addon/extensions/providers/ofm-provider/disclaimer.ts → src/extensions/providers/ofm-provider/disclaimer.ts
- [x] addon/extensions/providers/ofm-provider/token-saver/index.ts → src/extensions/providers/ofm-provider/token-saver/index.ts
- [x] addon/extensions/providers/ofm-provider/token-saver/applyFilter.ts → src/extensions/providers/ofm-provider/token-saver/applyFilter.ts
- [x] addon/extensions/providers/ofm-provider/token-saver/constants.ts → src/extensions/providers/ofm-provider/token-saver/constants.ts
- [x] addon/extensions/providers/ofm-provider/token-saver/autodetect.ts → src/extensions/providers/ofm-provider/token-saver/autodetect.ts
- [x] addon/extensions/providers/ofm-provider/token-saver/hitLine.ts → src/extensions/providers/ofm-provider/token-saver/hitLine.ts
- [x] addon/extensions/providers/ofm-provider/token-saver/prompts.ts → src/extensions/providers/ofm-provider/token-saver/prompts.ts
- [x] addon/extensions/providers/ofm-provider/token-saver/registry.ts → src/extensions/providers/ofm-provider/token-saver/registry.ts
- [x] addon/extensions/providers/ofm-provider/token-saver/filters/*.ts (12 file) → src/extensions/providers/ofm-provider/token-saver/filters/
- [x] addon/extensions/providers/ofm-provider/runtime.ts (mới trong src)
- [x] addon/extensions/providers/ofm-provider/commands.ts (mới trong src)

## Nhóm 5: Commands (ĐÃ KIỂM TRA)
- [x] addon/commands/provider-command.ts → src/extensions/commands/provider-command.ts (thêm redactSecret, validateAddArgs)
- [x] addon/commands/team-command.ts → src/extensions/commands/team-command.ts

## Nhóm 6: Tools (custom) (ĐÃ KIỂM TRA)
- [x] addon/tools/todos-tool.ts → src/extensions/tools/todos-tool.ts (refactor, giữ full function)
- [x] addon/tools/memory-tool.ts → src/extensions/tools/memory-tool.ts
- [x] addon/tools/skill-reader.ts → src/extensions/tools/skill-reader.ts
- [x] addon/tools/skill-reader/read-skill.ts → src/extensions/tools/skill-reader/read-skill.ts
- [x] addon/tools/tool-template.ts → src/extensions/tools/tool-template.ts
- [x] addon/tools/tool-template/example-command.ts → src/extensions/tools/tool-template/example-command.ts
- [x] addon/tools/tool-template/another-command.ts → src/extensions/tools/tool-template/another-command.ts
- [x] addon/tools/sub-tools/computer-use.ts → src/extensions/tools/sub-tools/computer-use.ts
- [x] addon/tools/sub-tools/http.ts → src/extensions/tools/sub-tools/http.ts
- [x] addon/tools/sub-tools/index.ts → src/extensions/tools/sub-tools/index.ts
- [x] addon/tools/subtool-loader.ts → src/extensions/tools/subtool-loader.ts
- [x] addon/tools/utils/path-security.ts → src/extensions/tools/utils/path-security.ts
- [x] addon/tools/utils/circuit-breaker.ts → src/extensions/tools/utils/circuit-breaker.ts
- [x] addon/tools/utils/mutex.ts → src/extensions/utils/mutex.ts
- [x] addon/tools/utils/logger.ts → src/extensions/utils/logger.ts
- [x] addon/tools/utils/render-utils.ts → src/extensions/utils/render-utils.ts (thêm sanitizeForTerminal, sanitizeErrorMessage)
- [x] addon/tools/utils/icons.ts → src/extensions/utils/icons.ts
- [x] addon/tools/utils/tracing.ts → src/extensions/utils/tracing.ts
- [x] addon/tools/utils/widget-helpers.ts → src/extensions/utils/widget-helpers.ts — **removed (Cycle 36)**: zero importers repo-wide (static, dynamic and dist), migration debris never wired; the architecture gate demanded use-or-remove
- [x] addon/tools/utils/command-args.ts → src/extensions/utils/command-args.ts
- [x] addon/tools/bash-actions.ts → src/extensions/tools/bash-actions.ts
- [x] addon/tools/bash-actions/glob-action.ts → src/extensions/tools/bash-actions/glob-action.ts

## Nhóm 7: Capability System (ĐÃ KIỂM TRA)
- [x] addon/capability-system/extension.ts → src/extensions/capability-system/extension.ts
- [x] addon/capability-system/index.ts → src/extensions/capability-system/index.ts
- [x] addon/capability-system/registry.ts → src/extensions/capability-system/registry.ts
- [x] addon/capability-system/types.ts → src/extensions/capability-system/types.ts
- [x] addon/capability-system/prompt-integration.ts → src/extensions/capability-system/prompt-integration.ts
- [x] addon/capability-system/guideline-generator.ts → src/extensions/capability-system/guideline-generator.ts
- [x] addon/capability-system/plugin-loader.ts → src/extensions/capability-system/plugin-loader.ts
- [x] addon/capability-system/capability-renderer.ts → src/extensions/capability-system/capability-renderer.ts

## Nhóm 8: Codebase plugin capabilities (20 file) (ĐÃ KIỂM TRA)
- [x] plugins/codebase/manifest.json → src/extensions/capability-system/plugins/codebase/manifest.json
- [x] plugins/codebase/capabilities/analyze.ts → src/extensions/capability-system/plugins/codebase/capabilities/analyze.ts
- [x] plugins/codebase/capabilities/analyze_ast.ts → src/extensions/capability-system/plugins/codebase/capabilities/analyze_ast.ts
- [x] plugins/codebase/capabilities/ast_query.ts → src/extensions/capability-system/plugins/codebase/capabilities/ast_query.ts
- [x] plugins/codebase/capabilities/call_graph.ts → src/extensions/capability-system/plugins/codebase/capabilities/call_graph.ts
- [x] plugins/codebase/capabilities/complexity.ts → src/extensions/capability-system/plugins/codebase/capabilities/complexity.ts
- [x] plugins/codebase/capabilities/dependency_tree.ts → src/extensions/capability-system/plugins/codebase/capabilities/dependency_tree.ts
- [x] plugins/codebase/capabilities/metrics.ts → src/extensions/capability-system/plugins/codebase/capabilities/metrics.ts
- [x] plugins/codebase/capabilities/safe_edit.ts → src/extensions/capability-system/plugins/codebase/capabilities/safe_edit.ts (import đã sửa)
- [x] plugins/codebase/capabilities/search.ts → src/extensions/capability-system/plugins/codebase/capabilities/search.ts
- [x] plugins/codebase/capabilities/quality_gate.ts → src/extensions/capability-system/plugins/codebase/capabilities/quality_gate.ts
- [x] plugins/codebase/capabilities/audit.ts → src/extensions/capability-system/plugins/codebase/capabilities/audit.ts
- [x] plugins/codebase/capabilities/benchmark.ts → src/extensions/capability-system/plugins/codebase/capabilities/benchmark.ts
- [x] plugins/codebase/capabilities/parser-worker.ts → src/extensions/capability-system/plugins/codebase/capabilities/parser-worker.ts
- [x] plugins/codebase/capabilities/safe-edit-operations.ts → src/extensions/capability-system/plugins/codebase/capabilities/safe-edit-operations.ts
- [x] plugins/codebase/capabilities/audit-detectors.ts → src/extensions/capability-system/plugins/codebase/capabilities/audit-detectors.ts
- [x] plugins/codebase/capabilities/audit-dimensions.ts → src/extensions/capability-system/plugins/codebase/capabilities/audit-dimensions.ts
- [x] plugins/codebase/capabilities/benchmark-stats.ts → src/extensions/capability-system/plugins/codebase/capabilities/benchmark-stats.ts
- [x] plugins/codebase/capabilities/quality-gate-analysis.ts → src/extensions/capability-system/plugins/codebase/capabilities/quality-gate-analysis.ts

## Nhóm 9: Dev plugin (5 file) (ĐÃ KIỂM TRA)
- [x] plugins/dev/manifest.json → src/extensions/capability-system/plugins/dev/manifest.json
- [x] plugins/dev/capabilities/audit.ts → src/extensions/capability-system/plugins/dev/capabilities/audit.ts
- [x] plugins/dev/capabilities/build.ts → src/extensions/capability-system/plugins/dev/capabilities/build.ts
- [x] plugins/dev/capabilities/format.ts → src/extensions/capability-system/plugins/dev/capabilities/format.ts
- [x] plugins/dev/capabilities/scripts.ts → src/extensions/capability-system/plugins/dev/capabilities/scripts.ts
- [x] plugins/dev/capabilities/test.ts → src/extensions/capability-system/plugins/dev/capabilities/test.ts

## Nhóm 10: Git plugin (13 file) (ĐÃ KIỂM TRA)
- [x] plugins/git/manifest.json → src/extensions/capability-system/plugins/git/manifest.json
- [x] plugins/git/capabilities/status.ts → src/extensions/capability-system/plugins/git/capabilities/status.ts
- [x] plugins/git/capabilities/diff.ts → src/extensions/capability-system/plugins/git/capabilities/diff.ts
- [x] plugins/git/capabilities/log.ts → src/extensions/capability-system/plugins/git/capabilities/log.ts
- [x] plugins/git/capabilities/commit.ts → src/extensions/capability-system/plugins/git/capabilities/commit.ts
- [x] plugins/git/capabilities/branch.ts → src/extensions/capability-system/plugins/git/capabilities/branch.ts
- [x] plugins/git/capabilities/checkout.ts → src/extensions/capability-system/plugins/git/capabilities/checkout.ts
- [x] plugins/git/capabilities/add.ts → src/extensions/capability-system/plugins/git/capabilities/add.ts
- [x] plugins/git/capabilities/pull.ts → src/extensions/capability-system/plugins/git/capabilities/pull.ts
- [x] plugins/git/capabilities/push.ts → src/extensions/capability-system/plugins/git/capabilities/push.ts
- [x] plugins/git/capabilities/git-command.ts → src/extensions/capability-system/plugins/git/capabilities/git-command.ts (mới trong src: assertGitIdentifier bảo mật injection)
- [x] plugins/git/renderers/status-renderer.ts → src/extensions/capability-system/plugins/git/renderers/status-renderer.ts

## Nhóm 11: Security plugin (2 file) (ĐÃ KIỂM TRA)
- [x] plugins/security/manifest.json → src/extensions/capability-system/plugins/security/manifest.json
- [x] plugins/security/capabilities/scan.ts → src/extensions/capability-system/plugins/security/capabilities/scan.ts

## Nhóm 12: System plugin (3 file) (ĐÃ SỬA)
- [x] plugins/system/manifest.json → src/extensions/capability-system/plugins/system/manifest.json (ĐÃ THÊM audit + health capabilities)
- [x] plugins/system/capabilities/audit.ts → src/extensions/capability-system/plugins/system/capabilities/audit.ts
- [x] plugins/system/capabilities/health.ts → src/extensions/capability-system/plugins/system/capabilities/health.ts
- [x] plugins/system/capabilities/metrics.ts → src/extensions/capability-system/plugins/system/capabilities/metrics.ts

## Nhóm 13: Multi-agent tool (11 file) (ĐÃ KIỂM TRA)
- [x] multi-agent-tool/index.ts → src/tools/multi-agent/index.ts
- [x] multi-agent-tool/definition.ts → src/tools/multi-agent/definition.ts
- [x] multi-agent-tool/types.ts → src/tools/multi-agent/types.ts
- [x] multi-agent-tool/router.ts → src/tools/multi-agent/router.ts
- [x] multi-agent-tool/runtime.ts → src/tools/multi-agent/runtime.ts
- [x] multi-agent-tool/message-bus.ts → src/tools/multi-agent/message-bus.ts
- [x] multi-agent-tool/child-tools.ts → src/tools/multi-agent/child-tools.ts
- [x] multi-agent-tool/parent-tools.ts → src/tools/multi-agent/parent-tools.ts
- [x] multi-agent-tool/worker/child-worker.ts → src/tools/multi-agent/worker/child-worker.ts
- [x] multi-agent-tool/operations.ts (mới trong src, tách từ router.ts)

## Nhóm 14: Session tool (22 file) (ĐÃ KIỂM TRA)
- [x] session-tool/index.ts → src/tools/session/index.ts
- [x] session-tool/manager.ts → src/tools/session/manager.ts
- [x] session-tool/registry.ts → src/tools/session/registry.ts
- [x] session-tool/router.ts → src/tools/session/router.ts
- [x] session-tool/operations/index.ts → src/tools/session/operations/index.ts
- [x] session-tool/operations/create.ts → src/tools/session/operations/create.ts
- [x] session-tool/operations/switch.ts → src/tools/session/operations/switch.ts
- [x] session-tool/operations/list.ts → src/tools/session/operations/list.ts
- [x] session-tool/operations/info.ts → src/tools/session/operations/info.ts
- [x] session-tool/operations/status.ts → src/tools/session/operations/status.ts
- [x] session-tool/operations/history.ts → src/tools/session/operations/history.ts
- [x] session-tool/operations/tree.ts → src/tools/session/operations/tree.ts
- [x] session-tool/operations/handoff.ts → src/tools/session/operations/handoff.ts
- [x] session-tool/operations/cleanup.ts → src/tools/session/operations/cleanup.ts
- [x] session-tool/operations/export.ts → src/tools/session/operations/export.ts
- [x] session-tool/operations/delete.ts → src/tools/session/operations/delete.ts
- [x] session-tool/operations/rename.ts → src/tools/session/operations/rename.ts
- [x] session-tool/operations/tag.ts → src/tools/session/operations/tag.ts
- [x] session-tool/operations/diagnostics.ts → src/tools/session/operations/diagnostics.ts
- [x] session-tool/concurrency.ts → src/tools/session/concurrency.ts
- [x] session-tool/utils.ts → src/tools/session/utils.ts
- [x] session-tool/definition.ts → src/tools/session/definition.ts
- [x] session-tool/handoff.ts → src/tools/session/handoff.ts
- [x] session-tool/operations/format.ts (mới trong src)

## Nhóm 15: Renderers (4 file) (ĐÃ KIỂM TRA)
- [x] renderers/todos-renderer.ts → src/extensions/renderers/todos-renderer.ts
- [x] renderers/memory-renderer.ts → src/extensions/renderers/memory-renderer.ts
- [x] renderers/branch-summary-renderer.ts → src/extensions/renderers/branch-summary-renderer.ts
- [x] renderers/team-ops-renderer.ts → src/extensions/renderers/team-ops-renderer.ts
- [x] renderers/registration.ts (mới trong src, helper degrade gracefully)

## Nhóm 16: Team system (13 file) (ĐÃ KIỂM TRA)
- [x] team/index.ts → src/extensions/team/index.ts
- [x] team/team-manager.ts → src/extensions/team/team-manager.ts
- [x] team/team-tool.ts → src/extensions/team/team-tool.ts
- [x] team/team-widget.ts → src/extensions/team/team-widget.ts
- [x] team/workspace.ts → src/extensions/team/workspace.ts
- [x] team/task-manager.ts → src/extensions/team/task-manager.ts
- [x] team/agent-monitor.ts → src/extensions/team/agent-monitor.ts
- [x] team/team-ops-tool.ts → src/extensions/team/team-ops-tool.ts
- [x] team/agent-workspace.ts (mới trong src)
- [x] team/agent-message-bus.ts (mới trong src)

## Nhóm 17: Lỗi cần sửa ngay (ĐÃ XONG)
- [x] Sửa import gãy: safe_edit.ts import path-security & circuit-breaker (đã sửa đường dẫn đến extensions/tools/utils/)
- [x] Sửa import gãy: analyze_ast.ts import resolveSecurePath (đã sửa đường dẫn đến extensions/tools/utils/)
- [x] Thêm audit + health vào manifest system plugin

## Trạng thái
- Bắt đầu: 2026-12-06
- Hoàn thành: 2026-12-06
- Tiến độ: 100% (đã đối chiếu tất cả 173 file source vendor/tau/ → src/)
---

## [2026-12-10] Cycle 3 — System Audit output (FULL.md §22.8)

Nguồn: `docs/SYSTEM_AUDIT.md` (10-dimension audit, EXIT-0 pipeline evidence).
Conventions: Risk · Priority P0>P1>P2>P3 · Status [ ]/[~]/[x]/[!]

### P1 — This sprint
- [x] **[P1] Per-command run ID trong logger base fields** — DONE cycle 4: `getRunId()` trong `src/logger.ts`, mọi JSON entry mang `runId` (red-green tests `src/__tests__/logger.test.ts`), `PI_RUN_ID` cho host inject; artifact-verified (built chunk + probe). COMPLIANCE ✅, SYSTEM_AUDIT chiều 🔟 PASS.
- [ ] **[P1] Refactor top quality-budget offenders** — `chains.ts` 3 hàm >20 dòng/complexity 40; `fingerprint.ts applyFingerprint` 79 dòng/28. Ratchet đang ép; một PR một package (bài học #4). (Risk: Medium · ~4h)

### P2 — This quarter
- [ ] **[P2] Branding consistency decision** — package/bin `rakuta` vs in-app strings `jf` (`README.md`, `--help`). Chọn 1, deprecate cái kia qua CHANGELOG + MINOR bump. Không silently rewrite user-facing strings. (Risk: Medium · ~1h + release)
- [ ] **[P2] Mutation testing cho gate scripts mới** — chưa có mutation tool cho JS; target ≥70% killed. Bắt đầu từ `scripts/quality-budget-lib.ts` + `scripts/cli-smoke.ts`. (Risk: Low · ~1d)
- [ ] **[P2] Correlation/X-Request-ID docs reconciliation** — `docs/COMPLIANCE.md` đã đính chính; giữ matrix đồng bộ khi run-id landed.

### P3 — Backlog
- [ ] **[P3] Race-detector equivalent cho worker paths** — stress gate cover files; worker-thread paths dựa `worker-cleanup.ts` + unit tests. (Risk: Medium · ~4h)
- [ ] **[P3] Observability endpoints khi có daemon mode** — `/health` `/metrics` hiện N/A có lý do + revisit trigger; khi thêm long-running process thì implement. (Risk: Medium)

### Carried (unchanged, tracked in docs/EVOLUTION.md)
- [ ] `team-manager.ts` God Object (1105 dòng) — P0 refactor, 16-24h
- [ ] `bash-actions.ts` God Object (836 dòng) — P0 refactor, 12-16h

---

## [2026-12-14] Cycle 31 — FULL-ORDER.md applied (detect → improve → test → audit → verify)

Nguồn: `FULL-ORDER.md` (mệnh lệnh phát triển). Conventions: mọi verdict kèm exit code; không ước lượng.

### P0 — CI gate red (DONE)
- [x] **Build gate: 3 errors** — `check` exit 1. (1) `retry.ts` dead `isRetryable` → wired into `shouldRetryOn`, behavior preserved; (2) `skill-reader.ts` duplicate `runCommand` (orphan từ 76d9753) → xóa, rewire về `executeCommand` gốc; (3) `plugins/http/request.ts` `RequestRedirect` type thiếu (tsconfig không có DOM lib) → local `FetchRedirectMode`. `check` giờ exit 0, 296 files.
- [x] **Test gate: 4 failures** — (4) `cli-startup.test.ts` thiếu `parseArgs` trong mock SDK (lazy import trong `src/cli/args.ts`); (5+6) `prompt-hooks.test.ts` ×2 — `/goal` là bản sao thứ 2 của `goal-command.ts`, nuốt mọi lỗi thành "not found" → delegate sang `createGoalCommand` (single source); (7) `command-validator.ts` rate-limit off-by-one: `getOrInitRateLimitEntry` init `count: 1` + gate-then-increment → limit=2 chỉ cho 1 call (functional bug, legitimate traffic bị chặn) → init `count: 0`.
- [x] **Full suite**: 3721 pass / 0 fail (274 files); coverage đo được: 86.87% / 80.14% / 87.81% / 88.36% (≥80% gate).

### P2 — Architecture (DONE)
- [x] **2 circular dependencies** (`saver-stats.ts ↔ opencode.ts`, `saver-stats.ts ↔ kilo.ts`) — edge là hằng `PROVIDER_ID`. Tạo `provider-ids.ts` (không import gì) làm single source; kilo/opencode re-export (public API không đổi); saver-stats import từ provider-ids. Architecture-check: 19 → 17 warnings (17 còn lại = no-orphans plugin nạp động, expected), 0 error.

### Verify (all exit 0)
- [x] `check` · `test:cov` (3721/3721) · `quality-budget` (68/100 baseline, complexity 0) · `architecture-check` (0 errors) · `build` · `artifact-verify` · `observability-check` · `pii-scan` · `config-check` · `compliance-check`

### Trạng thái
- Gate: ❌ RED (3 build errors + 4 test failures + 2 cycles) → ✅ GREEN (10/10 gates exit 0)
- Risk: Low — behavior-preserving wiring, dead/duplicate removal, constants extraction, mock completion. Rollback = 1 revert.
- Evolution docs updated: AGENT_METRICS (Cycle 31), AGENT_PROFILE (5 weaknesses mới), EVOLUTION (Cycle 31).

---

## [2026-12-14] Cycle 32 — FULL-ORDER debt burn-down (bắt đầu)

### P1 todo note đã STALE — đính chính (§23.14: không báo cáo sai)
- [x] ~~**[P1] Refactor top quality-budget offenders — chains.ts / fingerprint.ts**~~ — **ĐÃ XONG từ cycle 29-30, TODO note chưa cập nhật**. Đo lại hôm nay: `chains.ts` không còn hàm nào >25 dòng (helpers đã tách), `fingerprint.ts` cũng không. Cả 2 không xuất hiện trong 68 offenders hiện tại. Không làm lại.
- **P1 thay thế (đo được)**: 68 hàm >25 dòng (baseline gate 100 → PASS), trong đó **12 hàm complexity=10** (mức trần) là rủi ro thật. Danh sách đầy đủ qua `tmp/all-offenders.ts` (dùng lại quality-budget-lib). Batch 1 = 12 hàm c10.
