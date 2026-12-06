<p align="center">
  <a href="README.md">English</a> &nbsp;·&nbsp; <strong>Tiếng Việt</strong>
</p>

<h1 align="center">solomon.</h1>

<p align="center">
  Sân khấu Multi-Agent tối giản &amp; Canvas thiết kế workflow trực quan cho <strong>Claude Desktop</strong>, <strong>Google Antigravity</strong>, <strong>OpenAI Codex</strong> và <strong>Claude Code</strong>.<br />
  Biến khung chat AI quen thuộc của bạn thành một đội ngũ chuyên gia phối hợp trực quan.
</p>

<p align="center">
  <img src="docs/images/stage-live.png" alt="Sân khấu Solomon Multi-Agent" width="100%" />
</p>

<p align="center">
  <em>Đội hình SoloBots cùng phối hợp trên một sân khấu tối giản, gọn mắt và không gây xao nhãng.</em>
</p>

---

## Nền tảng hỗ trợ

**Solomon** mang không gian làm việc multi-agent trực quan vào ngay những công cụ AI bạn đang dùng trên **macOS, Windows và Linux**. Chỉ cần mô tả mục tiêu hoặc tự thiết kế đội ngũ trên Canvas, xem trước kế hoạch phối hợp rồi bấm chạy để nhận kết quả sắc bén hơn.

| Ứng dụng | Trải nghiệm Stage & Canvas | Cú pháp gọi |
| --- | --- | --- |
| **Claude Desktop** | Sân khấu & Canvas tích hợp ngay trong chat | `/solomon` hoặc `@solomon` |
| **Google Antigravity** | Sân khấu trong chat, Side Pane (`+`) & Sidebar trái | `/solomon` hoặc `@solomon` |
| **OpenAI Codex** *(App / IDE / CLI)* | Sân khấu tích hợp *(App/IDE)* · Sân khấu trình duyệt *(CLI)* | `$solomon`, `/solomon` hoặc `@solomon` |
| **Claude Code** | Sân khấu trực tiếp trên trình duyệt | `/solomon` hoặc `@solomon` |

---

## Cài đặt

