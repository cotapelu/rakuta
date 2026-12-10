# Edge Cases Catalogue

Per FULL.md §13.4 & Phụ lục A — Explicitly list applicable edge cases per domain and show how code handles each.

## Domain: CLI / SDK Tooling

### 1. Invalid CLI Arguments
- **Input**: Malformed flags, unknown commands, missing required args
- **Expected**: Clear error message with usage hint, exit code 2
- **Test**: `tests/cli/args.test.ts` — validates Zod schema rejection
- **Handling**: `src/cli/args.ts` uses Zod for parsing + validation

### 2. Concurrent CLI Invocations
- **Input**: Multiple `rakuta` processes started simultaneously
- **Expected**: No data corruption, proper file locking on session files
- **Test**: `src/tests/concurrent-cli.test.ts` — spawns multiple processes
- **Handling**: File-based mutex in `src/utils/mutex.ts`

### 3. Corrupted Session Files
- **Input**: Session JSON manually edited / truncated / invalid JSON
- **Expected**: Graceful error, option to recover or reset
- **Test**: `src/cli/__tests__/session-store.test.ts` — feeds malformed JSON
- **Handling**: `src/cli/session-store.ts` try/catch with Schema validation

### 4. Network Failure During Provider Calls
- **Input**: DNS timeout, connection refused, TLS handshake failure
- **Expected**: Retry with exponential backoff (max 3), then clear error
- **Test**: `src/extensions/providers/__tests__/network-failures.test.ts` — mocks fetch failures
- **Handling**: Provider base class in `src/extensions/providers/base-provider.ts` with retry logic

### 5. Large Output Streaming
- **Input**: Command produces >10MB stdout/stderr
- **Expected**: Stream without buffering OOM, respect backpressure
- **Test**: `src/tools/__tests__/streaming.test.ts` — generates large output
- **Handling**: Node.js streams with `highWaterMark` tuning

### 6. Signal Handling (SIGINT/SIGTERM)
- **Input**: User presses Ctrl+C, system sends SIGTERM
- **Expected**: Clean shutdown, save session state, release locks
- **Test**: `src/runtime/__tests__/signal-handling.test.ts` — sends signals to child process
- **Handling**: `src/runtime/lifecycle.ts` registers handlers with cleanup

### 7. Disk Full / Permission Denied
- **Input**: No space left on device, EACCES on config dir
- **Expected**: Actionable error message, non-zero exit, no partial writes
- **Test**: `src/utils/__tests__/disk-errors.test.ts` — mocks fs errors
- **Handling**: `src/utils/package-root.ts`, `src/cli/session-store.ts` check errors

### 8. Malformed Provider Response
- **Input**: Provider returns invalid JSON, missing fields, wrong types
- **Expected**: Validation error, fallback to cached models, clear message
- **Test**: `src/extensions/providers/__tests__/malformed-response.test.ts`
- **Handling**: Zod schemas in `src/extensions/providers/models/index.ts`

### 9. Version Mismatch (CLI vs SDK)
- **Input**: Global CLI version differs from local project SDK version
- **Expected**: Warning but continue, or auto-sync if safe
- **Test**: `src/cli/__tests__/version-mismatch.test.ts`
- **Handling**: Version check in `src/cli/run.ts`

### 10. Concurrent Config Modification
- **Input**: Two processes writing to `.rakuta/config.json` simultaneously
- **Expected**: Atomic writes, no corruption, last-write-wins with merge
- **Test**: `src/cli/__tests__/concurrent-config.test.ts`
- **Handling**: Write-temp-rename pattern in `src/cli/session-store.ts`

### 11. Plugin/Extension Load Failure
- **Input**: Extension file has syntax error, missing export, throws on init
- **Expected**: Skip faulty extension, log error, continue with others
- **Test**: `src/extensions/__tests__/plugin-load-failure.test.ts`
- **Handling**: `src/extensions/capability-system/plugin-loader.ts` try/catch per plugin

### 12. WebSocket / SSE Connection Drop
- **Input**: Realtime connection lost during long-running operation
- **Expected**: Auto-reconnect with backoff, resume from last event ID
- **Test**: `src/extensions/__tests__/reconnection.test.ts`
- **Handling**: Event bus in `src/extensions/team/agent-message-bus.ts`

### 13. Unicode / Path Edge Cases
- **Input**: Filenames with emoji, RTL chars, very long paths (>260), symlinks
- **Expected**: Handle gracefully, no crashes, correct display
- **Test**: `src/utils/__tests__/path-edge-cases.test.ts`
- **Handling**: `src/utils/package-root.ts` uses `fileURLToPath`

### 14. Timezone / DST Transitions
- **Input**: Scheduled tasks across DST boundary, timestamp parsing
- **Expected**: Correct UTC handling, no duplicate/missed executions
- **Test**: `src/runtime/__tests__/timezone.test.ts`
- **Handling**: All timestamps stored as UTC ISO strings

### 15. Memory Pressure (Large Projects)
- **Input**: Indexing 100k+ files, AST parsing large codebases
- **Expected**: Streaming/chunked processing, GC-friendly, <500MB RSS
- **Test**: `src/tools/indexer/__tests__/memory-pressure.test.ts`
- **Handling**: `src/tools/indexer/ast-scanner.ts` uses async iterators

---

## Domain: Multi-Agent / Team Operations

### 16. Worker Process Crash
- **Input**: Child worker exits with non-zero, OOM killed, segfault
- **Expected**: Parent detects, marks task failed, cleans up resources
- **Test**: `src/tools/multi-agent/__tests__/worker-crash.test.ts`
- **Handling**: `src/tools/multi-agent/runtime.ts` monitors exit codes

### 17. Message Bus Partition / Timeout
- **Input**: Parent-child communication channel stalls
- **Expected**: Timeout triggers task cancellation, cleanup
- **Test**: `src/tools/multi-agent/__tests__/message-timeout.test.ts`
- **Handling**: `src/tools/multi-agent/message-bus.ts` with heartbeat

### 18. Circular Task Dependencies
- **Input**: Task A depends on B, B depends on A (via dynamic discovery)
- **Expected**: Detection at submission, clear error, no deadlock
- **Test**: `src/extensions/team/__tests__/circular-deps.test.ts`
- **Handling**: `src/extensions/team/task-manager.ts` topological sort

---

## Test Verification

All edge cases above **MUST** have:
- [ ] Automated test in test suite
- [ ] Test name references this catalogue entry
- [ ] CI runs test on every PR

Run `npm run test:coverage` to verify coverage includes edge case tests.