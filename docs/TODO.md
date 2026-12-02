# TODO: Merge Vendor Improvements into Src

> **Mục tiêu**: Merge logic từ `vendor/tau/addon/` vào `src/` để src có full implementation thay vì stub/minimal.
> **Nguyên tắc**: Không xóa code src, chỉ merge/upgrade logic. Không đè file, chỉ merge logic.

---

## ✅ PHẦN 1: VENDOR CÓ, SRC KHÔNG CÓ (COPY NGUYÊN VĂN AN TOÀN)

- [x] Copy toàn bộ `ofm-provider/` (17 file) → `src/extensions/providers/ofm-provider/`
- [x] Copy `ofm-provider-provider.ts` wrapper
- [x] Copy `provider-command.ts` → `/providers` slash command
- [x] Capability plugins: `quality_gate.ts`, `audit.ts`, `benchmark.ts`, `health.ts`, `system.audit.ts`
- [x] `prompt-hooks.ts`, `tracing.ts` (fix no-op), `icons.ts`, `registry.ts`

---

## ✅ PHẦN 2: VENDOR TỐT HƠN, SRC LÀ STUB (MERGE LOGIC)

- [x] **Context Logger** - PII Redaction + Async Logging (`src/extensions/context-logger.ts`)
- [x] **Kilo Provider** - Live Model Fetching (`src/extensions/providers/kilo-provider.ts`)
- [x] **Session Tool Manager** - Full Implementation với `persistPath` (`src/tools/session/manager.ts`)
- [x] **Session Tool Router** - Full Operations (`src/tools/session/router.ts`)
- [x] **Session Tool Index** - `getSessionManager()` + extension wrapper (`src/tools/session/index.ts`)
- [x] **Session Tool Operations - Handoff** (`src/tools/session/operations/handoff.ts`)
- [x] **Session Registry** - `loadFromFile()` (`src/tools/session/registry.ts`)
- [x] **Capability System Extension** - `withSpan()` tracing (`src/extensions/capability-system/extension.ts`)
- [x] **Prompt Integration** - Capability ID validation regex (`src/extensions/capability-system/prompt-integration.ts`)
- [x] **Multi-Agent Runtime** - `applyWorkerMessage()` + helpers (`src/tools/multi-agent/runtime.ts`)
- [x] **Multi-Agent Router** - `parseOperationParams()` (`src/tools/multi-agent/router.ts`)
- [x] **Multi-Agent Operations** - `OPERATION_HANDLERS` dispatch (`src/tools/multi-agent/operations.ts`)
- [x] **Multi-Agent Child Tools** - full JSDoc (`src/tools/multi-agent/child-tools.ts`)
- [x] **Team Manager** - full implementation (đã có tại HEAD)
- [x] **Team Task Manager** - full implementation
- [x] **Team Tool/Ops Tool** - handler extraction
- [x] **Auto Continue Hook** - `AutoContinueController` class (`src/extensions/hooks/auto-continue.ts`)
- [x] **Auto Continue Reminder** - `findProjectRoot()` + `AUTO-CONTINUE.md` (`src/extensions/hooks/auto-continue-reminder.ts`)
- [x] **Tracing** - no-op fix, dynamic require (`src/extensions/utils/tracing.ts`)
- [x] **Icons** - shared registry (`src/extensions/utils/icons.ts`)
- [x] **Registry** - addon registry (`src/registry.ts`)

---

## 📊 TRẠNG THÁI: HOÀN TẤT

| Loại | Số lượng | Trạng thái |
|------|----------|------------|
| Vendor có, Src không (COPY) | ~7 file/module | ✅ Done |
| Vendor tốt hơn, Src là stub (MERGE) | ~20 file/module | ✅ Done |
| Khác đường dẫn (đã có) | multi-agent, session | ✅ Verified |

---

## 🔬 ĐO ĐƯỜNG — 0% / THẤP COVERAGE (tìm bằng `--coverage`, không phải bằng list)

