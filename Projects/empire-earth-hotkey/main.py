"""
Empire Earth - RAM-feedback mouse hotkey tool.

Q: luu vi tri chuot hien tai -> dua toi (TARGET_X, TARGET_Y) -> click phai
   (loai unit khoi group) -> quay lai dung vi tri ban dau.

Toa do chuot trong game duoc doc truc tiep tu RAM cua "Empire Earth.exe":
dia chi la mot RECT {x, y, 1920, 1200}. Dia chi nay la dia chi dong (thay doi
moi lan mo lai game) va hay bi reset ve (0, 0) khi chuot dung yen, nen:
  - Bam F7 moi lan mo lai game de tu quet tim lai dia chi.
  - Vong doc RAM bo qua (0, 0) de luon giu toa do hop le moi nhat.
"""

import ctypes
import math
from ctypes import wintypes
import struct
import threading
import time

import keyboard
import pymem

# ================= CẤU HÌNH =================
PROCESS_NAME = "Empire Earth.exe"

SCREEN_W = 1920
SCREEN_H = 1200

# Tọa độ đích cần click phải: ô unit ở góc dưới bên trái (loại unit khỏi group)
TARGET_X = 28
TARGET_Y = 1166
GAIN = 0.741      # Số pixel game đi được trên mỗi đơn vị SendInput, đo khi đã tắt Enhance pointer precision (ratio_x=0.743, ratio_y=0.739)
MAX_STEP = 450    # Mỗi chunk tối đa 450 đơn vị, nhỏ hơn nửa màn hình để Windows không kẹp con trỏ ở mép
STEP_DELAY = 0.020  # 20ms giữa các chunk để game kịp đưa con trỏ OS về lại tâm (960, 600)

SCAN_SECONDS = 2.0        # Thời gian lắc chuột khi F7 quét RAM
SCAN_INTERVAL = 0.02      # Chu kỳ lấy mẫu khi quét

GAME_TITLE_KEYWORD = "Empire Earth"
# ============================================

user32 = ctypes.windll.user32
kernel32 = ctypes.windll.kernel32
user32.SetProcessDPIAware()

INPUT_MOUSE = 0
MOUSEEVENTF_MOVE = 0x0001
MOUSEEVENTF_RIGHTDOWN = 0x0008
MOUSEEVENTF_RIGHTUP = 0x0010
ULONG_PTR = ctypes.c_size_t

MEM_COMMIT = 0x1000
MEM_PRIVATE = 0x20000
PAGE_GUARD = 0x100
PAGE_NOACCESS = 0x01
READABLE_PROTECT = {0x02, 0x04, 0x08, 0x20, 0x40, 0x80}  # R, RW, WC, XR, XRW, XWC


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", wintypes.LONG),
        ("dy", wintypes.LONG),
        ("mouseData", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ULONG_PTR),
    ]


class INPUT(ctypes.Structure):
    _fields_ = [
        ("type", wintypes.DWORD),
        ("mi", MOUSEINPUT),
    ]


class MEMORY_BASIC_INFORMATION(ctypes.Structure):
    _fields_ = [
        ("BaseAddress", ctypes.c_void_p),
        ("AllocationBase", ctypes.c_void_p),
        ("AllocationProtect", wintypes.DWORD),
        ("__alignment1", wintypes.DWORD),
        ("RegionSize", ctypes.c_size_t),
        ("State", wintypes.DWORD),
        ("Protect", wintypes.DWORD),
        ("Type", wintypes.DWORD),
        ("__alignment2", wintypes.DWORD),
    ]


# Khai báo đầy đủ argtypes/restypes để chạy đúng trên Python 64-bit
user32.SendInput.argtypes = [wintypes.UINT, ctypes.POINTER(INPUT), ctypes.c_int]
user32.SendInput.restype = wintypes.UINT
user32.GetForegroundWindow.restype = wintypes.HWND
user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
user32.GetWindowTextW.restype = ctypes.c_int
kernel32.VirtualQueryEx.argtypes = [
    wintypes.HANDLE, ctypes.c_void_p, ctypes.POINTER(MEMORY_BASIC_INFORMATION), ctypes.c_size_t
]
kernel32.VirtualQueryEx.restype = ctypes.c_size_t

pm = pymem.Pymem(PROCESS_NAME)

pos_lock = threading.Lock()
macro_lock = threading.Lock()
stop_event = threading.Event()

addr_x = None  # Địa chỉ X trong RAM (Y ở addr_x + 4), tìm được bằng F7
last_x = SCREEN_W // 2
last_y = SCREEN_H // 2
last_update_ts = 0.0


def is_game_active():
    hwnd = user32.GetForegroundWindow()
    if not hwnd:
        return False
    buf = ctypes.create_unicode_buffer(256)
    user32.GetWindowTextW(hwnd, buf, 256)
    return GAME_TITLE_KEYWORD.lower() in buf.value.lower()


