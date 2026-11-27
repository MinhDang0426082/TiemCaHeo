# Tiệm Cá Heo✨ — hướng dẫn sửa web

## Backend và CMS

Trang chủ tải danh mục đã xuất bản từ `GET /api/products`. Chín sản phẩm gốc từ
`js/products.js` chỉ được nhập vào SQLite một lần khi danh mục trống; từ đó
quản lý tại `/admin/` (thêm/sửa/ẩn/xóa, tải một ảnh chính, chọn danh mục).
DB đã có sản phẩm không bị seed lại. Khách có thể thêm vào giỏ trước khi đăng
nhập; phải đăng nhập để gửi đơn. Đơn chờ tiệm xác nhận hàng và phí giao;
**chưa có thanh toán online, quản lý tồn kho hoặc phí giao tự động**. Không
dùng dữ liệu hoặc mật khẩu thật khi chưa triển khai HTTPS và sao lưu.

Cần Node.js hỗ trợ `--env-file` (Node 22+). Sao chép `.env.example` thành
`.env` ở thư mục gốc, điền thông tin thật chỉ trong `.env`; không commit tệp này:

```dotenv
APP_ORIGIN=http://localhost:3000
PORT=3000
HOST=127.0.0.1
DB_PATH=data/store.sqlite
MEDIA_DIR=data/media
ADMIN_EMAIL=owner@example.invalid
ADMIN_PASSWORD=<mật-khẩu-mạnh-tự-đặt-tối-thiểu-12-ký-tự>
```

`APP_ORIGIN` phải khớp chính xác URL trình duyệt (gồm cổng); HTTP chỉ dùng
ở localhost. Khi triển khai, đặt `APP_ORIGIN` thành URL HTTPS; TLS kết thúc tại
reverse proxy, giữ `HOST=127.0.0.1` nếu proxy cùng máy. Đặt email/mật khẩu admin
thật **chỉ trong `.env`**. Chạy `npm ci`, `npm run admin:init` một lần để tạo
admin đầu tiên, sau đó **xóa `ADMIN_PASSWORD` khỏi `.env`**. Chạy `npm start`,
mở `/admin/login`. Khởi tạo admin lần hai sẽ bị từ chối; không đặt quyền admin
qua API đăng ký. Sao lưu đồng thời `data/store.sqlite` (bằng SQLite backup API
khi máy chủ đang chạy) và `data/media/`; không copy riêng file SQLite đang mở.

Upload nhận JPEG/PNG/WebP, tối đa 10 MB, chuẩn hóa thành WebP 800×800. MP4
chưa được nhận vì chưa có bước xác thực/xử lý video an toàn. Mỗi sản phẩm
có một ảnh chính; gallery nhiều ảnh chưa được hỗ trợ. Nếu upload thành công
nhưng lưu sản phẩm lỗi, giao diện thử xóa ảnh vừa tải; nếu dọn ảnh cũng lỗi,
thông báo sẽ yêu cầu kiểm tra trước khi thử lại. Ảnh cũ không bị xóa khi đổi ảnh.

## 1. Các file và việc của từng file

| File                | Sửa khi nào                                               |
| ------------------- | --------------------------------------------------------- |
| `/admin/`           | Thêm/sửa/ẩn/xóa sản phẩm, tải ảnh và quản lý đơn.          |
| `js/products.js`    | Dữ liệu gốc chỉ dùng khi seed lần đầu trên DB trống.       |
| `js/art.js`         | Đổi hình vẽ của bưu thiếp                                 |
| `index.html`        | Đổi tên shop, chữ trên trang, câu hỏi thường gặp          |
| `css/styles.css`    | Đổi màu, cỡ chữ, khoảng cách                              |
| `js/app.js`         | Cách dựng trang (thẻ, modal, tải). Ít khi cần sửa.        |
| `js/capability.js`  | Cách đo máy yếu/mạnh                                      |
| `js/shop.js`        | Tìm kiếm, lọc danh mục, giỏ hàng, tài khoản và gửi đơn.    |
| `favicon.svg`       | Icon trên tab trình duyệt                                 |
| `img/`              | Chứa ảnh chụp thật / mockup sản phẩm (JPG, PNG, WebP)      |
| `fonts/`            | Chứa font chữ tùy chỉnh (DFVN Hogfish & DFVN LazyFox)      |

Sản phẩm **không** viết trong `index.html`. Trang đọc danh mục từ API rồi
tự dựng thẻ và modal. Quản lý nội dung trong `/admin/`, không sửa mảng seed.