- [x] `audit-dimensions.ts` **0% → 95.72%** (114 test, 10 dimension — vòng 15 đóng ở 80.78%, vòng 37 đóng nốt 133 branch còn lại). Kèm **2 bug fix**: (1) `export const x = …` không bị flag là module-level shared state vì regex anchor `^(?:let|var|const)` không cho phép prefix `export` — **cùng root cause với bug round 8 ở `analyze.ts`**; (2) guard `lock` case-sensitive nên `withLock(...)` vẫn bị flag MEDIUM non-atomic dù đã synchronise.
- [x] `audit.ts` **0.91% → 83.48%** (vòng 20, `execute` + toàn bộ dispatch — kèm sửa regression vòng 15)
- [x] `buildOutput.ts` **4.28% → 97.14%** (27 test, 12/12 filter giờ đã pin): rustc continuation lines giữ verbatim (file/span/note), progress đếm không liệt kê, fallthrough chỉ fire khi output rỗng
- [x] `fingerprint.ts` **7.2% → 84%** (39 test, security-relevant): pin session stability (mint bằng `Date.now()` thật, không phải hash pseudo-ts — hash bị 429 ngay turn đầu), 4 header fingerprint đồng thời mang session, tool rename **không bao giờ mất tool**, prior-turn call rename đúng alias, `tool_choice:'none'` không bao giờ emit
- [x] `opencode.ts` **9.52% → 85.71%** (vòng 26, cả lane streaming thứ 2)
- [x] `token-saver/prompts.ts` **0% functions → 100%/100%** (29 test): pin 2 invariant an toàn (`off`→`null` không phải `''` vì `''` vẫn thêm separator+blank line; level lạ→`null` không phải `"undefined"`), và mọi level mang safety boundaries. Phát hiện header hứa "pin every level's exact length" nhưng không có bảng length nào tồn tại — pin từ bên ngoài thay vì bịa bảng.

> **Bài học quy trình**: vòng 13 tuyên bố "không còn actionable item" dựa trên *list* chứ không *đo*. Chạy `--coverage` tìm ra module 0% nằm ngay trên đường request. Quy tắc: **đừng tuyên bố cạn surface nếu chưa đo**.

---

### 🔁 ROOT CAUSE LẶP LẠI (2 lần trong repo)

Regex `^`-anchor không cho phép prefix `export` → bỏ sót đúng dạng phổ bi nhất nhất của thứ nó tìm. Round 8: `analyze.ts` (`export function` mất symbol). Round 15: `auditConcurrency` (`export const` trốn khỏi shared-state check).

> Quy tắc: khi đọc pattern anchor `^` trong file TS, **test nó với dạng `export` trước** — exported declaration mới là thứ chiếm phần lớn source file.

---

### ⚠️ VI PHẠM QUY TĂC CỦA CHÍNH TÔI (2 lần)

Tuyên bố "không còn actionable item" dựa trên *list* thay vì *đo* — 2 lần (sau vòng 13 và sau vòng 20). Cả hai lần đo đều phủ định ngay.

> **Quy tắc: đừng viết "không còn actionable item" nếu cùng câu đó không có một con số coverage.**

**Còn đo được, chưa làm** *(đo lại 2026-11-30, sau khi `tsconfig.tools.json`/`coverage-gate` đi vào CI — con số cũ trong file này cũ hơn 10 vòng)*:

| File | Branch gap | Ghi chú |
|---|---|---|
| `capability-system/.../dependency_tree.ts` | 32 (77.93%) | |
| `ofm-provider/token-saver/index.ts` | 32 (71.92%) | |
| `sub-tools/computer-use.ts` | 32 (39.62%) | % thấp nhất phần còn lại |
| `capability-system/extension.ts` | 30 (69.38%) | |
| `capability-system/guideline-generator.ts` | 29 (69.47%) | chưa từng có test riêng |
| `ofm-provider/chains.ts` | 29 (90.39%) | vòng 39 đã đóng, còn lại là nhánh so sánh |