> **Yêu cầu:** **Node.js 20+** và **Git** (trên Windows, [Git for Windows](https://git-scm.com/downloads/win) đã đi kèm sẵn **Git Bash**). Chạy lệnh trong Terminal của máy, sau đó khởi động lại ứng dụng AI.

### macOS, Linux & Windows (Git Bash)

```bash
# Tự động nhận diện và cài đặt cho các ứng dụng AI trên máy
curl -fsSL https://raw.githubusercontent.com/Shaun-le/Solomon/main/scripts/install.sh | bash

# Hoặc cài riêng cho từng ứng dụng
curl -fsSL https://raw.githubusercontent.com/Shaun-le/Solomon/main/scripts/install.sh | bash -s -- --target claude
curl -fsSL https://raw.githubusercontent.com/Shaun-le/Solomon/main/scripts/install.sh | bash -s -- --target antigravity
curl -fsSL https://raw.githubusercontent.com/Shaun-le/Solomon/main/scripts/install.sh | bash -s -- --target codex
curl -fsSL https://raw.githubusercontent.com/Shaun-le/Solomon/main/scripts/install.sh | bash -s -- --target all
```

### Windows (PowerShell)

```powershell
git clone https://github.com/Shaun-le/Solomon.git "$env:USERPROFILE\.solomon-plugin"
cd "$env:USERPROFILE\.solomon-plugin"
npm run install:all   # hoặc: install:claude | install:antigravity | install:codex
```

Khởi động lại ứng dụng AI sau khi cài xong là bạn có thể dùng ngay.

<details>
<summary><strong>Cách cài khác (kéo thả trên Claude Desktop / Claude Code CLI)</strong></summary>

- **Claude Desktop (gói `.mcpb`):** Tải [`solomon.mcpb`](https://github.com/Shaun-le/Solomon/releases/download/latest/solomon.mcpb) tại GitHub Releases, mở **Claude Desktop → Settings → Extensions** rồi kéo thả vào.
- **Claude Code:**
  ```bash
  claude mcp add solomon -- npx -y github:Shaun-le/Solomon
  ```

</details>

### Sân khấu trên trình duyệt (cho Codex CLI & Claude Code)

Nếu bạn làm việc trên terminal với Codex CLI hoặc Claude Code, chỉ cần một lệnh để mở sân khấu trực quan và Canvas ngay trên trình duyệt:

```bash
# Theo dõi phiên Codex CLI
npx -y github:Shaun-le/Solomon stage --host codex

# Theo dõi phiên Claude Code
npx -y github:Shaun-le/Solomon stage --host claude
```

---

## Điểm nổi bật

### Sân khấu trực quan tối giản

- **Tiêu đề `solomon.` thích ứng**: Tự động đổi phong cách theo sắc thái của công việc.
- **SoloBots sinh động**: Nhìn thoáng qua là biết thành viên nào đang chờ, đang làm việc, đang nảy ý tưởng, đã hoàn tất hay đang nghỉ.
- **Không rối mắt**: Mỗi agent đang hoạt động chỉ hiển thị trạng thái ngắn gọn thay vì đổ dòng chữ dài liên tục.

### Canvas thiết kế Workflow

Bấm **Tuỳ chỉnh** trên sân khấu (hoặc gõ `/solomon studio`) để tự thiết kế và chỉnh sửa đội ngũ trực quan. Kéo di chuyển bảng vẽ, phóng to/thu nhỏ, sắp xếp các agent, nối nhánh chạy song song, chỉnh chỉ dẫn, thêm bước duyệt thủ công và tuỳ biến ngoại hình từng SoloBot với bản xem trước trực tiếp.

<p align="center">
  <img src="docs/images/stage-studio.png" alt="Solomon Canvas thiết kế Workflow" width="100%" />
</p>

### Trang phục & Dark Mode

Đổi trang phục cho cả đội trong một cú click (**Mặc định**, **Xmas**, **Pool**, **Beach**) hoặc tự phối mũ, kính, áo và phụ kiện riêng cho từng thành viên.

<p align="center">
  <img src="docs/images/stage-outfits.png" alt="Trang phục SoloBots" width="100%" />
</p>

Tự động đồng bộ giao diện sáng / tối theo ứng dụng của bạn:

<p align="center">
  <img src="docs/images/stage-dark.png" alt="Sân khấu Solomon ở chế độ Dark Mode" width="100%" />
</p>

---

## Hướng dẫn sử dụng cơ bản

### 1. Bắt đầu từ một mục tiêu

Gõ `/solomon` (hoặc `@solomon`, hay `$solomon` trên Codex) kèm điều bạn muốn thực hiện:

```text
/solomon Đánh giá luồng onboarding hiện tại và đề xuất 3 cải tiến hiệu quả nhất
```

Mặc định, Solomon sẽ mở **bản xem trước** gồm đội hình và các bước phối hợp để bạn kiểm tra, chỉnh sửa nhanh trên Canvas hoặc bấm **Run** để chạy. Muốn bỏ qua bước xem trước và chạy ngay lập tức, hãy dùng `/solomon now <mục tiêu>`.

<p align="center">
  <img src="docs/images/stage-ready.png" alt="Xem trước đội hình Solomon trước khi chạy" width="100%" />
</p>

### 2. Tự tạo Workflow ngay bằng chat

Solomon không nhồi sẵn các mẫu cứng nhắc. Bạn chỉ cần mô tả đội hình mong muốn bằng ngôn ngữ tự nhiên:

```text
/solomon create Đội review code 3 người gồm Kiến trúc sư, Chuyên gia bảo mật và QA
```

Hoặc nói tự nhiên trong chat — ví dụ: *"Tạo workflow tranh biện gồm Luật sư, CFO và Nhà sáng lập rồi đặt làm mặc định."* Nếu bạn gọi `/solomon <mục tiêu>` khi chưa lưu workflow nào, Solomon sẽ tự lập nhanh một đội phù hợp để chạy và hỏi lại xem bạn có muốn lưu để dùng lại không.

### 3. Các kiểu phối hợp

| Kiểu phối hợp | Phù hợp khi | Lệnh gọi nhanh |
| --- | --- | --- |
| **Song song** | Nghiên cứu đồng thời nhiều góc độ độc lập trước khi tổng hợp | `/solomon graph <mục tiêu>` |
| **Tuần tự** | Chuyển giao kết quả từng bước qua từng chuyên gia | `/solomon <mục tiêu>` |
| **Tranh biện** | Phản biện từ nhiều góc nhìn đối lập trước khi đi tới kết luận | `/solomon debate <chủ đề>` |
| **Vòng lặp tinh chỉnh** | Viết, phản biện và cải thiện nhiều vòng cho tới khi đạt chuẩn | `/solomon loop <nội dung>` |
| **Khám phá & So sánh** | Thử nhiều hướng tiếp cận, đối chiếu và kết hợp ưu điểm tốt nhất | `/solomon explore <mục tiêu>` |
| **Điều phối thông minh** | Tự động chỉ gọi đúng những chuyên gia cần thiết cho câu hỏi | `/solomon router <mục tiêu>` |

### 4. Bảng lệnh cơ bản

| Lệnh | Tác dụng |
| --- | --- |
| `/solomon <mục tiêu>` | Mở xem trước đội hình & luồng làm việc, sau đó bấm **Run** |
| `/solomon now <mục tiêu>` | Bỏ qua xem trước và chạy ngay lập tức |
| `/solomon create <mô tả>` | Thiết kế và lưu một workflow tuỳ chỉnh từ khung chat |
| `/solomon @<workflow> <mục tiêu>` | Chạy một workflow đã lưu theo tên |
| `/solomon studio [workflow]` | Mở Canvas tuỳ chỉnh đội hình & trang phục |
| `/solomon teams` | Xem danh sách các workflow đã lưu |
| `/solomon view` | Mở lại sân khấu gần nhất |
| `/solomon stop` | Dừng phiên đang chạy |
| `/solomon memory [chủ đề]` | Xem ngữ cảnh dự án đã ghi nhớ |
| `/solomon forget [chủ đề]` | Xoá ngữ cảnh đã ghi nhớ (theo chủ đề hoặc toàn bộ) |

### Lưu ý nhanh

- **Chỉ chạy khi bạn gọi**: Solomon hoàn toàn đứng ngoài các cuộc trò chuyện thông thường và chỉ xuất hiện khi bạn gõ `/solomon`, `@solomon` hoặc `$solomon`.
- **Tự khớp ngôn ngữ**: Hỏi bằng Tiếng Việt hay Tiếng Anh, đội hình agent sẽ tự động làm việc theo đúng ngôn ngữ đó.
- **Riêng tư trên máy**: Mọi workflow, lịch sử và tuỳ chỉnh đều lưu cục bộ trên máy bạn và tách biệt hoàn toàn giữa từng ứng dụng.

---

## Giấy phép

[MIT](LICENSE)
