import { normalizeTeam } from "./types.mjs";

/**
 * 5 built-in preset teams showcasing every Solomon orchestration mode,
 * outfitted with the 20x23 rigged SoloBots cast.
 */
const RAW_PRESETS = [
  {
    id: "quick-trio",
    name: "Quick Trio — Hỏi đáp sâu",
    icon: "",
    description:
      "Đội hình mặc định gọn nhẹ cho hỏi đáp hàng ngày: Phân tích nhanh -> Phản biện lỗ hổng -> Tổng hợp sắc nét.",
    mode: "pipeline",
    stage_theme: "minimal",
    outfit: "default",
    agents: [
      {
        id: "analyst",
        name: "Phân tích",
        role: "Analyst & Framer",
        prompt:
          "Bóc tách cốt lõi câu hỏi, xác định mục tiêu thật sự, các giả định quan trọng và đề xuất hướng giải quyết rõ ràng, có cấu trúc.",
        output_hint: "Dàn ý lập luận chính + phương án đề xuất ban đầu.",
        bot: { cast: "scout", color: "#3B9EF5", head: "visor", prop: "magnifier", outfit: [] },
      },
      {
        id: "critic",
        name: "Phản biện",
        role: "Sharp Critic",
        prompt:
          "Đóng vai phản biện sắc bén: chỉ ra điểm mù, rủi ro, trường hợp biên, hoặc giả định yếu trong phần phân tích trước. Đưa ra cải tiến cụ thể, không khen xã giao.",
        output_hint: "2–4 điểm phản biện trọng yếu + đề xuất khắc phục.",
        bot: { cast: "critic", color: "#F59E0B", head: "hat", prop: "stamp", outfit: [] },
      },
      {
        id: "synthesizer",
        name: "Tổng hợp",
        role: "Lead Synthesizer",
        prompt:
          "Kết hợp điểm mạnh của phần phân tích và các góp ý phản biện thành câu trả lời cuối cùng mạch lạc, thực tế, dễ áp dụng ngay cho người dùng.",
        output_hint: "Câu trả lời hoàn chỉnh, rõ hành động tiếp theo.",
        bot: { cast: "idea", color: "#9B5CF6", head: "antenna", prop: "book", outfit: [] },
      },
    ],
  },
  {
    id: "devils-council",
    name: "Hội đồng Tranh biện",
    icon: "",
    description:
      "3 góc nhìn đối lập tranh luận độc lập (Chiến lược gia, Phản biện, Thực dụng) trước khi Chủ toạ chốt quyết định kèm đánh đổi.",
    mode: "debate",
    stage_theme: "minimal",
    outfit: "default",
    debate_rounds: 1,
    agents: [
      {
        id: "visionary",
        name: "Chiến lược gia",
        role: "Bold Strategist",
        prompt:
          "Bảo vệ phương án tham vọng, nhìn xa, tối ưu đòn bẩy dài hạn và lợi thế khác biệt. Nêu rõ cơ hội lớn nhất nếu làm tới nơi tới chốn.",
        bot: { cast: "cross", color: "#F0435A", head: "cat", prop: "none", outfit: [] },
      },
      {
        id: "skeptic",
        name: "Người hoài nghi",
        role: "Devil's Advocate",
        prompt:
          "Phản biện không khoan nhượng: tìm lý do khiến kế hoạch thất bại, chi phí ẩn, rủi ro thực thi và giả định ngây thơ. Không tự làm mềm lập luận.",
        bot: { cast: "critic", color: "#F59E0B", head: "hat", prop: "stamp", outfit: [] },
      },
      {
        id: "pragmatist",
        name: "Kỹ sư thực dụng",
        role: "Pragmatic Builder",
        prompt:
          "Đặt mọi thứ xuống mặt đất: phiên bản nhỏ nhất làm được trong tuần này là gì? Nguồn lực, thời gian và đường đi ít rủi ro nhất là gì?",
        bot: { cast: "empirical", color: "#16B47E", head: "antenna2", prop: "none", outfit: [] },
      },
      {
        id: "chair",
        name: "Chủ toạ",
        role: "Council Chair",
        is_synthesizer: true,
        prompt:
          "Cân đo cả 3 góc nhìn, lập bảng đánh đổi ngắn gọn và đưa ra khuyến nghị rõ ràng: nên chọn hướng nào, làm gì trước và cần đề phòng điều gì.",
        bot: { cast: "chief", color: "#2563EB", head: "cat", prop: "book", outfit: [] },
      },
    ],
  },
  {
    id: "critic-loop",
    name: "Viết & Chấm điểm (Loop)",
    icon: "",
    description:
      "Tác giả viết nháp -> Giám khảo chấm thang 10 và chỉ lỗi cụ thể -> Tự động lặp tối đa 3 vòng đến khi đạt >= 8.5/10, luôn giữ bản cao điểm nhất.",
    mode: "critic_loop",
    stage_theme: "minimal",
    outfit: "default",
    loop: { max_rounds: 3, target_score: 8.5 },
    rubric: [
      { id: "accuracy", label: "Độ chính xác", weight: 0.35, min: 7.5 },
      { id: "completeness", label: "Độ đầy đủ", weight: 0.25, min: 7.0 },
      { id: "edge_cases", label: "Trường hợp biên & rủi ro", weight: 0.2, min: 6.5 },
      { id: "clarity", label: "Rõ ràng & sắc nét", weight: 0.2, min: 7.0 },
    ],
    agents: [
      {
        id: "writer",
        name: "Tác giả",
        role: "Craft Writer",
        prompt:
          "Viết/soạn thảo nội dung chất lượng cao theo yêu cầu người dùng. Nếu đây là vòng sửa, phải xử lý triệt để mọi lỗi blocker/major trong sổ nợ lỗi và truyền kèm `resolved_issues`.",
        output_hint: "Bản thảo hoàn chỉnh của vòng hiện tại.",
        bot: { cast: "idea", color: "#9B5CF6", head: "antenna", prop: "pen", outfit: [] },
      },
      {
        id: "judge",
        name: "Giám khảo",
        role: "Strict Rubric Judge",
        is_critic: true,
        prompt:
          "Chấm điểm khắt khe theo từng trục `rubric_scores` (accuracy, completeness, edge_cases, clarity) để Solomon tự tính điểm có trọng số. Bắt buộc liệt kê lỗi cụ thể trong `issues` (blocker/major/minor) nếu dưới ngưỡng, và truyền `checked_points` nếu chấm >= 9.0 ở vòng 1.",
        output_hint: "Điểm theo từng trục rubric + danh sách lỗi cụ thể + tiêu chí đã kiểm chứng.",
        bot: { cast: "critic", color: "#F59E0B", head: "hat", prop: "stamp", outfit: [] },
      },
    ],
  },
  {
    id: "code-squad",
    name: "Đội Kỹ thuật & Review",
    icon: "",
    description:
      "Kiến trúc sư thiết kế (có điểm dừng chờ bạn duyệt) -> Lập trình viên triển khai -> Security & QA soi lỗi trước khi chốt.",
    mode: "pipeline",
    stage_theme: "minimal",
    outfit: "default",
    agents: [
      {
        id: "architect",
        name: "Kiến trúc sư",
        role: "Systems Architect",
        approval_after: true,
        prompt:
          "Thiết kế kiến trúc tối giản, sạch sẽ, nêu rõ ranh giới module, cấu trúc dữ liệu, trade-off và các ca biên quan trọng trước khi viết code.",
        output_hint: "Bản thiết kế ngắn gọn để người dùng duyệt trước khi triển khai.",
        bot: { cast: "lead", color: "#5B5BE6", head: "antenna2", prop: "book", outfit: [] },
      },
      {
        id: "builder",
        name: "Lập trình viên",
        role: "Senior Engineer",
        verify_after: ["code_syntax"],
        prompt:
          "Triển khai mã nguồn rõ ràng, đúng thiết kế đã duyệt, xử lý lỗi chặt chẽ và tránh over-engineering. Mọi khối mã JS/JSON sẽ được bộ kiểm chứng cú pháp tự động rà soát sau bước này.",
        bot: { cast: "experiment", color: "#22C55E", head: "antenna", prop: "none", outfit: [] },
      },
      {
        id: "reviewer",
        name: "QA & Bảo mật",
        role: "Code & Security Reviewer",
        prompt:
          "Soi bug tiềm ẩn, race condition, lỗ hổng bảo mật, edge case và hiệu năng trong bản triển khai. Đề xuất bản vá cụ thể hoặc xác nhận đạt chuẩn.",
        bot: { cast: "scout", color: "#3B9EF5", head: "visor", prop: "magnifier", outfit: [] },
      },
    ],
  },
  {
    id: "smart-router",
    name: "Đội Điều phối Thông minh",
    icon: "",
    description:
      "Trưởng nhóm Solomon tự đánh giá bài toán và chỉ triệu tập đúng những chuyên gia cần thiết lên sân khấu (bỏ qua vai không cần).",
    mode: "auto_router",
    stage_theme: "minimal",
    outfit: "default",
    agents: [
      {
        id: "lead",
        name: "Solomon Lead",
        role: "Smart Coordinator",
        prompt:
          "Đọc kỹ yêu cầu của người dùng, xác định bản chất vấn đề và chọn 2–3 chuyên gia phù hợp nhất từ danh sách bằng tham số `selected_agents`. Cuối phiên, bạn sẽ tổng hợp kết quả từ các chuyên gia đã triệu tập.",
        bot: { cast: "lead", color: "#14B8A6", head: "antenna2", prop: "book", outfit: [] },
      },
      {
        id: "researcher",
        name: "Nghiên cứu",
        role: "Deep Researcher",
        prompt:
          "Hệ thống hoá kiến thức nền, bằng chứng, so sánh các hướng tiếp cận hiện có và tránh suy đoán vô căn cứ.",
        bot: { cast: "scout", color: "#3B9EF5", head: "visor", prop: "magnifier", outfit: [] },
      },
      {
        id: "strategist",
        name: "Chiến lược",
        role: "Product & Strategy",
        prompt:
          "Định vị giá trị, ưu tiên hoá theo tác động/chi phí và đề xuất lộ trình thực thi sắc nét.",
        bot: { cast: "cross", color: "#F0435A", head: "cat", prop: "pen", outfit: [] },
      },
      {
        id: "engineer",
        name: "Kỹ thuật",
        role: "Technical Builder",
        prompt:
          "Đưa ra phương án kỹ thuật, kiến trúc hoặc mã nguồn cụ thể, khả thi và dễ bảo trì.",
        bot: { cast: "empirical", color: "#16B47E", head: "antenna2", prop: "none", outfit: [] },
      },
      {
        id: "critic",
        name: "Kiểm định",
        role: "Risk & Quality Auditor",
        prompt:
          "Tìm rủi ro, lỗ hổng logic, giả định ẩn và đề xuất cách kiểm chứng thực tế.",
        bot: { cast: "novelty", color: "#64748B", head: "antenna", eye: "#7dd3fc", prop: "stamp", outfit: [] },
      },
    ],
  },
  {
    id: "deep-explore",
    name: "Khám phá & Lai ghép (Explore-Prune)",
    icon: "",
    description:
      "3 nhánh khám phá độc lập theo tiên đề đối lập -> Trọng tài đấu cặp 1-vs-1 -> Tổng hợp lai ghép ưu điểm mạnh nhất.",
    mode: "explore_prune",
    stage_theme: "minimal",
    outfit: "default",
    agents: [
      {
        id: "minimalist",
        name: "Tối giản",
        role: "Zero-Bloat Explorer",
        prior_lens: "Tối thiểu hoá độ phức tạp, 0 dependency thừa, chạy được ngay với chi phí thấp nhất",
        prompt:
          "Đề xuất phương án tối giản nhất có thể giải quyết 80%+ cốt lõi bài toán với độ phức tạp thấp nhất. Khai báo `core_mechanism` và các giả định rủi ro trong `claims`.",
        bot: { cast: "empirical", color: "#16B47E", head: "antenna2", prop: "none", outfit: [] },
      },
      {
        id: "architect-ideal",
        name: "Bền vững",
        role: "Scalable Designer",
        prior_lens: "Tối ưu cho độ bền, khả năng mở rộng, ranh giới rõ ràng và bảo trì dài hạn",
        prompt:
          "Đề xuất phương án bài bản nhất cho tăng trưởng dài hạn, chịu lỗi và dễ mở rộng. Khai báo `core_mechanism` khác biệt và các giả định rủi ro trong `claims`.",
        bot: { cast: "lead", color: "#5B5BE6", head: "visor", prop: "book", outfit: [] },
      },
      {
        id: "contrarian",
        name: "Đảo ngược",
        role: "First-Principles Explorer",
        prior_lens: "Lật ngược giả định mặc định của đề bài để tìm lối đi bất ngờ có đòn bẩy cao hơn",
        prompt:
          "Thách thức giả định ngầm của đề bài và đề xuất 1 hướng tiếp cận khác hẳn lối mòn thông thường. Khai báo `core_mechanism` và các giả định trong `claims`.",
        bot: { cast: "cross", color: "#F0435A", head: "cat", prop: "magnifier", outfit: [] },
      },
      {
        id: "judge",
        name: "Trọng tài",
        role: "Pairwise Evaluator",
        is_judge: true,
        prompt:
          "So sánh đối đầu từng cặp (minimalist vs architect-ideal, architect-ideal vs contrarian, minimalist vs contrarian) dưới các tình huống biên khắc nghiệt nhất. Bắt buộc truyền `pairwise_comparisons` và phản biện các claim rủi ro bằng `claim_verdicts`.",
        bot: { cast: "critic", color: "#F59E0B", head: "hat", prop: "stamp", outfit: [] },
      },
      {
        id: "synthesizer",
        name: "Lai ghép",
        role: "Crossover Synthesizer",
        is_synthesizer: true,
        prompt:
          "Dựa vào bảng xếp hạng đấu cặp, lấy khung vững chắc nhất của phương án dẫn đầu và lai ghép ưu điểm sắc bén nhất từ phương án á quân. Tránh mọi claim đã bị bác bỏ và nêu rõ điều kiện kiểm chứng.",
        bot: { cast: "chief", color: "#2563EB", head: "antenna", prop: "pen", outfit: [] },
      },
    ],
  },
];

export const PRESET_TEAMS = RAW_PRESETS.map((t) => normalizeTeam(t, { builtin: true }));
