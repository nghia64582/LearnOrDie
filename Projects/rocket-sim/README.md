# rocket-sim – Mô phỏng tên lửa bay vào vũ trụ

Game mô phỏng 2D nhỏ viết bằng **HTML + JavaScript thuần** (không cần build, không framework), vẽ trên **HTML Canvas**.
Tên lửa 2 tầng phóng từ Trái Đất, lên quỹ đạo, bay tới Mặt Trăng và Sao Hỏa với trọng lực Newton từ tất cả thiên thể.

Hệ hành tinh là bản "đồ chơi" thu nhỏ: Trái Đất đứng yên ở gốc toạ độ, Mặt Trăng quay quanh Trái Đất, Sao Hỏa quay chậm ở xa.

## 1. Chạy

Chỉ cần mở file `index.html` bằng trình duyệt (Chrome / Edge / Firefox) — chạy trực tiếp qua `file://`, không cần cài gì.

Hoặc nếu muốn chạy qua server tĩnh:

```bash
cd LearnOrDie
git pull
cd Projects/rocket-sim
python -m http.server 8000
# rồi mở http://localhost:8000/
```

## 2. Điều khiển

| Phím | Tác dụng |
|---|---|
| **W** / **Shift** | Tăng ga |
| **S** / **Ctrl** | Giảm ga |
| **Z** | Ga tối đa |
| **X** | Tắt động cơ |
| **A** / **D** | Xoay trái / xoay phải |
| **Space** | Tách tầng |
| Con lăn chuột / **+** **−** | Phóng to / thu nhỏ |
| **,** / **.** | Giảm / tăng tua thời gian (1x, 2x, 5x, 10x, 50x, 100x, 1000x) |
| **M** | Bật/tắt chế độ bản đồ (nhìn toàn hệ) |
| **P** | Tạm dừng |
| **R** | Chơi lại |
| **H** | Ẩn/hiện bảng hướng dẫn |

Lưu ý về tua thời gian:
- Trong khí quyển hoặc gần bề mặt, game tự hạ về **1x**.
- Khi đang đốt động cơ chỉ tua tối đa **2x**.

## 3. Cách bay gợi ý

1. Bấm **Z** để phóng thẳng đứng.
2. Khi lên khoảng 1–2 km, giữ **D** nghiêng dần sang phải (gravity turn), lên khoảng 40–45 km thì gần như nằm ngang.
3. Khi **điểm xa nhất (Ap)** vượt ~25–30 km thì bấm **X** tắt máy, chờ lên gần đỉnh.
4. Ở gần đỉnh, hướng theo chiều bay và đốt tiếp để nâng **điểm gần nhất (Pe)** lên trên khí quyển (12 km) → vào quỹ đạo. Mất khoảng 2 phút.
5. Để sang Mặt Trăng: từ quỹ đạo, đốt theo chiều bay khi Mặt Trăng ở vị trí thích hợp cho tới khi Ap chạm quỹ đạo Mặt Trăng; tới gần thì đốt ngược chiều để hãm và hạ cánh.
6. Hạ cánh: tốc độ dưới **10 m/s** và nghiêng dưới **25°** so với phương thẳng đứng của bề mặt thì an toàn. Trên 35 m/s hoặc nghiêng quá 60° thì nổ.

Đường nét đứt màu xanh là **quỹ đạo dự đoán** (chỉ tính trọng lực, bỏ qua lực đẩy và lực cản). Đường này được lưu lại và làm mới khoảng mỗi 200 ms, hoặc ngay khi thay đổi điều khiển; luôn bắt đầu từ vị trí hiện tại của tàu và được vẽ tương đối so với thiên thể chi phối để không bị rung khi Mặt Trăng hoặc Sao Hỏa di chuyển. Dấu X đỏ là chỗ sẽ va chạm.