> **Cycle 155 (done):** pin vitest/coverage-v8 5.1.1 — `vp test --coverage` chết từ cycle 153 do mismatch version với bản vite-plus bundle. `capability-system/extension.ts` 68% → **84%** branch (15 test). Global branch 85.29% → **85.51%**.
>
> **Cycle 156 (done):** `token-saver/index.ts` 71.92% → **96.49%** (19 test, mock filter deterministic, cover messages/responses wire guards). Global branch 85.51% → **85.88%**.
>
> **Cycle 157 (done):** `guideline-generator.ts` 69.47% → **96.84%** (19 test, suite riêng đầu tiên) + **bug #26**: getBooleanExample case-sensitive. Global branch 85.88% → **86.23%**.
>
> **Cycle 158 (done):** `dependency_tree.ts` — **bug #27**: specifier `.js` (chuẩn TS NodeNext, style dominant repo) không resolve → graph **0 edge** cho file thật. Fix: probe sibling `.ts`/`.tsx` trước. Module 80% → 81.81% (7 test), xoá 3 ternary chết.
>
> **Cycle 159 (done):** `audit.ts` — **bug #28**: section "Observability Gaps" của audit report **không bao giờ render** (classify bằng `location` nhưng dimension gộp findings thành `"multiple files"`). Fix: classify bằng text của issue. Module 65.85% → **79.06%**.
>
> **Cycle 160 (done):** `ast_query.ts` — 11 test pin declaration shapes, **aggregate không đổi** (82.11%): mọi nhánh chạm đã cover; lesson: chọn target từ aggregate delta, không từ line map.
>
> **Cycle 161 (done):** `keybinding-extension.ts` — chọn theo statement coverage (60.6%) thay vì gap count; 10 test drive toàn bộ wiring (loadKeybindings/buildKeyToCmd/handleInputData/register). Module 65.75% → **90.41%** branch, 60.6% → 93.93% stmt.
>
> **Cycle 163 (done):** `ast_query.ts` — nhắm handler sites (lesson vòng 160): export-name derivation, container climb, matcher guards; xoá 3 arm unreachable. Module 82.11% → **89.92%** (gap 27 → 12), ra khỏi top debt.
>
> **Cycle 164 (done):** `chains.ts` — 17 test decideLink guards + parser validations; 3 draft misread code → pin hành vi thật. Module 90.87% → **92.22%** (gap 27 → 23).
>
> **Cycle 165 (done):** `todos-tool.ts` — 21 test state API + applyOp + summary; 2 draft misread (`add_task.phase` không phải `phase_id`; `delete` = clear-all). Module 92.13% → **93.39%** (gap 25 → 21), ra khỏi top debt.
>
> **Cycle 166 (done):** `call_graph.ts` — **bug #29** (cùng lớp #27, 2 chỗ candidate list): import `.js` không resolve → 0 cross-file edge. Fix cả 2 chỗ + 9 test. Module 80.34% → **85.95%** (gap 23 → 17).
>
> **Cycle 167 (done):** `dependency_tree.ts` — xoá 10 guards parser-bất khả có biện chứng; branch sites 143 → 119; module 81.81% → **85.71%** (gap 26 → 17).
>
> **Cycle 168 (done):** audit toolchain migration → **gate regression thật**: rule set eslint cũ (3 type-aware promise ERRORs + 8 rule khác) bị mất im lặng khi rebuild config cho vp. Khôi phục + positive control (plant floating promise bị bắt) + fix 2 finding thật. Global branch **87.07%** giữ nguyên; 3585 tests xanh.
>
> **Cycle 168 (còn nợ) → Cycle 169 (done):** 4 budget rules KHÔNG có oxlint equivalent (positive control chứng minh) → quality-budget port sang native analyser, re-baseline 212/66 có ghi semantic delta, **xoá eslint + eslint.config.js — một toolchain duy nhất**.
>
> **Cycle 170 (done):** mở dimension mới — chạy system.audit end-to-end. **Bug #30**: detection grep `/error/` match chính dòng "Found 0 errors" của run SẠCH → báo FAIL trên tree xanh. Fix exit-code + ctx.exec actionable error. Root cause: system.audit **0 test** (name-sibling với codebase.audit che phủ). 8 test mới; module 51% → **84.44%** branch. Global 86.94%; 3589 tests xanh.
>
> **Cycle 171 + 172 (xong toàn bộ same-basename audit):** 4 blind spot đóng — ofm index (44%→100%), tree filter (57%→93%), session index (75%→87.5%), models index (→83.33%). Basename audit sạch.
>
> **Cycle 173 (done):** `chains.ts` scorer comparators — asymmetric usage/pace/known-reset + malformed quota + state fallbacks; 92.22% → **95.20%**, xoá 1 dead guard (sticky regex `[1-9]`). Global branch 87.15% → **87.27%**. Bảng gap tuyệt đối còn: dependency_tree (17, defensive), transport.ts (~19), team-manager (~19), memory-tool (~19), audit-detectors (~18).
>
> **Cycle 174 (done):** đo lại debt table từ `coverage-final.json` (bảng trong file này cũ hơn nhiều vòng). `memory-tool.ts` 23 gap (76.5%) → **100% branch, 98/98** với 10 test mới (`src/tests/memory-tool.coverage.test.ts`): reconstructState replay (filter/guard/last-wins/`nextId ?? 1`), mutex serialization (2 concurrent execute), search render không-tags, renderResult switch arms (list 3 nhánh + get/delete/clear/search). Global branch 87.27% → **87.57%** (6584/7518); tests 3625 → 3635 (243 file). Không tìm thấy bug. **Bảng gap đã đo lại 2026-12-02:** transport.ts (23, 85.3%), team-manager.ts (23, 86.4%), audit-detectors.ts (22, 93.5%), quality-gate-analysis.ts (22, 77.8%), bash-actions.ts (21, 90.0%), todos-tool.ts (21, 93.4%), analyze_ast.ts (20, 83.7%), session/registry.ts (20, 78.0%).
>
> **Cycle 176 (done):** `team-manager.ts` 23 gap (86.4%) → **7 gap (95.8%, 158/165)** — 19 test mới (`src/tests/team-manager.arms.test.ts`): completion-monitor/wait flow với fake timers (monitor-tick clear trước finally — deferred childPromise + complete task SAU initialize vì initialize reset TaskManager), task-manager guards (getTaskStatus out-of-range/null-index, failTask idempotent, reassignTasks atomic), ghost-agent arms (zombie stale dùng triage mới + evictAgent). Xoá 1 arm provably-dead có biện chứng: `extractText` non-object guard (sole caller `renderMessageStart` đã guard trước). Global branch 87.86% → **88.06% (6607/7502)**; tests 3660 → 3679 (245 file). **Bảng gap đo lại 2026-12-02 (sau cycle 176):** audit-detectors.ts (22, 93.5%), quality-gate-analysis.ts (22, 77.8%), bash-actions.ts (21, 90.0%), todos-tool.ts (21, 93.4%), analyze_ast.ts (20, 83.7%), session/registry.ts (20, 78.0%), kilo-provider.ts (18, 67.3%), capability-system/registry.ts (17, 67.9%), piclaw-header.ts (17, 15.0%). **team-manager còn 7 arm cho vòng sau:** executeAgentPrompt catch (prompt throw — error path thật, ưu tiên), resetAutoDisposeTimer/clearAutoDisposeTimer (method chưa có test chạy tới), runAgentLoop `if (runtime)` falsy + while-exit inactive, sendImmediateStartUpdate `onUpdate?.()` falsy.