def _send_mouse(dx=0, dy=0, flags=MOUSEEVENTF_MOVE):
    inp = INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(dx=dx, dy=dy, mouseData=0, dwFlags=flags, time=0, dwExtraInfo=0))
    user32.SendInput(1, ctypes.byref(inp), ctypes.sizeof(INPUT))


def send_move_diagonal(total_dx, total_dy, max_step=MAX_STEP, step_delay=STEP_DELAY):
    """Di chuyển theo đường thẳng tới (total_dx, total_dy), chia thành các chunk <= max_step.

    Chia đều theo tỉ lệ nên tổng các chunk luôn đúng bằng (total_dx, total_dy),
    không mất phần làm tròn, và mỗi chunk đủ nhỏ để không bị mép màn hình cắt.
    """
    tx = int(round(total_dx))
    ty = int(round(total_dy))
    if tx == 0 and ty == 0:
        return
    steps = max(1, math.ceil(abs(tx) / max_step), math.ceil(abs(ty) / max_step))
    sent_x = 0
    sent_y = 0
    for i in range(1, steps + 1):
        target_x = int(round(tx * i / steps))
        target_y = int(round(ty * i / steps))
        dx = target_x - sent_x
        dy = target_y - sent_y
        _send_mouse(dx, dy, MOUSEEVENTF_MOVE)
        sent_x = target_x
        sent_y = target_y
        if i < steps:
            time.sleep(step_delay)


def send_right_click():
    _send_mouse(0, 0, MOUSEEVENTF_RIGHTDOWN)
    time.sleep(0.02)
    _send_mouse(0, 0, MOUSEEVENTF_RIGHTUP)


# ---------------- Tự quét RAM (F7) ----------------

def iter_readable_regions():
    """Duyệt các vùng nhớ đã commit, đọc được của tiến trình game."""
    mbi = MEMORY_BASIC_INFORMATION()
    address = 0
    max_address = 0x7FFFFFFF0000
    while address < max_address:
        if kernel32.VirtualQueryEx(pm.process_handle, ctypes.c_void_p(address), ctypes.byref(mbi), ctypes.sizeof(mbi)) == 0:
            break
        base = mbi.BaseAddress or 0
        size = mbi.RegionSize
        prot = mbi.Protect & 0xFF
        if (
            mbi.State == MEM_COMMIT
            and not (mbi.Protect & PAGE_GUARD)
            and prot in READABLE_PROTECT
            and prot != PAGE_NOACCESS
        ):
            yield base, size
        next_address = base + size
        if next_address <= address:
            break
        address = next_address


def find_rect_candidates():
    """Tìm mọi vị trí có +8 == SCREEN_W và +12 == SCREEN_H (RECT {x, y, W, H})."""
    marker = struct.pack("<ii", SCREEN_W, SCREEN_H)
    candidates = []
    for base, size in iter_readable_regions():
        try:
            data = pm.read_bytes(base, size)
        except Exception:
            continue
        pos = data.find(marker)
        while pos != -1:
            if pos >= 8 and (base + pos - 8) % 4 == 0:
                candidates.append(base + pos - 8)
            pos = data.find(marker, pos + 1)
    return candidates


def read_xy(addr):
    try:
        return struct.unpack("<ii", pm.read_bytes(addr, 8))
    except Exception:
        return None


def auto_find_addr():
    """F7: Quét RAM tìm RECT {x, y, 1920, 1200} rồi lọc ra ô đổi theo chuột khi lắc chuột."""
    global addr_x, last_x, last_y, last_update_ts
    if not macro_lock.acquire(blocking=False):
        return
    try:
        print("[F7] Dang quet RAM tim cac RECT {%d, %d}..." % (SCREEN_W, SCREEN_H))
        candidates = find_rect_candidates()
        print(f"[F7] Tim thay {len(candidates)} ung vien. Hay LAC CHUOT trong game {SCAN_SECONDS:.0f} giay!")

        seen = {c: set() for c in candidates}
        end = time.perf_counter() + SCAN_SECONDS
        while time.perf_counter() < end:
            for c in candidates:
                xy = read_xy(c)
                if xy is None:
                    continue
                x, y = xy
                if (x != 0 or y != 0) and 0 <= x < SCREEN_W and 0 <= y < SCREEN_H:
                    seen[c].add((x, y))
            time.sleep(SCAN_INTERVAL)

        ranked = sorted(candidates, key=lambda c: len(seen[c]), reverse=True)
        if ranked and len(seen[ranked[0]]) >= 3:
            best = ranked[0]
            addr_x = best
            with pos_lock:
                last_x, last_y = SCREEN_W // 2, SCREEN_H // 2
                last_update_ts = 0.0
            others = [c for c in ranked[1:] if len(seen[c]) >= 3]
            print(f"[F7] THANH CONG! Dia chi chuot: 0x{best:08X} ({len(seen[best])} diem khac nhau)")
            if others:
                print("[F7] Ung vien khac: " + ", ".join(f"0x{c:08X}({len(seen[c])})" for c in others[:5]))
            print("[F7] Bam F8 de xem toa do, F9 de test ve tam, Q de dung hotkey.")
        else:
            print("[F7] Chua thay o nao doi theo chuot. Thu vao game bam F7 va lac chuot manh hon chut.")
    finally:
        macro_lock.release()