---

## 2. Thêm một sản phẩm

Đăng nhập `/admin/`, chọn **Thêm mới**, điền slug không dấu/không trùng,
tên, giá VND nguyên dương, mô tả và trạng thái. Chọn hình vẽ có sẵn hoặc tải
JPEG/PNG/WebP; một sản phẩm có tối đa một ảnh chính. **Lưu sản phẩm** rồi
chuyển sang **Xuất bản** để hiện trên trang chủ. Nút **Sửa** nạp dữ liệu cũ;
**Xóa** hỏi xác nhận và không tự xóa tệp ảnh đã tải lên.

**Sau khi thêm, kiểm tra:** chạy các lệnh ở mục 9, rồi mở trang kiểm tra hình,
modal và bố cục. Không chỉ dựa vào Console.

### Số lượng sản phẩm

Nếu DB trống, hệ thống seed tối đa **9 sản phẩm gốc**. Trang hiện 8 sản phẩm
đầu tiên, nút **Xem thêm** hiện thêm 8; lưới có 4 cột desktop, 2 cột ở màn
hình vừa và 1 cột khi chiều rộng không quá 520px. Hero dùng ba ảnh tĩnh có sẵn. Kiểm tra
bố cục ở desktop, 1024px và 400px trước khi đăng.

---

## 3. Giỏ hàng và đơn hàng

Khách tìm theo tên, chọn Postcard/Lót ly/Stickers/Phụ kiện, bấm **Thêm vào giỏ**
trên thẻ hoặc popup, rồi mở **Giỏ hàng**. Có thể đổi số lượng hoặc xóa món
trước khi đăng nhập. Giỏ lưu ID và số lượng trong trình duyệt, không lưu thông
tin đăng nhập hoặc địa chỉ. Nếu trình duyệt chặn lưu trữ, giỏ chỉ tồn tại đến
khi tải lại trang.

Khách có thể đặt đơn vãng lai hoặc đăng nhập qua **Tài khoản**. Nhập họ tên, số điện thoại,
địa chỉ nhận hàng và ghi chú tùy chọn trong giỏ rồi bấm **Gửi đơn**. Giá được
kiểm tra lại trước khi gửi; nếu sản phẩm/giá thay đổi, khách cần xem lại giỏ.
Nếu gửi lỗi, giữ nguyên giỏ để thử lại. Khi thành công, trang hiện mã đơn và
xóa giỏ. **Tạm tính chỉ gồm tiền hàng**; tiệm xác nhận khả năng cung cấp và phí
giao sau. Admin xem chi tiết và cập nhật trạng thái trong `/admin/`.

Tra cứu bằng mã đơn và số điện thoại đặt hàng chỉ hiển thị mã và trạng thái đơn.
Trình duyệt nhớ tối đa năm mã đơn gần đây. Khi chọn mã đã lưu, khách cần nhập lại số điện thoại.
Khách đăng nhập có thể xem chi tiết đơn của tài khoản. Không có cổng thanh toán hoặc giữ kho.

---

## 4. Đổi hình vẽ của bưu thiếp

Hình nằm trong `js/art.js`. Mỗi hình là một key trong object `ART`:

```js
var ART = {
  strawberryCake: artFrame( ... ),
  readingCat: artFrame( ... ),
  // ...
};
```

Chọn mã art tương ứng trong `/admin/`. Nếu dùng ảnh tải lên, ảnh đó ưu tiên
hiển thị hơn art; khi gỡ ảnh, art hiện lại.

### Ba cách đổi hình

**Cách dễ — đổi hình có sẵn:** sửa các dòng trong `artFrame(...)`. Đó là SVG
thuần, đổi số trong `cx`, `cy`, `fill` là hình đổi theo.

**Cách dùng ảnh chụp thật / mockup (JPG, PNG, WebP):** Bỏ ảnh vào thư mục `img/`,
rồi trong `js/art.js` gọi hàm `artImage()`:

```js
  xmasCouple: artImage('img/thiep-cap-doi-noel.jpg', 'Thiệp Giáng Sinh Cặp Đôi'),
```
Hàm `artImage()` tự động bọc ảnh chuẩn tỷ lệ 1:1, tự bo góc, hiển thị mượt trên
cả thẻ lưới lẫn modal popup.

**Cách tự vẽ SVG rồi dán vào:** mở một file `.svg` bạn thích, copy toàn
bộ nội dung, bọc lại như sau rồi thay vào chỗ `artFrame(...)`:

```js
  myArt: '<svg viewBox="0 0 400 400" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
       + '  ... dán nội dung SVG vào đây ...'
       + '</svg>',
```

Giữ `viewBox="0 0 400 400"` và bỏ `width`/`height` thì hình tự co giãn vừa mọi khung.

### Bảng màu đang dùng

Khai báo ở đầu `js/art.js`, đổi một chỗ là đổi toàn bộ:

```js
var ART_STROKE = "#1F2A55"; // nét vẽ
var ART_PINK = "#FFD9E4";
var ART_DEEP = "#FFB7C5";
var ART_CREAM = "#FFF6E5";
var ART_LEAF = "#B8E0B0";
var ART_RED = "#FF8A8A";
var ART_BLUE = "#A8CBE8";
var ART_YELLOW = "#FFE9A8";
```

---

## 5. Đổi tên shop

Tên đang hiển thị là **Tiệm Cá Heo✨**. Muốn đổi tên, tìm tên này trong
`index.html` (tiêu đề, header, footer, màn hình chờ) và cập nhật metadata
`og:title`; đổi logo thì sửa `favicon.svg` và biến `MARK_SVG` trong
`js/art.js`. Trước khi đăng website, cần tên miền thật để thêm canonical và
`og:image` tuyệt đối.

---

## 6. Đổi màu

Màu khai báo một chỗ duy nhất, ở đầu `css/styles.css`:

```css
:root {
  --bg: #fff0f5; /* nền trang */
  --surface: #ffd9e4; /* nền section hồng đậm hơn */
  --ink: #1f2a55; /* chữ chính, nét vẽ */
  --muted: #3d4568; /* chữ phụ */
  --accent: #d92d4c; /* nút chính, giá, vòng focus */
  --card: #fffdfe; /* nền thẻ */
  --inverse: #1f2a55; /* nền footer */
}
```

**Lưu ý về `--accent`:** màu này phải đủ đậm. Hồng tươi như `#ff6b81` chỉ đạt
2.7:1 trên nền, không đủ cho chữ trắng trên nút (cần 4.5:1). Nếu muốn nút hồng
tươi thì phải đổi chữ trên nút sang màu navy, sửa `--on-accent`.

Đổi hết palette thì đổi cả 8 dòng cho đồng bộ, đừng đổi lẻ.

---

## 7. Đổi chữ trên trang

Mở `index.html`. Các đoạn hay sửa nhất:

- **Câu lớn ở hero** — tìm `<h1 class="hero__h1">`. Dòng chữ nằm trong
  `<span class="line"><span>...</span></span>`. Mỗi cặp là một dòng hiển thị,
  thêm cặp là thêm dòng.
- **Dòng phụ dưới hero** — `<p class="hero__lead">`.
- **Câu hỏi thường gặp** — tìm `<ul class="faq">`. Mỗi `<li>` là một câu; câu
  hỏi ở `faq__q`, trả lời ở `faq__a`.
- **Mục "Trong mỗi phong bì"** — tìm `<ul class="tiles">`.
- **Footer** — tìm `<footer class="closing">`.

**Quy tắc nên giữ:** nút bấm nói đúng hành động hiện có ("Xem bưu thiếp",
"Xem chi tiết", "Thêm vào giỏ").

### Thông số trong popup

Trong `/admin/`, nhập mỗi thông số một dòng. Sản phẩm không có thông số
riêng dùng bốn dòng mặc định trong `js/app.js`:

```js
var SPECS = [
  "Khổ A6 · 14,8 × 10,5 cm",
  "Giấy mỹ thuật 300gsm",
  "In 4 màu, mặt sau để trống",
  "Kèm túi bảo vệ và sticker nhỏ",
];
```

Sửa `SPECS` chỉ đổi các sản phẩm không có thông số riêng. Muốn đổi một tấm,
sửa trường **Thông số** của sản phẩm đó trong `/admin/`.

---

## 8. Máy yếu / máy mạnh

Trang tự chọn mức chuyển động theo khả năng máy và thiết lập giảm chuyển động.
Hero luôn dùng ba ảnh tĩnh, không tải cảnh 3D. Mức `low` giữ hiệu ứng hiện dần;
mức `min` bỏ hiệu ứng này.

### Xem thử từng tầng

Thêm vào cuối địa chỉ trang trên thanh địa chỉ:

```
index.html#tier=low      → xem như máy yếu
index.html#tier=min      → xem như tắt chuyển động
index.html#tier=high     → xem mức chuyển động cao (không có 3D)
```