> **Cycle 152 (done):** `sub-tools/computer-use.ts` — 32 gap (39.62%) → **94.33%**, 100% stmt. 17 test, fake `ctx.exec` recording. Global branch 84.52% → **85.30%** (vượt ngưỡng adjusted 85%). Suite economics: import ≈ 153/172s; coverage gần như free.

> Toàn repo: branch 84.91% (6374/7506), statement 92.30%, functions 93.39%, lines 93.62% (2026-12-01, sau cycle 151). `coverage-gate` đã nối vào CI nên mọi hồi quy giờ chặn được ngay.
>
> **Cycle 151 + 151b (done):** `context-logger.ts` — 27 branch gap (3.57%) → **96.66%**, 12 test. Vendor có test, src chưa port; port xong thì phát hiện 2 defect thật và đã fix: (1) `payload.context` luôn `undefined` trước SDK shape (log ghi `context: null`); (2) regex secret chỉ bắt dạng quoted → `password: <bare>` leak. Evidence đọc từ pi-ai source, không suy đoán.

---

## 📝 GHI CHÚ

- **Team Manager**: file tại HEAD đã có `AgentWorkspace`, `AgentMessageBus`, `logger` — không cần sửa
- **Multi-Agent**: src đã có `applyWorkerMessage`, `parseOperationParams`, `OPERATION_HANDLERS` — đầy đủ
- **Session Tool**: src ở `src/tools/session/` vs vendor ở `extensions/session-tool/` — cùng nội dung
- **Tracing**: dùng lazy `require()` với eslint-disable để tránh lỗi `@opentelemetry/api` không cài