# ---------------- Đọc tọa độ từ RAM ----------------

def poll_ram_loop():
    """Đọc addr_x liên tục 2ms/lần, bỏ qua (0,0) để luôn giữ tọa độ chuột thật mới nhất."""
    global last_x, last_y, last_update_ts
    while not stop_event.is_set():
        target_addr = addr_x
        if target_addr is None:
            time.sleep(0.05)
            continue
        try:
            raw = pm.read_bytes(target_addr, 8)
            x, y = struct.unpack("<ii", raw)
            if (x != 0 or y != 0) and 0 <= x < SCREEN_W and 0 <= y < SCREEN_H:
                with pos_lock:
                    if (x, y) != (last_x, last_y):
                        last_x, last_y = x, y
                        last_update_ts = time.perf_counter()
        except Exception:
            time.sleep(0.05)
        time.sleep(0.002)


def get_pos():
    with pos_lock:
        return last_x, last_y, last_update_ts


# ---------------- Hotkeys ----------------

def on_trigger():
    """Q: Lưu vị trí hiện tại -> tới (TARGET_X, TARGET_Y) -> click phải -> đi ngược đúng vector cũ để về vị trí cũ."""
    if not is_game_active():
        return
    if addr_x is None:
        print("[Q] Chua co dia chi RAM. Bam F7 trong game va lac chuot truoc.")
        return
    if not macro_lock.acquire(blocking=False):
        return
    try:
        orig_x, orig_y, _ = get_pos()
        dx = int(round((TARGET_X - orig_x) / GAIN))
        dy = int(round((TARGET_Y - orig_y) / GAIN))

        # 1. Di chuyển tới đích theo đường chéo, chia chunk an toàn
        send_move_diagonal(dx, dy)
        time.sleep(0.025)

        # 2. Click phải (loại unit khỏi group)
        send_right_click()
        time.sleep(0.025)

        # 3. Đi ngược đúng vector (-dx, -dy), cùng cách chia chunk, để về vị trí cũ
        send_move_diagonal(-dx, -dy)

        print(f"[Q] orig=({orig_x},{orig_y}) send=({dx:+d},{dy:+d}) -> ({TARGET_X},{TARGET_Y}) -> back")
    finally:
        macro_lock.release()


def test_center():
    """F9: Di chuyển về tâm (960, 600) bằng send_move_diagonal và đo tỉ lệ thực tế."""
    if not is_game_active() or addr_x is None:
        return
    if not macro_lock.acquire(blocking=False):
        return
    try:
        tx, ty = SCREEN_W // 2, SCREEN_H // 2
        sx, sy, _ = get_pos()
        dx = int(round((tx - sx) / GAIN))
        dy = int(round((ty - sy) / GAIN))

        send_move_diagonal(dx, dy)
        time.sleep(0.06)
        ex, ey, _ = get_pos()

        print(f"[F9] BEFORE=({sx},{sy}) send=({dx:+d},{dy:+d}) -> AFTER=({ex},{ey}) err=({tx - ex:+d},{ty - ey:+d})")
        if dx != 0 and dy != 0:
            ratio_x = (ex - sx) / dx
            ratio_y = (ey - sy) / dy
            print(f"[F9] ratio_x={ratio_x:.3f} ratio_y={ratio_y:.3f} (GAIN hien tai={GAIN})")
    finally:
        macro_lock.release()


def print_pos():
    x, y, _ = get_pos()
    addr_str = f"0x{addr_x:08X}" if addr_x else "CHUA QUET (bam F7)"
    print(f"[F8] Addr={addr_str} | Toa do RAM: ({x}, {y})")


def exit_tool():
    print("[F12] Dang thoat...")
    stop_event.set()


if __name__ == "__main__":
    t = threading.Thread(target=poll_ram_loop, daemon=True)
    t.start()

    keyboard.add_hotkey("f7", lambda: threading.Thread(target=auto_find_addr, daemon=True).start())
    keyboard.add_hotkey("q", on_trigger)
    keyboard.add_hotkey("f8", print_pos)
    keyboard.add_hotkey("f9", test_center)
    keyboard.add_hotkey("f12", exit_tool)

    print(f"Da ket noi {PROCESS_NAME}.")
    print("  F7  : Tu dong quet RAM tim dia chi chuot (vao game bam F7 roi lac chuot 2 giay)")
    print(f"  Q   : Click phai vao ({TARGET_X}, {TARGET_Y}) roi quay lai dung vi tri cu")
    print("  F8  : In dia chi + toa do chuot hien tai")
    print("  F9  : Test dua chuot ve dung tam (960, 600)")
    print("  F12 : Thoat")

    stop_event.wait()
