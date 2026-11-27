# Tiệm Cá Heo

- Web tĩnh: `index.html` nạp các tệp `js/` như classic scripts theo thứ tự. Giữ script tags và globals hiện có; không ép `type="module"` hoặc `"type": "module"` vào `package.json`.
- Cấu hình Node mới dùng `.mjs`; script hook Node có thể dùng `.cjs`.
- Kiểm tra: `npm run lint`, `npm run format:check`, `npm test`, `npm run test:coverage`, `npm run test:mutation`. Không có build hoặc typecheck. Chưa có test nghiệp vụ: không coi Vitest/coverage/mutation là đã đạt.
- Không tự định dạng toàn bộ mã cũ khi chỉ thiết lập công cụ.
- Nêu kết quả kiểm chứng và lỗi thực tế, không tuyên bố đạt khi chưa chạy.

<!-- dev-team: concise-response preference v1 -->
## General
Trả lời ngắn gọn bằng tiếng Việt, ưu tiên kết luận và bước kế tiếp. Chỉ giải thích thêm khi được hỏi; vẫn nêu rõ lỗi, rủi ro và kết quả kiểm chứng.