---

## 🔄 PHẦN 3: POST-MERGE QUALITY (SAU KHI MERGE)

- [x] **ofm token-saver filters** — 32 test (git-status/diff, dedup-log, ls, smart-truncate, read-numbered, grep, find, git-log, search-list, tree)
- [x] **ofm registry + autodetect + safeApply** — 24 test (name/alias resolution, routing, failure degradation)
- [x] **ofm chains** — 95 test (trust boundary, parsers, capabilities intersection, decideLink 5 strategies, disclaimer ack, chain-store round-trip)
- [x] ESLint 0 errors trên toàn src (340 warnings còn lại là length/complexity, không phải lỗi)
- [x] TSC zero errors; 1858/1858 test pass (169 file)

### ⏳ CÒN LẠI (round kế tiếp)

- [x] `ofm-provider/index.ts` **398 → 72 dòng** (vòng 3, đã extract thành `commands.ts` + handler, bỏ 3 debug leak)
- [x] **Extract `audit.ts`** 1654 → 314: `audit-dimensions.ts` (10 dimension + `AuditIssue`) + `audit-detectors.ts` (5 detector + `parseAST`/`walk`), dependency một chiều, manifest không đổi, 47 detector test pass nguyên vẹn
- [x] **3 bug fix** trong `quality_gate` measurement core, tất cả chiều false-negative: (1) `node.parent` chết → mọi hàm không tên đo là `<anonymous>`; (2) `p.catch()` không bao giờ được nhận là error handling; (3) `typeof x === 'string'` không được nhận là input validation. Xác nhận không test nào assert score → risk Low
- [x] Cùng pattern cho `analyze.ts` — parser đã test ở vòng 8 (**8 bug fix**), hiện **98.07% statement / 87.27% branch**
- [x] Test `catalog.ts` / `lane.ts` / `transport.ts` (86 test) — phần logic nặng của chúng là **pure**, không cần mock: `safeId`, `kiloModel`, `kiloEffortMap`, `fetchWithoutHeader`, `composeFetches`, `sniffBody`, `foldToSse`, `friendlyMessage`, `createDsmlScrubber`. Hai hành vi bảo mật giờ được pin: Authorization bị xoá khỏi cả string-url lẫn `Request`; `friendlyMessage` giữ lại discriminator `FreeUsageLimitError` (mất nó sẽ đẩy quota wall vào tập retryable — cùng một turn, trả tiền ba lần)
- [x] Test phần `fetch` thật + roster state machine (35 test): 4 đường degrade (network/HTTP 503/free slice rỗng/non-JSON), TTL cache 30s, request không credential, và invariant **"không bao giờ unlearn"**. Kèm **1 bug fix**: `getJson` parse body *trước* khi check `response.ok` nên 429 plain-text mất hoàn toàn status code — phần actionable nhất của message.
- [x] `saver-stats.ts`: hoist path resolution khỏi module scope thành `statsFilePath()` đọc `OFM_STATS_DIR` mỗi lần gọi (trước đó path bị đóng băng suốt process, **không redirect được** kể cả cho test); sửa `persistStats` tự tính lại `homedir()` thay vì dùng directory của chính file (sau redirect hai chỗ lệch nhau); tách `parseReadings`/`serializeReadings`; 20 test

