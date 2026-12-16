from pathlib import Path
from struct import pack, unpack_from, pack_into
from PIL import Image, ImageDraw

bindings = [
    ("kernel32", "CreateToolhelp32Snapshot"), ("kernel32", "Process32FirstW"),
    ("kernel32", "Process32NextW"), ("kernel32", "ProcessIdToSessionId"),
    ("kernel32", "GetCurrentProcessId"), ("kernel32", "CloseHandle"),
    ("kernel32", "GetEnvironmentVariableW"), ("kernel32", "GetFileAttributesW"),
    ("user32", "EnumWindows"), ("user32", "IsWindowVisible"),
    ("user32", "GetWindowTextLengthW"), ("user32", "GetWindowThreadProcessId"),
    ("user32", "MessageBoxW"), ("kernel32", "CreateProcessW"),
    ("kernel32", "ExitProcess"), ("dwmapi", "DwmGetWindowAttribute"),
    ("user32", "GetClassNameW"), ("kernel32", "GetLastError"),
    ("user32", "GetSystemMetrics"),
    ("kernel32", "GetModuleHandleW"),
    ("user32", "RegisterClassW"),
    ("user32", "CreateWindowExW"),
    ("user32", "DefWindowProcW"),
    ("user32", "ShowWindow"),
    ("user32", "GetMessageW"),
    ("user32", "PostQuitMessage"),
    ("user32", "DestroyWindow"),
    ("user32", "SetTimer"),
    ("user32", "BeginPaint"),
    ("user32", "FillRect"),
    ("gdi32", "CreateSolidBrush"),
    ("gdi32", "DeleteObject"),
    ("gdi32", "SelectObject"),
    ("gdi32", "SetTextColor"),
    ("gdi32", "SetBkMode"),
    ("user32", "DrawTextW"),
    ("user32", "InvalidateRect"),
    ("user32", "SetWindowTextW"),
    ("user32", "EnableWindow"),
    ("kernel32", "GetModuleFileNameW"),
    ("kernel32", "CreateDirectoryW"),
    ("kernel32", "CopyFileW"),
    ("ole32", "CoInitializeEx"),
    ("ole32", "CoCreateInstance"),
    ("ole32", "CoTaskMemFree"),
    ("shell32", "SHGetKnownFolderPath"),
    ("ole32", "CoUninitialize"),
    ("kernel32", "GetCommandLineW"),
    ("kernel32", "Sleep"),
    ("gdi32", "CreateFontW"),
    ("user32", "EndPaint"),
    ("user32", "KillTimer"),
    ("user32", "LoadCursorW"),
    ("user32", "LoadIconW"),
    ("user32", "SendMessageW"),
    ("user32", "TranslateMessage"),
    ("user32", "DispatchMessageW"),
]
image = bytearray(Path("raw.exe").read_bytes())
pe = unpack_from("<I", image, 60)[0]
assert image[pe:pe+4] == b"PE\0\0"
optional = pe + 24
section_count, = unpack_from("<H", image, pe+6)
optional_size, = unpack_from("<H", image, pe+20)
sections = {}
for offset in range(optional+optional_size, optional+optional_size+40*section_count, 40):
    name = bytes(image[offset:offset+8]).rstrip(b"\0")
    sections[name] = unpack_from("<IIII", image, offset+8)
size, rva, raw_size, raw = sections[b".qimp"]
descriptor_offset = len(bindings)*16
descriptor_size = (len(bindings)+1)*20
cursor = descriptor_offset + descriptor_size
for index, (dll, function) in enumerate(bindings):
    dll_data = (dll + ".dll").encode("ascii") + b"\0"
    dll_offset = cursor
    image[raw+cursor:raw+cursor+len(dll_data)] = dll_data
    cursor = (cursor+len(dll_data)+1) & ~1
    name_data = b"\0\0" + function.encode("ascii") + b"\0"
    name_offset = cursor
    image[raw+cursor:raw+cursor+len(name_data)] = name_data
    cursor = (cursor+len(name_data)+7) & ~7
    pack_into("<Q", image, raw+cursor, rva+name_offset)
    pack_into("<Q", image, raw+index*16, rva+name_offset)
    pack_into("<IIIII", image, raw+descriptor_offset+20*index,
              rva+cursor, 0, 0, rva+dll_offset, rva+16*index)
    cursor += 16
assert cursor <= min(size, raw_size)
pack_into("<II", image, optional+120, rva+descriptor_offset, descriptor_size)
pack_into("<II", image, optional+208, rva, descriptor_offset)
pack_into("<I", image, optional+64, 0)
# Build icon (RT_ICON) and its group (RT_GROUP_ICON) into the PE resources.
icon = Image.new("RGBA", (32, 32))
canvas = ImageDraw.Draw(icon)
canvas.rounded_rectangle((1, 1, 30, 30), radius=7, fill="#3453e1")
canvas.ellipse((7, 6, 23, 22), outline="white", width=3)
canvas.line((19, 18, 26, 25), fill="#a6f0df", width=3)
pixels = bytes(channel for y in range(31, -1, -1) for x in range(32)
               for channel in (lambda rgba: (rgba[2], rgba[1], rgba[0], rgba[3]))(icon.getpixel((x,y))))
dib = pack("<IIIHHIIIIII", 40, 32, 64, 1, 32, 0, len(pixels), 0, 0, 0, 0) + pixels + bytes(128)
group = pack("<HHHBBBBHHIH", 0, 1, 1, 32, 32, 0, 0, 1, 32, len(dib), 1)
resource_size, resource_rva, resource_raw_size, resource_raw = sections[b".qres"]
resources = bytearray(160 + len(dib) + len(group))
def directory(offset, entries):
    pack_into("<HH", resources, offset+12, 0, len(entries))
    for index, (key, destination) in enumerate(entries):
        pack_into("<II", resources, offset+16+8*index, key, destination)
directory(0, [(3, 0x80000020), (14, 0x80000038)])
directory(32, [(1, 0x80000050)])
directory(56, [(1, 0x80000068)])
directory(80, [(1033, 128)])
directory(104, [(1033, 144)])
pack_into("<IIII", resources, 128, resource_rva+160, len(dib), 0, 0)
pack_into("<IIII", resources, 144, resource_rva+160+len(dib), len(group), 0, 0)
resources[160:160+len(dib)] = dib
resources[160+len(dib):] = group
assert len(resources) <= min(resource_size, resource_raw_size)
image[resource_raw:resource_raw+len(resources)] = resources
pack_into("<II", image, optional+128, resource_rva, len(resources))
Path("Quiznexa-Exam-Browser-Setup.exe").write_bytes(image)