Cách này chỉ để thử. Người xem bình thường không cần thêm gì.

Ba mức dùng để điều chỉnh hiệu ứng; hiện không có canvas 3D trên trang chủ.

---

## 9. Kiểm tra sau khi sửa

1. Chạy `npm run lint`, `npm run format:check`, `npm test`,
   `npm run test:coverage`, `npm run test:mutation`; đọc kết quả thực tế.
2. Chạy `npm start`, mở URL trong `APP_ORIGIN` bằng Chrome; kiểm tra Console và danh mục published. Mở file `index.html` trực tiếp không tải được API.
3. Thử 375, 430, 768, 1024, 1280 và 1440px — trang không bị cuộn ngang.
4. Bấm **Xem chi tiết** và **Giỏ hàng**; thử `Tab`, `Shift+Tab`, `Esc`,
   kiểm tra focus và ảnh dự phòng nếu ảnh tải lỗi.
5. Dùng DB/tài khoản tạm cô lập: lọc, thêm giỏ, đăng nhập, gửi đơn;
   kiểm tra snapshot và đổi trạng thái trong `/admin/`. Thử gửi lại cùng khóa
   sau khi mất phản hồi; chỉ được có một đơn.

### Kết quả kiểm chứng ngày 23/11/2026

- `npm run lint`, `npm run format:check`, `npm test` đạt; 32/32 test.
  `npm run test:coverage` đạt; statements 81,47%, branches 74,87%,
  functions 87,83%, lines 82,98%. Lần `npm run test:mutation` trước hoàn tất:
  mutation score 35,14% tổng, 52,56% covered; 298 killed, 269 survived,
  281 no coverage. Lượt chạy lại đã dừng khi người dùng yêu cầu bàn giao sớm,
  không có kết quả mới. Đây chưa phải mức kiểm thử nghiệp vụ đạt. `git diff --check`
  đạt, có cảnh báo chuyển dòng LF/CRLF.
- Backend thật với DB/tài khoản tạm: catalog có 9 sản phẩm, 3 Postcard;
  gửi ba món tạm tính 105.000₫, gửi lại cùng khóa trả cùng mã đơn;
  admin thấy một đơn và chuyển sang `CONFIRMED`.
- Admin với DB/media tạm: tại 375px, khách vào `/admin/` được chuyển đến
  `/admin/login`; đăng nhập thành công, thấy 9 sản phẩm và danh sách đơn trống.
  Server thử và DB/media tạm đã dọn. `/favicon.ico` trả 404; kịch bản tạo sản
  phẩm bị công cụ trình duyệt treo, chưa xác nhận CRUD, upload hoặc thao tác đơn.
- Chromium đã kiểm storefront sau sửa CSS tại 375/430/520/521/768/1024/1280/1440px:
  không tràn ngang, 8 sản phẩm ban đầu; số cột lần lượt 1/1/1/2/2/4/4/4,
  hero vừa viewport. Trước đó “Xem thêm” hiện sản phẩm thứ 9, lọc Postcard còn 3,
  tìm không dấu còn 1; giỏ trống mở và Escape đóng được.
  Kịch bản browser mới dừng do locator tiếng Việt bị lỗi mã hóa trong script thử;
  chưa xác nhận thêm giỏ/đặt đơn, Tab/Shift+Tab/focus, ảnh dự phòng, CRUD/upload
  và thao tác đơn admin qua giao diện. Test tự động không thay thế kiểm giao diện.

### Lỗi hay gặp

| Hiện tượng                  | Nguyên nhân                                                |
| --------------------------- | ---------------------------------------------------------- |
| Danh mục không tải được      | Máy chủ/API chưa chạy hoặc mất kết nối                      |
| Một thẻ trống hình          | `art` viết sai tên key trong `art.js`                      |
| Không gửi được đơn           | Kiểm tra đăng nhập, địa chỉ và sản phẩm trong giỏ          |
| Giá thay đổi                | Xem lại giỏ rồi gửi đơn với giá mới                        |
| Sửa file mà trang không đổi | Chưa lưu file, hoặc trình duyệt còn cache — nhấn `Ctrl+F5` |

---

## 10. Hai file quan trọng đừng xóa

- `js/shop.js` — xử lý giỏ, tài khoản và gửi đơn; giữ thứ tự script trong HTML.
- `js/art.js` — cung cấp hình vẽ dự phòng cho sản phẩm.

Thư mục `.taste-skill/` và `shots/` chỉ là file tạm lúc dựng trang, xóa được.
