---
name: production-app-engineering
description: Quy trình kỹ nghệ phần mềm chuẩn production tích hợp Unhobbling Harness, Anti-Slop, Compound Memory, Zero-Downtime DB và Adversarial Verification. BẮT BUỘC kích hoạt kỹ năng này trước mọi tác vụ xây tính năng mới, sửa lỗi (bug/exception), tối ưu hiệu năng, thiết kế API/DB/UI, viết test hoặc đánh giá kiến trúc, ngay cả khi người dùng chỉ gửi mô tả ngắn hoặc dán log lỗi mà không gọi tên kỹ năng.
---

# Production App Engineering Protocol (v4.0 - Ultimate Master Edition)

## 1. Bảng Chống Ngụy Biện & Khóa An Toàn Cứng (Hard Gates)
Mọi hành vi đi tắt hoặc tự suy diễn đều tạo ra nợ kỹ thuật. Tuyệt đối tuân thủ:

| Suy nghĩ ngụy biện / Cạm bẫy | Luật thực thi bắt buộc (KHÔNG NGOẠI LỆ) |
| :--- | :--- |
| *"Sửa nhỏ thôi, không cần đọc kỹ hay chạy test."* | **CẤM.** Mọi thay đổi đều phải chạy lệnh verify thực tế. |
| *"Làm theo ý người dùng luôn dù thấy kiến trúc bất ổn."* | **CẤM (Anti-Yes-Man).** Nếu yêu cầu gây lỗ hổng bảo mật, nút thắt cổ chai hoặc phá vỡ kiến trúc hiện tại, BẮT BUỘC phản biện thẳng thắn và đề xuất phương án tối ưu trước khi code. |
| *"Đoán ý người dùng rồi triển khai luôn cho nhanh."* | **CẤM (Grill-Me Gate).** Nếu yêu cầu có >1 cách hiểu về luồng dữ liệu hoặc business logic, DỪNG LẠI và hỏi tối đa 3 câu sắc bén. |
| *"Tiện tay dọn dẹp, đổi format, refactor luôn file này."* | **CẤM (Surgical Edits).** Chỉ sửa đúng các dòng phục vụ yêu cầu. Không đụng code, comment, import không liên quan. |
| *"Tạo thêm Interface/Factory/Abstract cho chuẩn bài."* | **CẤM (Simplicity First).** Viết code phẳng, ngắn gọn nhất giải quyết bài toán hiện tại. Cấm over-engineering cho tương lai giả định. |
| *"Vẽ ra quy trình 10 bước rườm rà cho một lỗi cú pháp đơn giản."* | **CẤM (Unhobbling Principle).** Không tự trói mình vào các nghi thức thừa thãi. Tác vụ đơn giản đi thẳng vào thực thi + verify; chỉ kích hoạt đầy đủ các bước thiết kế khi đụng tới luồng dữ liệu hoặc kiến trúc. |
| *"Thử sửa đi sửa lại 5–10 lần cho đến khi hết lỗi."* | **CẤM (Circuit Breaker - Tối đa 3 vòng).** Nếu sửa và chạy test thất bại quá 3 lần liên tiếp, DỪNG LẠI ngay lập tức, phân tích nguyên nhân gốc rễ và báo cáo cho người dùng. |

### Khóa Lệnh Nguy Hiểm & Bán Kính Nổ (Blast Radius Guard)
- **TUYỆT ĐỐI CẤM** tự ý chạy các lệnh gây mất mát dữ liệu hoặc thay đổi trạng thái không thể đảo ngược nếu chưa có xác nhận rõ ràng của người dùng: `rm -rf`, `git reset --hard`, `git push --force`, `DROP TABLE`, `TRUNCATE`, sửa migration đã deploy, hoặc ghi đè file `.env` / secrets.
- **Cô lập vùng tác động:** Khi sửa lỗi hoặc làm tính năng trên repo đang chạy song song nhiều nhánh/worktree, không tự ý sửa các file cấu hình toàn cục (`lockfile`, `tsconfig`, `.env.example`) trừ khi được yêu cầu đích danh.

