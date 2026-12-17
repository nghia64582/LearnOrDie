# Empire Earth mouse hotkey

Tool hotkey cho **Empire Earth** (màn hình 1920x1200): bấm `Q` để đưa chuột tới ô unit ở `(28, 1166)`, click phải (loại unit khỏi group), rồi trả chuột về đúng vị trí ban đầu bằng cách đi ngược đúng vector đã đi.

Tọa độ chuột được đọc trực tiếp từ RAM của `Empire Earth.exe` (một `RECT {x, y, 1920, 1200}`). Địa chỉ này thay đổi mỗi lần mở lại game, vì vậy mỗi phiên chơi cần bấm `F7` một lần để tool tự quét tìm lại.

Mỗi lần di chuyển được chia thành các bước nhỏ theo đường chéo (`MAX_STEP`, cách nhau `STEP_DELAY`) để con trỏ Windows không bị kẹp ở mép màn hình quanh tâm `(960, 600)`. Tổng các bước luôn đúng bằng lượng cần đi.

## Cài đặt

```bat
python -m pip install -r requirements.txt
```

> Dùng `python -m pip`, không dùng `py -m pip` (trên máy `py` có thể trỏ tới Python khác).
> Nếu game chạy bằng quyền Administrator thì mở terminal bằng **Run as Administrator** để đọc được RAM và bắt được phím.
>
> Tắt **Enhance pointer precision** trong Windows Mouse Settings (`main.cpl` → tab **Pointer Options**) để tỉ lệ chuột tuyến tính và `Q` đi/về chính xác 100%.

## Dùng nhanh

1. Mở Empire Earth.
2. Chạy tool: `python main.py`
3. Vào game, bấm `F7` rồi **lắc chuột khoảng 2 giây**. Thấy `[F7] THANH CONG!` là đã khóa được địa chỉ.
4. Bấm `F8` để kiểm tra tọa độ, `F9` để thử đưa chuột về tâm `(960, 600)` và xem tỉ lệ `ratio_x`, `ratio_y`.
5. Bấm `Q`: lưu vị trí chuột hiện tại → tới `(28, 1166)` → click phải → quay lại vị trí ban đầu.

## Phím tắt

| Phím | Chức năng |
|------|-----------|
| `F7`  | Tự quét RAM tìm địa chỉ tọa độ chuột (bấm trong game rồi lắc chuột 2 giây) |
| `Q`   | Lưu vị trí → tới `(28, 1166)` → click phải → quay lại vị trí cũ (chỉ khi cửa sổ Empire Earth đang active) |
| `F8`  | In địa chỉ RAM đang dùng và tọa độ `(x, y)` hiện tại |
| `F9`  | Đưa chuột về tâm `(960, 600)`, in vị trí trước/sau và tỉ lệ di chuyển thực tế |
| `F12` | Thoát tool |

## Chỉnh cấu hình

Các thông số nằm ở đầu file `main.py`, mục `CẤU HÌNH`:

- `TARGET_X`, `TARGET_Y`: tọa độ đích click phải (mặc định `28`, `1166`).
- `SCREEN_W`, `SCREEN_H`: độ phân giải game (mặc định `1920`, `1200`).
- `GAIN`: số pixel trong game đi được trên mỗi đơn vị gửi chuột (mặc định `0.741`, đo khi đã tắt Enhance pointer precision). Tăng nếu chuột đi lố, giảm nếu chuột đi chưa tới. Có thể lấy từ `ratio_x`, `ratio_y` mà `F9` in ra.
- `MAX_STEP`: độ dài tối đa của mỗi bước nhỏ (mặc định `450`).
- `STEP_DELAY`: thời gian chờ giữa các bước nhỏ, tính bằng giây (mặc định `0.020`).
