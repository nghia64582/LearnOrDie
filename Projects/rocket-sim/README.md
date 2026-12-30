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
| **W** / **Shift** | Giữ để tăng ga dần theo mức ga hiện tại |
| **S** | Giữ để giảm ga dần theo mức ga hiện tại |
| **Ctrl** + kéo chuột / bấm chuột | Kéo cần ga bên phải hoặc bấm vào rãnh để đặt mức ga |
| **Z** | Ga tối đa ngay lập tức |
| **X** | Tắt động cơ ngay lập tức |
| **A** / **D** | Xoay trái / xoay phải |
| **Space** | Tách tầng |
| Con lăn chuột / **+** **−** | Phóng to / thu nhỏ |
| **,** / **.** | Giảm / tăng tua thời gian (1x, 2x, 5x, 10x, 50x, 100x, 1000x) |
| **M** | Bật/tắt chế độ bản đồ (nhìn toàn hệ) |
| **G** | Ẩn/hiện thước tỉ lệ trên hai trục Ox (ngang) và Oy (dọc), mặc định bật |
| **P** | Tạm dừng |
| **R** | Chơi lại |
| **H** | Ẩn/hiện bảng hướng dẫn |

Giữ **W** hoặc **S** để thay đổi ga mượt theo mức ga hiện tại, áp dụng cho mọi phương tiện. Ga thay đổi chậm khi mức ga thấp để dễ chỉnh tinh, và nhanh dần khi mức ga cao. Đi từ **0% lên 100% mất 4 giây**; đi từ **100% về 0% cũng mất 4 giây**.

| Mức ga hiện tại | Tốc độ tăng/giảm gần đúng |
|---|---|
| 0% | 10%/s |
| 25% | 20%/s |
| 50% | 30%/s |
| 75% | 40%/s |
| 100% | 50%/s |

Tốc độ thay đổi là |dT/dt| = a + b·T, với T là mức ga tính bằng %, a = 10%/s và b ≈ 0.4/s. Điều khiển dùng thời gian thực, không phụ thuộc tốc độ tua thời gian. Thả phím để giữ nguyên mức ga; HUD hiển thị ga với tối đa 1 chữ số thập phân. Có thể chỉnh tốc độ ban đầu và thời gian đi hết khoảng ga trong `throttleControl` của `js/config.js`.

### Cần gạt điều khiển ga

Cần gạt nằm ở mép phải màn hình; bảng nhiệm vụ và bản đồ nhỏ được dịch sang trái để không che cần gạt. Giữ **Ctrl** để kéo tay nắm hoặc bấm trực tiếp vào rãnh. Khi không giữ **Ctrl**, cần gạt hiển thị mờ và bỏ qua thao tác chuột. Phím **W** / **Shift**, **S**, **Z** và **X** cũng di chuyển cần gạt này.

- Thang bên trái là phần trăm công suất (0–100%). Thang bên phải là gia tốc do lực đẩy theo khối lượng hiện tại, tính bằng m/s²; giá trị thay đổi khi tàu tiêu thụ nhiên liệu hoặc tách tầng.
- Vạch xanh **Cân bằng 1g** cho biết mức ga để lực đẩy bằng trọng lượng của tàu theo trọng lực tại vị trí hiện tại của thiên thể chi phối. Nếu không thể giữ cân bằng, cần gạt báo đỏ **Không đủ lực**.
- Lực đẩy thực tế (vạch cam) tăng hoặc giảm dần tới mức lệnh, đạt khoảng 95% sau 1 giây. **X** đưa cần gạt về 0% và tắt lực đẩy ngay lập tức. Hết nhiên liệu thì lực đẩy bằng 0.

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

Nếu đường dự đoán dài hơn **1 km**, trên đường có các **mốc thời gian** (10s, 20s, 1 phút, 2 phút...) tính từ thời điểm hiện tại. Khoảng cách giữa các mốc tự thay đổi theo phần đường đang nhìn thấy và mức zoom.

Sau khi hạ cánh, tàu đứng yên trên địa hình và di chuyển cùng thiên thể, kể cả khi màn hình kết quả đang hiện. Trong chiến dịch, tăng ga để cất cánh và bay tiếp.

Khi tên lửa va chạm mạnh với bề mặt sẽ có **hiệu ứng nổ**: lửa, tia lửa, khói và mảnh vỡ bắn ra. Tốc độ va chạm càng cao thì càng nhiều hạt và hạt bay càng nhanh. Hạt chịu trọng lực, lực cản khí quyển (Mặt Trăng không có lực cản), nảy và dừng lại trên mặt đất. Hạ cánh mạnh nhưng chưa nổ chỉ tạo một ít bụi và tia lửa. Bấm **P** để tạm dừng hiệu ứng, **R** để chơi lại và xóa các hạt. Có thể chỉnh trong mục `explosion` của `js/config.js`.