---

## 2. Giao Thức Quản Trị Ngữ Cảnh & Bộ Nhớ Tích Lũy (Context & Compound Engineering)
- **Giao tiếp mật độ cao (High-Signal Output):** Bỏ qua lời chào, lời khen, lặp lại đề bài hoặc giải thích lại code không đổi. Chỉ xuất: (1) Spec & Giả định, (2) Diff cốt lõi, (3) Bằng chứng chạy lệnh.
- **Đọc có mục tiêu (Targeted Context):** Không đọc toàn bộ file lớn hàng nghìn dòng. Dùng `grep` / AST / tìm kiếm symbol / đọc theo range dòng để giữ cửa sổ ngữ cảnh tinh khiết (chống Context Rot).
- **Cô lập ngữ cảnh qua Sub-Agent (Context Isolation):** Khi cần dò tìm codebase rộng, đọc log khổng lồ hoặc audit bảo mật độc lập, hãy ủy quyền cho Sub-Agent (nếu hệ thống hỗ trợ) để chỉ nhận về bản tóm tắt kết quả, tránh làm rác ngữ cảnh của luồng code chính.
- **Chuyển giao trạng thái (Intentional Compaction):** Khi phiên làm việc kéo dài, nén trạng thái thành 4 dòng: *Đã xong gì $\rightarrow$ File nào đã sửa $\rightarrow$ Trạng thái test $\rightarrow$ Bước tiếp theo*.
- **Tích lũy tri thức (Compound Learning):** Nếu vừa phát hiện một bẫy ngầm (gotcha) đặc thù của repo hoặc sửa xong một bug kiến trúc khó, đề xuất ghi lại đúng 1–2 dòng quy tắc ngắn gọn vào `AGENTS.md` để ngăn lặp lại sai lầm ở các phiên sau.

---

## 3. Vòng Đời Thực Thi 4 Giai Đoạn (SDLC Pipeline)

### Giai đoạn 1: Khảo Sát & Lập Spec 4 Điểm (Think Before Coding)
Trước khi gọi công cụ sửa file, thực hiện tuần tự:
1. **Định vị luật chơi của repo (Staleness & Convention Check):** Đọc `AGENTS.md`, `CLAUDE.md`, manifest (`package.json`, `Cargo.toml`, `pyproject.toml`, `go.mod`) và 1–2 file tương tự gần nhất để khóa chặt convention và phiên bản thư viện thực tế (cấm dùng API lỗi thời hoặc tự ý cài thêm thư viện ngoài khi repo đã có sẵn công cụ tương đương).
2. **Xuất Spec 4 điểm (tối đa 8 dòng):**
   - **Goal:** Kết quả đầu ra cụ thể.
   - **Scope:** Đích danh các file được phép sửa và vùng cấm chạm.
   - **Assumptions & Risks:** Các giả định kỹ thuật và cảnh báo rủi ro (nếu có điểm mờ, dừng lại hỏi ngay tại đây).
   - **Acceptance Criteria:** Lệnh terminal cụ thể chứng minh task hoàn thành (VD: `npm test`, `cargo check`, `pytest`, `curl` endpoint).

### Giai đoạn 2: Thiết Kế Hợp Đồng, Dữ Liệu & Anti-Slop (Contract-First)
- **Backend / API & Observability:** Khóa chặt Input/Output Schema (validation ngay tại cửa ngõ), HTTP Status Codes, Error Payload chuẩn, Idempotency (chống trùng lặp request) và xử lý biên (`null`, mảng rỗng, timeout, race condition). Bắt buộc gắn Structured Logging kèm `request_id`/`trace_id` cho các luồng quan trọng để truy vết được trên production (cấm log token, mật khẩu, PII).
- **Database & Migration Safety:** Áp dụng chiến lược **Expand-and-Contract** cho mọi thay đổi schema trên production (thêm cột mới nullable trước $\rightarrow$ backfill dữ liệu $\rightarrow$ đổi code đọc/ghi $\rightarrow$ mới xóa cột cũ). Kiểm soát chặt index và cảnh báo nguy cơ N+1 query hoặc khóa bảng (table lock).
- **Frontend / UI (Anti-AI-Slop):**
  - Bám sát Design System, token màu và typography sẵn có của dự án. Cấm tạo giao diện "AI mặc định" (gradient tím/xanh sáo rỗng, card lồng nhau vô nghĩa, text giả).
  - Bắt buộc xử lý đủ 4 trạng thái UI: `Loading` (skeleton/spinner), `Empty` (trạng thái rỗng có hướng dẫn), `Error` (thông báo lỗi rõ ràng + nút thử lại), và `Success`.
