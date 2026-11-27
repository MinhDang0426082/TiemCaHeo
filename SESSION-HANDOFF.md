# Bàn giao phiên — 2026-11-23

## Mục tiêu
Hoàn thiện storefront Tiệm Cá Heo: header tìm kiếm/tài khoản/giỏ; hero ba ảnh; bốn cột desktop, tám sản phẩm ban đầu và “Xem thêm”; bốn danh mục Postcard, Lót ly, Stickers, Phụ kiện. Khách được thêm giỏ trước đăng nhập, phải đăng nhập để gửi đơn. Chỉ hiển thị tạm tính tiền hàng; shop xác nhận hàng/phí giao sau. Admin quản lý sản phẩm và trạng thái đơn. Không thanh toán online.

## Đã triển khai
- Storefront, giỏ, tài khoản, gửi đơn, admin sản phẩm/đơn; backend Express/SQLite và migration v3. Chi tiết vận hành ở `README.md`.
- `css/styles.css`: lưới một cột tại chiều rộng ≤520px, hai cột ở 521–640px, bốn cột desktop.
- `README.md:261` ghi kết quả kiểm và giới hạn đã xác nhận.

## Bằng chứng kiểm
- `npm run lint`, `npm run format:check`, `npm test` (32/32), `npm run test:coverage` và `git diff --check` đạt. Coverage: statements 81,47%; branches 74,87%; functions 87,83%; lines 82,98%. `git diff --check` cảnh báo LF/CRLF, không báo lỗi whitespace.
- Chromium trên checkout chính với DB/media tạm: storefront tại 375/430/520/521/768/1024/1280/1440px đều không tràn ngang, tám card ban đầu; số cột 1/1/1/2/2/4/4/4. Hero vừa viewport; giỏ trống mở và Escape đóng được.
- Lần browser trước: “Xem thêm” hiện sản phẩm thứ chín; lọc Postcard còn ba; tìm không dấu còn một.
- Backend thật với dữ liệu tạm đã kiểm: catalog chín sản phẩm, ba Postcard; đơn ba món tạm tính 105.000₫, retry cùng khóa trả cùng mã; admin thấy một đơn và chuyển `CONFIRMED`.
- Mutation lượt trước: 848 mutants, 298 killed, 269 survived, 281 no coverage; score 35,14% tổng, 52,56% covered. Lượt chạy lại đã dừng theo yêu cầu bàn giao sớm; không có số liệu mới. Các chỉ số không chứng minh nghiệp vụ đạt.

## Chưa xác nhận
- Qua Chromium: thêm món/đổi số lượng/đăng nhập/gửi đơn; CRUD và upload sản phẩm, đổi trạng thái đơn admin; Tab/Shift+Tab, khôi phục focus, ảnh dự phòng. Script kiểm cuối dừng do locator tiếng Việt mã hóa sai, chưa phải lỗi ứng dụng được chứng minh. Admin responsive tại 520/521px chưa kiểm.
- Không tự ghi các mục trên là đạt. Nếu kiểm tiếp, dùng script mới hoặc locator không phụ thuộc tiếng Việt; chạy backend với DB/media/tài khoản tạm riêng, kiểm kết quả và dọn tài nguyên sau.

## Ràng buộc và trạng thái
- Không đọc/chép `.env`; không hardcode mật khẩu/JWT secret/tài khoản ngân hàng/API key. `.env.example` chỉ chứa giá trị mẫu. Không chạm dữ liệu thật, không lách quyền, không commit/push/deploy.
- Classic browser scripts theo thứ tự trong `index.html`; không ép modules hoặc `type: module` vào `package.json`. Node config mới dùng `.mjs`.
- Cây làm việc trên `main` còn nhiều sửa đổi và tệp chưa theo dõi từ trước; không đảo ngược hoặc định dạng hàng loạt. Server và DB/media tạm đã dọn.
- Kế hoạch đã duyệt: `C:\Users\Lecoo\.claude\plans\cosmic-finding-penguin.md`. Bước tiếp: kiểm end-to-end UI trên dữ liệu tạm, sửa lỗi thực tế nếu có; cập nhật `README.md` và chạy lại các lệnh kiểm tương ứng.