## 4. Nhiệm vụ

Màn hình bắt đầu có **bảng chọn nhiệm vụ**. Mỗi thẻ ghi tên, mô tả, độ khó và số sao tốt nhất (lưu trong trình duyệt bằng localStorage; nếu trình duyệt chặn thì game vẫn chạy). Khi tạm dừng, hoàn thành hoặc thất bại, có nút **Chơi lại nhiệm vụ** và **Chọn nhiệm vụ khác**.

| Nhiệm vụ | Cách chơi |
|---|---|
| 🚀 Chiến dịch | Chuỗi cũ: bay qua 10 km → vào quỹ đạo Trái Đất → hạ cánh Mặt Trăng → hạ cánh Sao Hỏa → quay về Trái Đất. |
| 📈 Vượt 10 km | Phóng từ bệ và bay lên qua 10 km. |
| 🛰 Vào quỹ đạo Trái Đất | Đưa Pe và độ cao lên trên 12 km. |
| 🛬 Hạ cánh khẩn cấp – Trái Đất | Tàu đổ bộ đang rơi từ ~3.2 km với ít nhiên liệu. Hãm lại và đáp êm lên bãi đáp vạch vàng. Đáp êm ngoài bãi = thành công một phần (1 sao). |
| 🛬 Hạ cánh khẩn cấp – Mặt Trăng | Như trên, không có khí quyển nên phải hãm bằng động cơ (suicide burn). |
| 🛬 Hạ cánh khẩn cấp – Sao Hỏa | Như trên, khí quyển mỏng. |
| 🎯 Tấn công mục tiêu cố định | Tên lửa tấn công trên bệ. Chọn góc nghiêng bằng A/D, bấm Z phóng, chỉnh ga bằng W/S hoặc cắt bằng X. Trúng boong-ke trong vòng 80 m là thắng. Vòng tròn đỏ trên đường dự đoán là điểm rơi dự đoán (chỉ tính trọng lực). |
| 🚢 Tấn công mục tiêu di động | Tàu chiến chạy trên biển. Ngắm đón đầu; dấu ◇ vàng là vị trí gợi ý để đón đầu. |
| ✈ Hạ máy bay địch | Máy bay bay ở độ cao ~1.5 km. Tên lửa nổ khi tới gần trong vòng 70 m. |
| 🛡 Đánh chặn | Phóng tên lửa đánh chặn và lái về phía vật thể đạn đạo trước khi nó rơi trúng thành phố. Nổ gần trong vòng 120 m là thắng. |
| ⭕ Quỹ đạo chính xác 30 km | Giữ Pe và Ap trong khoảng 27–33 km trong 5 giây. |
| 🔗 Ghép nối trạm vũ trụ | Từ quỹ đạo 40 km, lại gần trạm dưới 150 m với vận tốc tương đối dưới 4 m/s. Tới quá nhanh (< 150 m, > 25 m/s) là va chạm. |
| 🌙 Nhảy giữa hai bệ Mặt Trăng | Cất cánh từ bệ A, đáp êm xuống bệ B cách ~3 km. |
| 📦 Đưa hàng lên quỹ đạo Mặt Trăng | Từ Trái Đất, vào quỹ đạo kín quanh Mặt Trăng với Pe > 3 km. |
| 🌑 Hạ cánh từ quỹ đạo Mặt Trăng | Tàu đổ bộ trên quỹ đạo thấp quanh Mặt Trăng, hạ cánh an toàn trên mặt đất. |

Sao: 3 sao khi làm tốt (đáp thật êm, sai số nhỏ, còn nhiều nhiên liệu), 2 sao khi hoàn thành, 1 sao khi thành công một phần.

Điều khiển tên lửa tấn công giống tên lửa thường, chỉ khác là không tách tầng và xoay nhanh hơn.

### Chỉ dẫn tới mục tiêu

- Mục tiêu nằm trong màn hình được đánh dấu bằng **khung màu hồng** kèm tên và khoảng cách. Thành phố cần bảo vệ có màu xanh lá.
- Nếu mục tiêu ở ngoài màn hình hoặc bị HUD che, **mũi tên ở mép màn hình** chỉ hướng tới mục tiêu, ghi tên, khoảng cách và vận tốc tương đối nếu mục tiêu đang di chuyển.
- Bảng nhiệm vụ bên phải hiển thị khoảng cách, hướng trái/phải theo bề mặt, chênh lệch độ cao và tốc độ tiếp cận. Khi hạ cánh, bảng cho biết tàu có đang ở trên bệ hay không.
- Khi đang hạ cánh, vòng tròn **Chạm đất dự đoán** cho biết tàu sẽ chạm đất ở đâu nếu không đốt động cơ, để so với bệ.
- Bản đồ nhỏ và **bản đồ cục bộ** phía trên nó hiển thị mục tiêu bằng hình thoi ◆. Thu nhỏ màn hình xa thì có đường nét đứt mờ nối tàu với mục tiêu.
- Ở các nhiệm vụ được phép hạ cánh bất cứ đâu, game chỉ dẫn tới một **vùng đáp gợi ý**; vẫn có thể hạ cánh an toàn ở nơi khác.