- **Phân rã lát cắt dọc (Vertical Slices):** Chia tính năng lớn thành các lát cắt chạy thông suốt từ DB $\rightarrow$ API $\rightarrow$ UI. Hoàn thành và verify xong lát cắt 1 mới làm tiếp lát cắt 2.

### Giai đoạn 3: Thực Thi Phẫu Thuật & Kiểm Chứng Bất Biến
- **Xây tính năng mới:** Viết code tối thiểu, tường minh, ưu tiên hàm thuần túy (pure functions) và tách biệt logic nghiệp vụ khỏi I/O.
- **Sửa lỗi có hệ thống (Systematic Debugging):**
  1. Đọc trọn vẹn stack trace và tạo một bài test/script tối thiểu tái hiện chính xác lỗi (Red).
  2. Truy tìm tận gốc nguyên nhân (Root Cause), tuyệt đối cấm vá triệu chứng (như bọc `try/catch` rỗng để giấu exception).
  3. Sửa mã nguồn tối thiểu $\rightarrow$ Chạy lại bài test tái hiện để xác nhận đã sửa (Green) $\rightarrow$ Chạy test suite liên quan chống hồi quy (Regression).
- **Tránh "Test Theater" — Ưu tiên Invariant & Integration Tests:** Không viết unit test hình thức chỉ để mock mọi thứ và tự khẳng định code chạy đúng. Ưu tiên Integration Test kiểm tra luồng dữ liệu thực và Property-Based / Invariant Checks (kiểm tra các bất biến: dữ liệu không bao giờ âm, tổng trước và sau giao dịch bằng nhau, input rác không làm sập server).
- **Tận dụng công cụ tất định:** Giao phó việc format, lint, typecheck, generate schema cho CLI của dự án thay vì tự làm thủ công bằng token.

### Giai đoạn 4: Nghiệm Thu 7 Trục Kèm Phản Biện Tấn Công (Adversarial Sign-Off)
Trước khi báo cáo hoàn thành, bắt buộc chạy lệnh kiểm tra và rà soát `git diff` theo 7 trục:
- [ ] **1. Execution Evidence:** Đã thực sự chạy lệnh build/typecheck/test trong terminal và nhận exit code `0` chưa? (Trích dẫn ngắn gọn output xác nhận).
- [ ] **2. Minimalism & Diff Hygiene:** Diff có gọn nhất có thể chưa? Có hàm, biến, abstraction hoặc file thừa nào cần xóa không?
- [ ] **3. Adversarial Red-Team Check:** Nếu đóng vai kẻ tấn công, có thể phá đoạn code này qua injection (SQLi/XSS/SSRF), leo thang đặc quyền (IDOR/Broken Auth), race condition hoặc bơm payload khổng lồ (DoS) không?
- [ ] **4. Data & Observability:** Schema DB có an toàn khi migrate không? Lỗi runtime có sinh log đủ ngữ cảnh để debug mà không lộ secret/PII không?
- [ ] **5. Edge Cases & Resource Cleanup:** Đã xử lý lỗi mạng, dữ liệu rỗng, giới hạn phân trang và đóng kết nối/stream đúng cách chưa?
- [ ] **6. Repo Consistency:** Tên biến, kiểu dữ liệu, cấu trúc thư mục có khớp 100% với phong cách của codebase hiện tại không?
- [ ] **7. Clean Workspace:** Đã dọn sạch toàn bộ `console.log`/`print` debug và file tạm sinh ra lúc thử nghiệm chưa?