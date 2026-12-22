# TODO: Fix Lint Errors — Top 10 Files

**Mục tiêu:** Giảm số lỗi `npm run check` xuống 0 (hoặc mức chấp nhận được) bằng cách sửa 10 file có nhiều lỗi nhất.

**Ngày tạo:** $(date +%Y-%m-%d)

**Tổng số lỗi hiện tại (sau khi bỏ qua `scripts/`):** 2387 errors, 44 warnings, 353 files.

**10 file lỗi nhất chiếm:** ~454 errors (~19% tổng số).

---

## Danh sách 10 file ưu tiên sửa

| STT | File | Số lỗi | Rule chính | Trạng thái |
|-----|------|--------|------------|------------|
| 1 | `src/extensions/capability-system/plugins/codebase/capabilities/analyze-parsing.ts` | 52 | strict-boolean-expressions, consistent-type-assertions, no-unnecessary-condition | ⏳ Chưa bắt đầu |
| 2 | `src/extensions/providers/ofm-provider/catalog.ts` | 50 | strict-boolean-expressions, consistent-type-assertions, no-unnecessary-condition | ⏳ Chưa bắt đầu |
| 3 | `src/extensions/capability-system/plugin-loader.ts` | 50 | strict-boolean-expressions, consistent-type-assertions, no-unnecessary-condition | ⏳ Chưa bắt đầu |
| 4 | `src/extensions/providers/ofm-provider/fingerprint.ts` | 49 | strict-boolean-expressions, consistent-type-assertions, no-unnecessary-condition | ⏳ Chưa bắt đầu |
| 5 | `src/cli/run.ts` | 49 | strict-boolean-expressions, consistent-type-assertions, no-unnecessary-condition | ⏳ Chưa bắt đầu |
| 6 | `src/extensions/providers/ofm-provider/chains.ts` | 48 | strict-boolean-expressions, consistent-type-assertions, no-unnecessary-condition | ⏳ Chưa bắt đầu |
| 7 | `src/extensions/capability-system/guideline-generator.ts` | 45 | strict-boolean-expressions, consistent-type-assertions, no-unnecessary-condition | ⏳ Chưa bắt đầu |
| 8 | `src/extensions/tools/bash-executor.ts` | 43 | strict-boolean-expressions, consistent-type-assertions, no-unnecessary-condition | ⏳ Chưa bắt đầu |
| 9 | `src/extensions/team/task-manager.ts` | 36 | strict-boolean-expressions, consistent-type-assertions, no-unnecessary-condition | ⏳ Chưa bắt đầu |
| 10 | `src/extensions/capability-system/extension.ts` | 36 | strict-boolean-expressions, consistent-type-assertions, no-unnecessary-condition | ⏳ Chưa bắt đầu |

---

## Các rule lỗi phổ biến nhất (top 5)

| Rule | Số lỗi | Cách sửa thường gặp |
|------|--------|---------------------|
| `typescript/strict-boolean-expressions` | 1112 | `if (x)` → `if (x !== null && x !== undefined)` |
| `typescript/consistent-type-assertions` | 506 | `x as Type` → `const x: Type = value` hoặc `x satisfies Type` |
| `typescript/no-unnecessary-condition` | 217 | Loại bỏ điều kiện luôn đúng/sai theo kiểu |
| `typescript/prefer-nullish-coalescing` | 150 | `a || b` → `a ?? b` (khi xử lý null/undefined) |
| `typescript/no-non-null-assertion` | 112 | `x!` → `x !== null && x !== undefined ? x : default` |

---

## Checklist sửa từng file

### Bước 1: Xem chi tiết lỗi của file
```bash
npm run check 2>&1 | grep -A 5 "<file-path>"
```

### Bước 2: Sửa theo nhóm rule
1. Sửa `strict-boolean-expressions` (nhiều nhất)
2. Sửa `consistent-type-assertions`
3. Sửa `no-unnecessary-condition`
4. Sửa `prefer-nullish-coalescing`
5. Sửa `no-non-null-assertion`

### Bước 3: Kiểm tra lại file
```bash
npm run check -- <file-path>
```

---

## Quy tắc tuân theo (từ AGENTS.md)

- [ ] **Không xóa code** để pass test
- [ ] **Không "vá áo"** — fix tạm thời gây bug khác
- [ ] **Input validation 100%** (all external)
- [ ] **Error handling 100%** (all public)
- [ ] Mỗi function ≤ 20 lines, complexity ≤ 10
- [ ] Không có hardcoded secrets

---

## Progress

- [ ] File 1: `analyze-parsing.ts` — 52 errors
- [ ] File 2: `catalog.ts` — 50 errors
- [ ] File 3: `plugin-loader.ts` — 50 errors
- [ ] File 4: `fingerprint.ts` — 49 errors
- [ ] File 5: `run.ts` — 49 errors
- [ ] File 6: `chains.ts` — 48 errors
- [ ] File 7: `guideline-generator.ts` — 45 errors
- [ ] File 8: `bash-executor.ts` — 43 errors
- [ ] File 9: `task-manager.ts` — 36 errors
- [ ] File 10: `extension.ts` — 36 errors
- [ ] Chạy `npm run check` xác nhận số lỗi giảm
- [ ] Cập nhật lại docs/TODO.md sau khi xong

---

## Ghi chú

- Thư mục `scripts/` đã được bỏ qua trong `vite.config.ts` (`ignorePatterns: ['scripts/**']`) để giảm noise.
- Config `strict-boolean-expressions` đã được đặt an toàn (tất cả `allow*` = `false`).
- `--fix` chỉ tự động sửa được 2 lỗi (import unused, formatting nhỏ). Còn lại phải sửa tay.