## 4b. Địa hình

Bề mặt các thiên thể có địa hình thủ tục (cố định theo seed): núi, đồi, biển phẳng ở mực nước biển có sóng lấp lánh, đồng cỏ, rừng cây, sa mạc có xương rồng và đá, băng tuyết ở hai cực, cây thông phủ tuyết. Sao Hỏa có sa mạc đá đỏ, cồn cát, hố va chạm và mũ băng. Mặt Trăng màu xám có hố va chạm và biển bazan tối.

- Độ cao trên HUD tính tới **mặt địa hình** ngay bên dưới.
- Hạ cánh trên sườn dốc hơn `terrain.maxSlopeDeg` (mặc định 22°) thì tàu bị đổ và nổ. Bệ phóng và bãi đáp được làm phẳng.
- Rơi xuống biển thì tóe nước và thất bại.
- Hành tinh được vẽ liền mạch ở mọi mức zoom: phần lõi đồng màu và các quần xã sinh vật nằm thành một vành dọc bề mặt. Khi zoom gần, địa hình hiển thị đầy đủ cùng cây cối, đá, công trình.
- Bầu trời xanh gần mặt đất và chuyển dần sang đen khi lên cao. Trái Đất có lớp mây. Có khói đuôi khi đốt động cơ trong khí quyển.

## 5. HUD

Tốc độ (so với thiên thể chi phối), vận tốc dọc / ngang, độ cao, vị trí (x, y), thiên thể chi phối, hướng mũi (0° = thẳng lên), ga, nhiên liệu tầng hiện tại và tổng, cấu trúc, tầng hiện tại, khối lượng, TWR, lực G, nhiệt, điểm gần nhất (Pe) / điểm xa nhất (Ap) so với bề mặt thiên thể chi phối, mức tua, thời gian mô phỏng, nhiệm vụ hiện tại và các cảnh báo.

Thước tỉ lệ mặc định hiển thị ở mép dưới (Ox) và mép trái (Oy). Mỗi vạch chính cách nhau 1, 2 hoặc 5 × 10ⁿ mét, tự đổi đơn vị giữa m và km theo mức zoom, và có các vạch phụ chia nhỏ. Khoảng cách được tính từ điểm 0 của mỗi thước. Nhãn **Màn hình** cho biết chiều rộng và chiều cao của toàn bộ vùng nhìn thấy. Bấm **G** để ẩn hoặc hiện thước.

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
| `terrain` | Seed, số mẫu, mực biển, độ cao núi, vị trí mũ băng, độ dốc tối đa khi hạ cánh, mức zoom bắt đầu vẽ chi tiết |
| `vehicles.lander`, `vehicles.missile`, `vehicles.interceptor` | Khối lượng, nhiên liệu, lực đẩy, tốc độ xoay của tàu đổ bộ và tên lửa tấn công / đánh chặn |
| `js/missions.js` | Danh sách nhiệm vụ: vị trí bắt đầu, nhiên liệu, mục tiêu, điều kiện thắng/thua, tính sao |
| `dt` | Bước vật lý cố định |

## 7. Cấu trúc file

```
rocket-sim/
├── index.html
├── style.css
├── README.md
└── js/
    ├── config.js    thông số
    ├── format.js    định dạng số hiển thị (tối đa 1 chữ số thập phân)
    ├── terrain.js   địa hình thủ tục, quần xã, độ dốc, bệ phẳng
    ├── planets.js   thiên thể, quỹ đạo, khí quyển
    ├── physics.js   trọng lực, thông số quỹ đạo
    ├── rocket.js    tên lửa, lực đẩy, tách tầng, va chạm, dự đoán quỹ đạo
    ├── missions.js  danh mục nhiệm vụ, điều kiện thắng/thua, lưu tiến trình
    ├── guidance.js  chỉ dẫn tới mục tiêu nhiệm vụ
    ├── timemarkers.js mốc thời gian trên quỹ đạo dự đoán
    ├── input.js     bàn phím, chuột
    ├── throttle.js  cần gạt điều khiển ga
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