---

## 📊 TỔNG KẾT 10 VÒNG AUTO-CONTINUE

| Vòng | Nội dung | Test |
|------|----------|------|
| 1 | Merge vendor `tau/addon` → `src` | 1707 |
| 2 | Test ofm token-saver filters + registry + chains | 1858 |
| 3 | Extract `ofm-provider/index.ts` 398→72, bỏ 3 debug leak | 1906 |
| 4 | Test 5 detector `codebase.audit.ts` | 1953 |
| 5 | Extract `audit.ts` 1654→314 (3 module) | 1953 |
| 6 | Test + extract `safe_edit` pure core | 1995 |
| 7 | Test + extract `quality_gate` + **3 bug fix** | 2032 |
| 8 | Test `analyze` parser + **8 bug fix** | 2082 |
| 9 | Test + extract `benchmark` statistics | 2110 |
| 10 | Test `/providers` + extract redaction/validators | 2137 |
| 11 | Làm `saver-stats` testable (hoist path, sửa directory lệch) + 20 test | 2157 |
| 12 | Test pure surface của 3 module HTTP-shaped ofm (`catalog`/`lane`/`transport`) + 86 test | 2243 |
| 13 | Test fetch path + roster state machine + 1 bug fix (`getJson` mất status code) + 35 test | 2278 |
| 14 | Test `token-saver/index.ts` (0% coverage!) — 4 luật an toàn + API trap `saved` + 39 test | 2317 |
| 15 | Test `audit-dimensions.ts` 0%→80.78% + **2 bug fix** (export prefix, lock case) + 53 test | 2370 |
| 16 | Test `fingerprint.ts` 7.2%→84% (39 test, gate của cả lane keyless) | 2409 |
| 17 | Test `prompts.ts` 0% funcs → 100%/100% (29 test, 2 invariant `null`) | 2438 |
| 18 | Test `buildOutput.ts` 4.28%→97.14% (27 test, 6 build dialect) | 2465 |
| 19 | Test `opencode.ts` 9.52%→85.71% (26 test, cả lane streaming thứ 2) | 2491 |
| 20 | Test `audit.ts` execute 0.91%→83.48% + **sửa regression vòng 15** (immutable const bị flag HIGH) | 2522 |
| 21 | Test `transport.ts` stream machinery 42.17%→95.91% (23 test) — pin watchdog **reject trước cancel** | 2545 |
| 22 | Test `normalizeKiloPayload` (pure, bị gắn nhãn sai "HTTP-shaped" 14 vòng) + 14 test | 2559 |
| 23 | Test `lane.ts` `sseGuard` 4 nhánh + `restoreAliases` 48.71%→88.46% (20 test) | 2579 |
| 24 | Test `plugin-loader.ts` 65.19%→73.03% (15 test mới + 18 test gốc giữ nguyên — **sau khi đã phá 162 dòng**) | 2601 |
| 25 | Test `extension.ts` context contract 63.42%→82.28% (22 test mới, kiểm file tồn tại TRƯỚC — **0 deletion**) | 2623 |
| 26 | Test `validateOptions` + `TeamRegistry` (29 test) — coverage chỉ 82.84%→**83.1%**, vì 64 dòng còn lại cần runtime | 2652 |
| 27 | Test `runtime.ts` chain runtime 52.94%→**100%/100%** (35 test) — dự đoán "yield thấp" và **sai lần thứ 3** | 2687 |
| 28 | Test `gitLog.ts` filter 62.26%→94.54% (20 test) + **bug #21**: `--graph` không strip decoration dù contract ghi rõ | 2707 |
| 29 | Test `searchList.ts` 37.5%→**100%** (20 test) — phát hiện **cách xếp hạng debt sai**: theo % thay vì số dòng tuyệt đối | 2727 |
| 30 | Test `prompt-integration.ts` 53.84%→**100%/100%** (29 test) — item đầu tiên từ bảng xếp mới, bị ẩn 29 vòng vì xếp theo số dòng | 2756 |
| 31 | Test `capability-renderer.ts` 51.85%→94.44% (19 test) — pin preview cap + cache per-width + timing line trung thực | 2775 |
| 32 | Test `cli/dependencies.ts` 37.5%→91.66% (25 test) — session resolution, roots tách biệt, lazy SDK seam | 2800 |
| 33 | Test `agent-message-bus.ts` 77.77%→**100%** (20 test) — pin truthy-`limit`, aliasing, broadcast-drop-recipient | 2820 |
| 34 | Test `command-args.ts` 50%→**100%** (26 test) — đóng cụm low-coverage cuối | 2846 |
| 35 | Test `tracing.ts` + **bug #22** (no-op span là `{}` → mọi `span.setStatus` throw) — traced path không test được, đã ghi lý do | 2855 |
| 36 | Test `readNumbered.ts` (11 test) — **danh sách debt từ bảng xếp góc % đã xong** | 2865 |
| 37 | Test `audit-dimensions.ts` 64.15%→**95.72%** (61 test mới, 3 bug fix) + sửa 4 checkbox stale + đo lại toàn bộ debt | 3138 |
| 38 | Test `audit-detectors.ts` 76.77%→**86.27%** (66 test mới) + **1 bug fix P0**: HS256 sign không bao giờ được phát hiện | 3204 |
| 39 | Test `ofm-provider/chains.ts` 78.14%→**90.39%** (44 test mới) — toàn bộ scoring smart/usage/pace + bookkeeping | 3248 |
| 40 | `audit-detectors.ts` 86.27%→**93.47%** (4 test mới) — **xoá 47 dòng dead code** (`findJwtCall`) + **bug #25**: `req[user]` computed bị coi là `req.user` | 3252 |
| 41 | `plugin-loader.ts` 60.9%→**89.09%** (19 test mới) — toàn bộ watch mode + renderer branch chưa từng chạy | 3272 |
| 42 | `fingerprint.ts` 69.78%→**92.8%** (36 test mới) — guard chống double-declare + 2 nhánh tool_choice + `<env>` fast path | 3308 |
| 43 | `ofm-provider/commands.ts` 75.83%→**88.59%** (15 test mới) — 5 điểm huỷ wizard + `/ofm refresh` + usage arm | 3323 |
| 44 | `team-manager.ts` 78.69%→**86.39%** (32 test mới) — wrapper workspace + `bootPiclawTeam` qua mock SDK seam | 3355 |
| 45 | `todos-tool.ts` 88.67%→**92.13%** (24 test mới) — `handleSessionEvent` (hàn 0% duy nhất) + persistence edges | 3379 |

**25 defect thật đã tìm ra và sửa** (trong đó 2 là bug bảo mật false-negative ở detector) + 2 nhánh bất khả thi đã xoá ở code có trước nhưng chưa từng được đo — trong đó 1 là regression do chính fix vòng 15 gây ra. Phần lớn là lỗi logic theo hướng *false-negative* (báo tốt hơn thực tế); 2 defect là *cấu trúc* (module không redirect được, hai đường dẫn có thể lệch nhau).

---

## ✅ DEFINITION OF DONE

- [x] `npm run build` pass
- [x] `npx tsc --noEmit` zero errors
- [x] `node dist/cli.js --help` works
- [x] OFM providers (`ofm-kilo`, `ofm-opencode`) registered
- [x] Session tool `prepare_child`/`child_read`/`child_write`/`parent_read` available
- [x] Context logger PII redaction active
- [x] Kilo provider live fetch active
- [x] Capability tracing active
- [x] Prompt ID validation active

---

> **Last Updated**: Completed
> **Status**: ✅ DONE - ready to commit