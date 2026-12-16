from pathlib import Path
from struct import unpack_from, pack_into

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
]
image = bytearray(Path("raw.exe").read_bytes())
pe = unpack_from("<I", image, 60)[0]
assert image[pe:pe+4] == b"PE\0\0"
optional = pe + 24
section_count, = unpack_from("<H", image, pe+6)
optional_size, = unpack_from("<H", image, pe+20)
for offset in range(optional+optional_size, optional+optional_size+40*section_count, 40):
    if image[offset:offset+8].rstrip(b"\0") == b".qimp":
        size, rva, raw_size, raw = unpack_from("<IIII", image, offset+8)
        break
else:
    raise ValueError("Import storage section not found")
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
Path("Quiznexa-Exam-Browser.exe").write_bytes(image)
