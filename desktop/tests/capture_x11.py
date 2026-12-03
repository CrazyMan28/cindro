"""Capture an X11 drawable without altering its pixels; stdlib + libX11 only."""
import ctypes as c
import struct
import sys
import zlib

class XImage(c.Structure):
    _fields_ = [('width', c.c_int), ('height', c.c_int), ('xoffset', c.c_int), ('format', c.c_int),
                ('data', c.c_void_p), ('byte_order', c.c_int), ('bitmap_unit', c.c_int),
                ('bitmap_bit_order', c.c_int), ('bitmap_pad', c.c_int), ('depth', c.c_int),
                ('bytes_per_line', c.c_int), ('bits_per_pixel', c.c_int), ('red_mask', c.c_ulong),
                ('green_mask', c.c_ulong), ('blue_mask', c.c_ulong), ('obdata', c.c_void_p)]
lib = c.CDLL('libX11.so.6')
lib.XOpenDisplay.argtypes = [c.c_char_p]
lib.XOpenDisplay.restype = c.c_void_p
lib.XDefaultRootWindow.argtypes = [c.c_void_p]
lib.XDefaultRootWindow.restype = c.c_ulong
lib.XGetGeometry.argtypes = [c.c_void_p, c.c_ulong, c.POINTER(c.c_ulong), c.POINTER(c.c_int), c.POINTER(c.c_int), c.POINTER(c.c_uint), c.POINTER(c.c_uint), c.POINTER(c.c_uint), c.POINTER(c.c_uint)]
lib.XGetImage.argtypes = [c.c_void_p, c.c_ulong, c.c_int, c.c_int, c.c_uint, c.c_uint, c.c_ulong, c.c_int]
lib.XGetImage.restype = c.POINTER(XImage)
lib.XDestroyImage.argtypes = [c.POINTER(XImage)]
lib.XCloseDisplay.argtypes = [c.c_void_p]
display = lib.XOpenDisplay(None)
if not display:
    raise RuntimeError('X11 display unavailable')
window = int(sys.argv[2]) if len(sys.argv) > 2 else lib.XDefaultRootWindow(display)
root, x, y = c.c_ulong(), c.c_int(), c.c_int()
width, height, border, depth = c.c_uint(), c.c_uint(), c.c_uint(), c.c_uint()
if not lib.XGetGeometry(display, window, c.byref(root), c.byref(x), c.byref(y), c.byref(width), c.byref(height), c.byref(border), c.byref(depth)):
    raise RuntimeError('X11 drawable unavailable')
handle = lib.XGetImage(display, window, 0, 0, width, height, c.c_ulong(-1), 2)
if not handle:
    raise RuntimeError('X11 image unavailable')
im = handle.contents
raw = c.string_at(im.data, im.bytes_per_line * im.height)
rows = []
bpp = im.bits_per_pixel // 8
for row in range(im.height):
    out = bytearray([0])
    for col in range(im.width):
        start = row * im.bytes_per_line + col * bpp
        pixel = int.from_bytes(raw[start:start+bpp], 'little' if im.byte_order == 0 else 'big')
        for mask in (im.red_mask, im.green_mask, im.blue_mask):
            shift = (mask & -mask).bit_length() - 1
            out.append(((pixel & mask) >> shift) * 255 // (mask >> shift))
    rows.append(out)
def chunk(kind, data):
    return struct.pack('!I', len(data)) + kind + data + struct.pack('!I', zlib.crc32(kind+data))
with open(sys.argv[1], 'wb') as stream:
    stream.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('!2I5B', im.width, im.height, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(b''.join(rows))) + chunk(b'IEND', b''))
lib.XDestroyImage(handle)
lib.XCloseDisplay(display)
print(f'Captured {width.value}x{height.value}')