Khi tên lửa va chạm mạnh với bề mặt sẽ có **hiệu ứng nổ**: lửa, tia lửa, khói và mảnh vỡ bắn ra. Tốc độ va chạm càng cao thì càng nhiều hạt và hạt bay càng nhanh. Hạt chịu trọng lực, lực cản khí quyển (Mặt Trăng không có lực cản), nảy và dừng lại trên mặt đất. Hạ cánh mạnh nhưng chưa nổ chỉ tạo một ít bụi và tia lửa. Bấm **P** để tạm dừng hiệu ứng, **R** để chơi lại và xóa các hạt. Có thể chỉnh trong mục `explosion` của `js/config.js`.

## 4. Nhiệm vụ (tự chuyển tiếp)

1. Bay lên qua độ cao 10 km.
2. Vào quỹ đạo ổn định quanh Trái Đất (điểm gần nhất cao hơn khí quyển).
3. Hạ cánh an toàn lên Mặt Trăng.
4. Hạ cánh an toàn lên Sao Hỏa.
5. Thưởng: quay về hạ cánh an toàn trên Trái Đất.

## 5. HUD

Tốc độ (so với thiên thể chi phối), vận tốc dọc / ngang, độ cao, vị trí (x, y), thiên thể chi phối, hướng mũi (0° = thẳng lên), ga, nhiên liệu tầng hiện tại và tổng, cấu trúc, tầng hiện tại, khối lượng, TWR, lực G, nhiệt, điểm gần nhất (Pe) / điểm xa nhất (Ap) so với bề mặt thiên thể chi phối, mức tua, thời gian mô phỏng, nhiệm vụ hiện tại và các cảnh báo.

## 6. Chỉnh thông số

Tất cả thông số nằm trong `js/config.js`:

| Thông số | Ý nghĩa |
|---|---|
| `bodies` | Bán kính, trọng lực bề mặt, quỹ đạo (bán kính, chu kỳ, pha), khí quyển (độ cao, mật độ mặt đất, scale height), màu |
| `rocket.stages` | Khối lượng khô, nhiên liệu, lực đẩy, Isp từng tầng |
| `rocket.payloadMass` | Khối lượng khoang đầu |
| `rocket.dragCd`, `dragArea` | Lực cản khí quyển |
| `landing` | Ngưỡng tốc độ / độ nghiêng hạ cánh an toàn, mức hư hại |
| `hazards` | Ngưỡng lực G, nhiệt và tốc độ mất cấu trúc |
| `warpLevels` | Các mức tua thời gian |
| `prediction` | Số bước tối đa, độ dài bước và chu kỳ làm mới đường dự đoán quỹ đạo |
| `explosion` | Số lượng, tốc độ, thời gian sống của hạt vụ nổ, trọng lực, lực cản, rung camera |
| `camera` | Zoom ban đầu, zoom nhỏ nhất / lớn nhất |
| `dt` | Bước vật lý cố định |

## 7. Cấu trúc file

```
rocket-sim/
├── index.html
├── style.css
├── README.md
└── js/
    ├── config.js    thông số
    ├── planets.js   thiên thể, quỹ đạo, khí quyển
    ├── physics.js   trọng lực, thông số quỹ đạo
    ├── rocket.js    tên lửa, lực đẩy, tách tầng, va chạm, dự đoán quỹ đạo
    ├── missions.js  nhiệm vụ
    ├── input.js     bàn phím, chuột
    ├── particles.js hạt vụ nổ và bụi khi hạ cánh mạnh
    ├── render.js    vẽ canvas, minimap, mũi tên chỉ thiên thể
    ├── hud.js       HUD
    └── main.js      vòng lặp chính, camera, tua thời gian
```

## 8. Vật lý

- Bước vật lý cố định `1/120 s`, tách khỏi tốc độ vẽ; tua nhanh = nhiều bước con mỗi khung hình.
- Tích phân **Velocity Verlet**.
- Trọng lực cộng từ mọi thiên thể. Mặt Trăng và Sao Hỏa chạy theo quỹ đạo định sẵn (on rails).
- Khối lượng giảm khi đốt nhiên liệu; lực cản `½ ρ v² Cd A`, mật độ giảm theo hàm mũ theo độ cao.
- Nóng lên khi bay nhanh trong khí quyển dày; lực G quá lớn hoặc quá nóng thì trừ cấu trúc.
