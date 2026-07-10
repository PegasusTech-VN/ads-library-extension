# Meta Ads Library Exporter

Chrome extension thu thập dữ liệu quảng cáo từ [Facebook Ads Library](https://www.facebook.com/ads/library/) bằng **session Facebook đang đăng nhập** trên trình duyệt — không cần API token riêng.

## Cách hoạt động

Extension chặn response GraphQL nội bộ (`AdLibrarySearchPaginationQuery`) mà trang Ads Library dùng khi bạn tìm kiếm và cuộn. Dữ liệu được chuẩn hóa và xuất CSV/JSON.

**Ưu điểm so với Graph API chính thức:** lấy được quảng cáo thương mại tại Việt Nam (API Meta không hỗ trợ loại này).

## Cài đặt (Chrome)

### Từ GitHub

```bash
git clone https://github.com/PegasusTech-VN/ads-library-extension.git
```

1. Mở `chrome://extensions/`
2. Bật **Developer mode** (góc trên phải)
3. Chọn **Load unpacked**
4. Chọn thư mục `ads-library-extension` vừa clone
5. Mở https://www.facebook.com/ads/library/ (đăng nhập Facebook nếu cần)

## Sử dụng cơ bản

1. Trên Ads Library: chọn quốc gia, hạng mục **Tất cả quảng cáo**, nhập từ khóa (vd. `spa`) và Enter
2. Panel **Ads Library Exporter** xuất hiện góc dưới phải
3. Bấm **Tự cuộn & thu thập** để extension cuộn trang và gom thêm quảng cáo
4. (Tuỳ chọn) Bấm **Lấy tiêu đề link đích** để fetch `<title>` / `og:title` từ landing page
5. Bấm **Xuất CSV** hoặc **Xuất JSON**

> **Mẹo:** Sau khi load trang, nếu bộ đếm vẫn là 0, hãy cuộn trang hoặc bấm **Tự cuộn & thu thập** — batch GraphQL đầu tiên đôi khi chạy trước khi hook sẵn sàng.

## Thu thập hàng loạt (v1.2+)

Trong panel, mở **Thu thập hàng loạt**:

| Tùy chọn | Mô tả |
|----------|--------|
| **Nhiều từ khóa** | Mỗi dòng một keyword |
| **Danh sách fanpage** | Page ID, URL Facebook, hoặc tên page |
| **Giới hạn/mục** | Số ads tối đa cho mỗi keyword/page (mặc định 50) |
| **Quốc gia** | Mã quốc gia Ads Library (vd. `VN`) |

Ghi đè giới hạn từng dòng: `spa:100` hoặc `massage|30`. Đặt `0` = không giới hạn.

**Ví dụ keyword:**

```
spa
massage quận 1:40
skincare|100
```

**Ví dụ fanpage:**

```
104129165866492
https://www.facebook.com/PageName/
Bliss Beauty Spa Quận 6:80
```

Extension tự điều hướng từng mục tiêu, cuộn thu thập đủ số lượng, rồi chuyển sang mục tiếp theo. Bấm **Dừng hàng loạt** để dừng giữa chừng.

## Cột dữ liệu xuất ra

| Cột | Mô tả |
|-----|--------|
| `ad_archive_id` | ID thư viện quảng cáo |
| `page_name` / `page_id` | Tên & ID Fanpage |
| `page_profile_uri` | Link Fanpage |
| `body_text` / `title` | Nội dung quảng cáo |
| `start_date` / `end_date` | Ngày chạy |
| `publisher_platforms` | Facebook, Instagram, ... |
| `display_format` | VIDEO, IMAGE, ... |
| `cta_text` / `cta_type` | Nút kêu gọi hành động |
| `link_url` | Link đích trong quảng cáo |
| `destination_title` | Tiêu đề trang đích (sau khi fetch) |
| `destination_title_status` | Trạng thái fetch tiêu đề |
| `image_urls` / `video_urls` | Link media |
| `ad_snapshot_url` | Link xem quảng cáo trên Ads Library |
| `search_source` | Keyword/fanpage nguồn (khi chạy hàng loạt) |
| `search_source_type` | `keyword` hoặc `fanpage` |
| `search_limit` | Giới hạn ads đã cấu hình cho mục tiêu đó |

## Lưu ý

- Chỉ dùng cho mục đích phân tích cạnh tranh / nghiên cứu cá nhân, tuân thủ [Điều khoản Meta](https://www.facebook.com/terms.php).
- Meta có thể đổi cấu trúc GraphQL — nếu extension không bắt được dữ liệu, cần cập nhật `inject.js`.
- Với ~40.000 kết quả, thu thập toàn bộ mất nhiều thời gian; nên lọc trước bằng Bộ lọc trên Ads Library hoặc dùng **Thu thập hàng loạt** với giới hạn/mục.
- Extension **không** gửi cookie/tài khoản ra ngoài — mọi xử lý chạy local trong trình duyệt (trừ fetch tiêu đề link đích qua service worker).

## Cấu trúc

```
ads-library-extension/
  manifest.json   # Manifest V3
  inject.js       # Hook fetch/XHR trong page context (MAIN world)
  content.js      # Panel UI, export, auto-scroll, batch queue
  background.js   # Fetch tiêu đề link đích
  panel.css
  popup.html/js
  icons/
```

## License

Dùng nội bộ / chia sẻ trong team PegasusTech. Tuân thủ điều khoản Meta khi sử dụng dữ liệu Ads Library.
