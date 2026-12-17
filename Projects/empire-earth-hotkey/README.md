# Empire Earth mouse hotkey

Tool hotkey cho **Empire Earth** (màn hình 1920x1200): bấm `Q` để đưa chuột tới ô unit ở `(28, 1166)`, click phải (loại unit khỏi group), rồi trả chuột về đúng vị trí ban đầu.

Tọa độ chuột được đọc trực tiếp từ RAM của `Empire Earth.exe` (một `RECT {x, y, 1920, 1200}`), nên chuột quay lại chính xác từng pixel. Địa chỉ này thay đổi mỗi lần mở lại game, vì vậy mỗi phiên chơi cần bấm `F7` một lần để tool tự quét tìm lại.

## Cài đặt

```bat
python -m pip install -r requirements.txt
```

> Dùng `python -m pip`, không dùng `py -m pip` (trên máy `py` có thể trỏ tới Python khác).
> Nếu game chạy bằng quyền Administrator thì mở terminal bằng **Run as Administrator** để đọc được RAM và bắt được phím.

## Dùng nhanh

1. Mở Empire Earth.
2. Chạy tool: `python main.py`
3. Vào game, bấm `F7` rồi **lắc chuột khoảng 2 giây**. Thấy `[F7] THANH CONG!` là đã khóa được địa chỉ.
4. Bấm `F8` để kiểm tra tọa độ, `F9` để thử đưa chuột về tâm `(960, 600)`.
5. Bấm `Q`: lưu vị trí chuột hiện tại → tới `(28, 1166)` → click phải → quay lại vị trí ban đầu.

## Phím tắt

| Phím | Chức năng |
|------|-----------|
| `F7`  | Tự quét RAM tìm địa chỉ tọa độ chuột (bấm trong game rồi lắc chuột 2 giây) |
| `Q`   | Lưu vị trí → tới `(28, 1166)` → click phải → quay lại vị trí cũ (chỉ khi cửa sổ Empire Earth đang active) |
| `F8`  | In địa chỉ RAM đang dùng và tọa độ `(x, y)` hiện tại |
| `F9`  | Test đưa chuột về tâm `(960, 600)` |
| `F12` | Thoát tool |

## Chỉnh cấu hình

Các thông số nằm ở đầu file `main.py`, mục `CẤU HÌNH`:

- `TARGET_X`, `TARGET_Y`: tọa độ đích click phải (mặc định `28`, `1166`).
- `SCREEN_W`, `SCREEN_H`: độ phân giải game (mặc định `1920`, `1200`).
- `GAIN`: hệ số chia bước di chuyển. Tăng nếu chuột bị lố, giảm nếu chuột đi chậm/chưa tới.
- `TOLERANCE`: sai số cho phép khi tinh chỉnh (mặc định 3 pixel).
- `SLAM_BOTTOM_LEFT`: `True` nếu đích nằm gần góc dưới-trái (đập chuột về góc trước cho nhanh).
