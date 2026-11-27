---
name: pr
description: Kiểm tra dự án trước khi tạo pull request; chỉ tạo PR khi người dùng yêu cầu rõ ràng.
user-invocable: true
---

# PR Tiệm Cá Heo

1. Kiểm tra nhánh khác `main`, diff và trạng thái Git; không tự commit hoặc push.
2. Chạy `npm test`, `npm run lint`, `npm run format:check`. Không có build/typecheck. Dừng nếu bất kỳ bước nào thất bại; báo đúng lỗi, không tạo PR.
3. Nếu tất cả đạt, đề nghị review diff. Chỉ chạy `gh pr create` khi người dùng yêu cầu tạo PR và xác nhận nội dung gửi ra ngoài.
