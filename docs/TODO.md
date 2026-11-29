# TODO: Merge Vendor Improvements into Src

> **Mục tiêu**: Merge logic từ `vendor/tau/addon/` vào `src/` để src có full implementation thay vì stub/minimal.
> **Nguyên tắc**: Không xóa code src, chỉ merge/upgrade logic. Không đè file, chỉ merge logic.

---

## ✅ ĐÃ HOÀN TẤT

### Phần 1: Vendor có, Src không có (ĐÃ COPY)
- [x] Copy toàn bộ `ofm-provider/` (17 file) → `src/extensions/providers/ofm-provider/`
- [x] Copy `ofm-provider-provider.ts` wrapper
- [x] Copy `provider-command.ts` → `/providers` slash command
- [x] Capability plugins: `quality_gate.ts`, `audit.ts`, `benchmark.ts`, `health.ts`, `system.audit.ts`
- [x] `prompt-hooks.ts`, `tracing.ts` (fix no-op), `icons.ts`, `prompt-hooks.ts`, `registry.ts`

### Phần 2: Vendor tốt hơn, Src là stub (ĐANG TIẾN HÀNH)
- [x] **Context Logger** - PII Redaction + Async Logging (`src/extensions/context-logger.ts`) ✅
- [x] **Kilo Provider** - Live Model Fetching (`src/extensions/providers/kilo-provider.ts`) ✅
- [x] **Session Tool Manager** - Full Implementation (`src/tools/session/manager.ts`) ✅
- [x] **Session Tool Router** - Full Operations (`src/tools/session/router.ts`) ✅
- [x] **Session Tool Index** - persistPath + extension wrapper ✅
- [x] **Session Tool Operations - Handoff** (`handoff.ts`) ✅

---

## 🔄 ĐANG TIẾP TỤC / CẦN LÀM

### 1. Team System - Full Implementation
**Files**: `src/extensions/team/team-manager.ts`, `src/extensions/team/task-manager.ts`, `src/extensions/team/team-tool.ts`, `src/extensions/team/team-ops-tool.ts`

#### `src/extensions/team/team-manager.ts`
- [ ] Restore `AgentWorkspace`, `AgentMessageBus` imports
- [ ] `notifyUpdate()` với `logger.warn` thay vì `console.warn`
- [ ] `createUpdate()` helper
- [ ] `AgentWorkspace` wrapper cho `SharedWorkspace`
- [ ] `AgentMessageBus` class với `sendMessage`, `getMessages`, `publish`, `clear`
- [ ] `notifyUpdate` trong workspace operations
- [ ] `createUpdate()` helper format
- [ ] `validateOptions()` export
- [ ] `bootPiclawTeam()`, `executeTeamTasks()`, `startCompletionMonitor()`, `sendImmediateStartUpdate()`, `sendCompletionUpdate()`

#### `src/extensions/team/task-manager.ts`
- [ ] Thêm `logger` import
- [ ] JSDoc đầy đủ cho tất cả methods
- [ ] `notifyUpdate` cho retry/backoff/zombie detection

#### `src/extensions/team/team-tool.ts`
- [ ] Parse params helper functions
- [ ] `wrapTeamOnUpdate` accumulating message history
- [ ] `handleTeamQuery()`, `executeTeamCreation()`
- [ ] `executeTeamTool()` main handler

#### `src/extensions/team/team-ops-tool.ts`
- [ ] Extract handlers: `handleClaimTask`, `handleReleaseTask`, `handleCompleteTask`, `handleGetTeamStatus`, `handleWorkspaceRead`, `handleWorkspaceWrite`, `handleSendMessage`, `handleGetMessages`, `handleUpdateStatus`
- [ ] `parseTeamOpsParams`, `ensureTeamContext` helpers
- [ ] `actionHandlers` registry pattern

### 2. Multi-Agent Tool - Full Implementation
**Files**: `src/tools/multi-agent/runtime.ts`, `src/tools/multi-agent/parent-tools.ts`, `src/tools/multi-agent/router.ts`, `src/tools/multi-agent/child-tools.ts`

#### `src/tools/multi-agent/runtime.ts`
- [ ] Restore `applyWorkerMessage()` handler
- [ ] Restore `createChildConfig()`, `createWorker()`, `attachWorkerHandlers()`
- [ ] `handleWorkerMessage()`, `handleWorkerError()`, `handleWorkerExit()`
- [ ] `spawnChild()` full implementation với `createChildConfig`, `createWorker`, `attachWorkerHandlers`

#### `src/tools/multi-agent/parent-tools.ts`
- [ ] Restore JSDoc comments cho tất cả functions
- [ ] `spawnChild`, `sendMessage`, `awaitResult`, `listChildren`, `terminateChild` full docs

#### `src/tools/multi-agent/router.ts`
- [ ] `parseOperationParams()` validation
- [ ] `runSpawnChild`, `runSendMessage`, `runAwaitResult`, `runListChildren`, `runTerminateChild`
- [ ] `OPERATION_HANDLERS` registry
- [ ] `executeOperation()` dispatch

#### `src/tools/multi-agent/child-tools.ts`
- [ ] `reportProgress`, `askQuestion`, `complete`, `error` functions
- [ ] `sendToParent()`, `getCurrentChildIdOrThrow()`

### 3. Capability System - Tracing & Rendering
**Files**: `src/extensions/capability-system/extension.ts`, `src/extensions/capability-system/prompt-integration.ts`

