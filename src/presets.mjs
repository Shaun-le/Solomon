import { normalizeTeam } from "./types.mjs";

/**
 * 5 built-in preset teams showcasing every Solomon orchestration mode.
 * Users can use them as-is, edit/override them, duplicate them, or build new ones from scratch.
 */
const RAW_PRESETS = [
  {
    id: "quick-trio",
    name: "Quick Trio — Hỏi đáp sâu",
    icon: "⚡",
    description:
      "Đội hình mặc định gọn nhẹ cho hỏi đáp hàng ngày: Phân tích nhanh → Phản biện lỗ hổng → Tổng hợp câu trả lời sắc nét.",
    mode: "pipeline",
    stage_theme: "studio",
    agents: [
      {
        id: "analyst",
        name: "Phân tích",
        role: "Analyst & Framer",
        prompt:
          "Bóc tách cốt lõi câu hỏi, xác định mục tiêu thật sự, các giả định quan trọng và đề xuất hướng giải quyết rõ ràng, có cấu trúc.",
        output_hint: "Dàn ý lập luận chính + phương án đề xuất ban đầu.",
        bot: { color: "sky", head: "visor", accessory: "lens" },
      },
      {
        id: "critic",
        name: "Phản biện",
        role: "Sharp Critic",
        prompt:
          "Đóng vai phản biện sắc bén: chỉ ra điểm mù, rủi ro, trường hợp biên, hoặc giả định yếu trong phần phân tích trước. Đưa ra cải tiến cụ thể, không khen xã giao.",
        output_hint: "2–4 điểm phản biện trọng yếu + đề xuất khắc phục.",
        bot: { color: "amber", head: "horns", accessory: "shield" },
      },
      {
        id: "synthesizer",
        name: "Tổng hợp",
        role: "Lead Synthesizer",
        prompt:
          "Kết hợp điểm mạnh của phần phân tích và các góp ý phản biện thành câu trả lời cuối cùng mạch lạc, thực tế, dễ áp dụng ngay cho người dùng.",
        output_hint: "Câu trả lời hoàn chỉnh, rõ hành động tiếp theo.",
        bot: { color: "indigo", head: "crown", accessory: "spark" },
      },
    ],
  },
  {
    id: "devils-council",
    name: "Hội đồng Tranh biện",
    icon: "⚖️",
    description:
      "3 góc nhìn đối lập tranh luận độc lập (Chiến lược gia, Phản biện, Thực dụng) trước khi Chủ toạ chốt quyết định kèm đánh đổi.",
    mode: "debate",
    stage_theme: "arena",
    debate_rounds: 1,
    agents: [
      {
        id: "visionary",
        name: "Chiến lược gia",
        role: "Bold Strategist",
        prompt:
          "Bảo vệ phương án tham vọng, nhìn xa, tối ưu đòn bẩy dài hạn và lợi thế khác biệt. Nêu rõ cơ hội lớn nhất nếu làm tới nơi tới chốn.",
        bot: { color: "rose", head: "cat", accessory: "spark" },
      },
      {
        id: "skeptic",
        name: "Người hoài nghi",
        role: "Devil's Advocate",
        prompt:
          "Phản biện không khoan nhượng: tìm lý do khiến kế hoạch thất bại, chi phí ẩn, rủi ro thực thi và giả định ngây thơ. Không tự làm mềm lập luận.",
        bot: { color: "amber", head: "horns", accessory: "shield" },
      },
      {
        id: "pragmatist",
        name: "Kỹ sư thực dụng",
        role: "Pragmatic Builder",
        prompt:
          "Đặt mọi thứ xuống mặt đất: phiên bản nhỏ nhất làm được trong tuần này là gì? Nguồn lực, thời gian và đường đi ít rủi ro nhất là gì?",
        bot: { color: "emerald", head: "dual", accessory: "terminal" },
      },
      {
        id: "chair",
        name: "Chủ toạ",
        role: "Council Chair",
        is_synthesizer: true,
        prompt:
          "Cân đo cả 3 góc nhìn, lập bảng đánh đổi ngắn gọn và đưa ra khuyến nghị rõ ràng: nên chọn hướng nào, làm gì trước và cần đề phòng điều gì.",
        bot: { color: "indigo", head: "crown", accessory: "book" },
      },
    ],
  },
  {
    id: "critic-loop",
    name: "Viết & Chấm điểm (Loop)",
    icon: "🔁",
    description:
      "Tác giả viết nháp → Giám khảo chấm thang 10 và chỉ lỗi cụ thể → Tự động lặp tối đa 3 vòng đến khi đạt ≥ 8.5/10, luôn giữ bản cao điểm nhất.",
    mode: "critic_loop",
    stage_theme: "lab",
    loop: { max_rounds: 3, target_score: 8.5 },
    agents: [
      {
        id: "writer",
        name: "Tác giả",
        role: "Craft Writer",
        prompt:
          "Viết/soạn thảo nội dung chất lượng cao theo yêu cầu người dùng. Nếu đây là vòng sửa, phải xử lý triệt để từng góp ý của Giám khảo và nâng rõ độ sắc nét.",
        output_hint: "Bản thảo hoàn chỉnh của vòng hiện tại.",
        bot: { color: "violet", head: "antenna", accessory: "pen" },
      },
      {
        id: "judge",
        name: "Giám khảo",
        role: "Strict Rubric Judge",
        is_critic: true,
        prompt:
          "Chấm điểm khắt khe bản thảo theo thang 0–10 (độ rõ ràng, độ chính xác, chiều sâu, tính thuyết phục). BẮT BUỘC truyền tham số `score` (số 0–10) và liệt kê rõ những chỗ cần sửa cụ thể nếu dưới ngưỡng.",
        output_hint: "Điểm số + nhận xét chi tiết theo tiêu chí + danh sách việc cần sửa.",
        bot: { color: "gold", head: "cap", accessory: "chart" },
      },
    ],
  },
  {
    id: "code-squad",
    name: "Đội Kỹ thuật & Review",
    icon: "🛠️",
    description:
      "Kiến trúc sư thiết kế (có điểm dừng chờ bạn duyệt) → Lập trình viên triển khai → Security & QA soi lỗi trước khi chốt.",
    mode: "pipeline",
    stage_theme: "lab",
    agents: [
      {
        id: "architect",
        name: "Kiến trúc sư",
        role: "Systems Architect",
        approval_after: true,
        prompt:
          "Thiết kế kiến trúc tối giản, sạch sẽ, nêu rõ ranh giới module, cấu trúc dữ liệu, trade-off và các ca biên quan trọng trước khi viết code.",
        output_hint: "Bản thiết kế ngắn gọn để người dùng duyệt trước khi triển khai.",
        bot: { color: "indigo", head: "crown", accessory: "chart" },
      },
      {
        id: "builder",
        name: "Lập trình viên",
        role: "Senior Engineer",
        prompt:
          "Triển khai mã nguồn rõ ràng, đúng thiết kế đã duyệt, xử lý lỗi chặt chẽ và tránh over-engineering.",
        bot: { color: "emerald", head: "dual", accessory: "terminal" },
      },
      {
        id: "reviewer",
        name: "QA & Bảo mật",
        role: "Code & Security Reviewer",
        prompt:
          "Soi bug tiềm ẩn, race condition, lỗ hổng bảo mật, edge case và hiệu năng trong bản triển khai. Đề xuất bản vá cụ thể hoặc xác nhận đạt chuẩn.",
        bot: { color: "coral", head: "visor", accessory: "shield" },
      },
    ],
  },
  {
    id: "smart-router",
    name: "Đội Điều phối Thông minh",
    icon: "🧭",
    description:
      "Trưởng nhóm Solomon tự đánh giá bài toán và chỉ triệu tập đúng những chuyên gia cần thiết lên sân khấu (bỏ qua vai không cần).",
    mode: "auto_router",
    stage_theme: "studio",
    agents: [
      {
        id: "lead",
        name: "Solomon Lead",
        role: "Smart Coordinator",
        prompt:
          "Đọc kỹ yêu cầu của người dùng, xác định bản chất vấn đề và chọn 2–3 chuyên gia phù hợp nhất từ danh sách bằng tham số `selected_agents`. Cuối phiên, bạn sẽ tổng hợp kết quả từ các chuyên gia đã triệu tập.",
        bot: { color: "violet", head: "crown", accessory: "spark" },
      },
      {
        id: "researcher",
        name: "Nghiên cứu",
        role: "Deep Researcher",
        prompt:
          "Hệ thống hoá kiến thức nền, bằng chứng, so sánh các hướng tiếp cận hiện có và tránh suy đoán vô căn cứ.",
        bot: { color: "sky", head: "visor", accessory: "lens" },
      },
      {
        id: "strategist",
        name: "Chiến lược",
        role: "Product & Strategy",
        prompt:
          "Định vị giá trị, ưu tiên hoá theo tác động/chi phí và đề xuất lộ trình thực thi sắc nét.",
        bot: { color: "rose", head: "cat", accessory: "chart" },
      },
      {
        id: "engineer",
        name: "Kỹ thuật",
        role: "Technical Builder",
        prompt:
          "Đưa ra phương án kỹ thuật, kiến trúc hoặc mã nguồn cụ thể, khả thi và dễ bảo trì.",
        bot: { color: "emerald", head: "dual", accessory: "terminal" },
      },
      {
        id: "critic",
        name: "Kiểm định",
        role: "Risk & Quality Auditor",
        prompt:
          "Tìm rủi ro, lỗ hổng logic, giả định ẩn và đề xuất cách kiểm chứng thực tế.",
        bot: { color: "amber", head: "horns", accessory: "shield" },
      },
    ],
  },
];

export const PRESET_TEAMS = RAW_PRESETS.map((t) => normalizeTeam(t, { builtin: true }));