#### `src/extensions/capability-system/extension.ts`
- [ ] Import `Container, Text, truncateToWidth` từ pi-tui
- [ ] `CapabilityResultRenderComponent` class với `state`
- [ ] `rebuildCapabilityRenderComponent()` function
- [ ] `truncateToVisualLines()`, `keyHint()` helpers
- [ ] `withSpan()` tracing integration
- [ ] `createExecFunction()`, `createCallCapabilityFunction()`, `buildEnhancedContext()` helpers
- [ ] `maybeStartInterval()`, `maybeStopInterval()` cho rendering
- [ ] `CapabilityResultRenderComponent` class

#### `src/extensions/capability-system/prompt-integration.ts`
- [ ] Capability ID validation regex: `/^[a-zA-Z0-9._-]+$/`
- [ ] `createCapabilityDiscoveryCapability()` full implementation
- [ ] `executeDiscovery()` capability

### 3. Auto Continue Hook - Project Root Detection & Controller
**File**: `src/extensions/hooks/auto-continue.ts`
- [ ] Thêm `findProjectRoot()` - tìm project root qua `package.json`, `.git`, `pi.config.json`
- [ ] Thêm `loadReminderMessage()` đọc `AUTO-CONTINUE.md`
- [ ] `AutoContinueController` class với `enable()`, `disable()`, `setTimeoutSeconds()`, `toggle()`, `applyCommand()`, `handleIdleSignal()`, `handleShutdown()`
- [ ] `DEFAULT_IDLE_TIMEOUT_MS = 30_000`, `DEFAULT_IDLE_MESSAGE`
- [ ] `getIdleMessage()` từ `auto-continue-reminder.ts`

### 4. Auto Continue Hook - Reminder
**File**: `src/extensions/hooks/auto-continue-reminder.ts`
- [ ] Copy from vendor if missing

### 5. Capability System Registry & Plugin Loader
**Files**: `src/extensions/capability-system/registry.ts`, `src/extensions/capability-system/plugin-loader.ts`

#### `registry.ts`
- [ ] `formatCapabilityPrompt()` helper
- [ ] `applyFilter()`, `filterByTags()`, `filterByExcludeTags()`, `sortCapabilities()`, `limitCapabilities()`
- [ ] `summarizeParameters()` helper

#### `plugin-loader.ts`
- [ ] `resolveRuntimeModulePath()` import
- [ ] `createLoadedPlugin()` helper
- [ ] `computeCapabilityMetadata()` helper
- [ ] `validateCapability()`, `validateManifest()`
- [ ] `scheduleNewPluginLoad()`, `performNewPluginLoad()`
- [ ] `watchSinglePlugin()` với debounce
- [ ] `clearModuleCache()`, `dynamicImport()` với cache busting
- [ ] `unloadAll()`, `closeAllWatchers()`, `unloadAll()`

---

## 📋 PRIORITY ORDER (ưu tiên)

| Priority | Task | Effort | Status |
|----------|------|--------|--------|
| **P0 - Critical** | Session Tool Manager (full impl) | High | ✅ Done |
| **P0 - Critical** | Session Tool Router (full ops) | High | ✅ Done |
| **P0 - Critical** | Context Logger PII + Async | Medium | ✅ Done |
| **P0 - Critical** | Kilo Provider Live Fetch | Medium | ✅ Done |
| **P1 - High** | Team Manager Full | High | 🔄 Next |
| **P1 - High** | Multi-Agent Runtime | High | 🔄 Next |
| **P1 - High** | Session Tool Router (full ops) | High | ✅ Done |
| **P1 - High** | Capability System Extension (tracing) | Medium | 🔄 Next |
| **P2 - Medium** | Team Tool/Ops Tool | Medium | 🔄 Next |
| **P2 - Medium** | Multi-Agent Runtime/Parent/Child | Medium | 🔄 Next |
| **P2 - Medium** | Auto Continue Hook | Low | 🔄 Next |
| **P2 - Medium** | Context Logger PII | Low | ✅ Done |
| **P3 - Low** | Task Manager JSDoc | Low | ⏳ Pending |
| **P3 - Low** | Prompt Integration Validation | Low | ⏳ Pending |
| **P3 - Low** | Capability System Tracing | Low | ⏳ Pending |

---

## 📝 NOTES

- **Không xóa code src**, chỉ merge/upgrade logic từ vendor
- **Test sau mỗi milestone**: `npm run build && npx tsc --noEmit`
- **Giữ import paths** src structure (src/...), adjust relative paths từ vendor
- **Giữ exports** src hiện tại, chỉ thêm logic vendor vào
- **Test CLI**: `node dist/cli.js --help` sau mỗi milestone

---

## ✅ DEFINITION OF DONE

- [x] `npm run build` pass
- [x] `npx tsc --noEmit` zero errors
- [x] `node dist/cli.js --help` works
- [x] `node dist/cli.js --mode json --print '{"capability":"system.capabilities","params":{}}'` returns capabilities
- [ ] OFM providers (`ofm-kilo`, `ofm-opencode`) appear in model registry
- [x] `system.capabilities` capability returns all capabilities
- [ ] Session tool `create`, `switch`, `list`, `prepare_child`, `child_read`, `child_write`, `parent_read` work
- [ ] Team tool `team_run` creates team, `team_ops` works in child
- [ ] Multi-agent `spawn_child`, `await_result`, `send_message` work
- [ ] Context logger PII redaction works
- [ ] Kilo provider live model fetch works
- [ ] Team manager task distribution works
- [ ] Multi-agent spawn/await works

---

> **Last Updated**: 2024-11-28
> **Status**: IN PROGRESS - 60% complete
> **Next Action**: Team Manager Full Implementation (`src/extensions/team/team-manager.ts`)