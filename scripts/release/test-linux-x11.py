"""Query the direct X children of a specific Electron window without xwininfo."""
from ctypes import CDLL, POINTER, byref, c_char_p, c_int, c_uint, c_ulong, c_void_p
import json
import sys

x = CDLL("libX11.so.6")
x.XOpenDisplay.argtypes = [c_char_p]
x.XOpenDisplay.restype = c_void_p
display = c_void_p(x.XOpenDisplay(None))
if not display:
    raise SystemExit("Cannot connect to X11")
root, parent, count = c_ulong(), c_ulong(), c_uint()
children = POINTER(c_ulong)()
wid = c_ulong(int(sys.argv[1]))
if not x.XQueryTree(display, wid, byref(root), byref(parent), byref(children), byref(count)):
    raise SystemExit("Cannot query parent")


def geometry(window):
    left, top = c_int(), c_int()
    width, height, border, depth = c_uint(), c_uint(), c_uint(), c_uint()
    if not x.XGetGeometry(display, window, byref(root), byref(left), byref(top),
                          byref(width), byref(height), byref(border), byref(depth)):
        raise SystemExit("Cannot query geometry")
    return [width.value, height.value]


def pattern_fraction():
    # Sample the parent INCLUDING its children. A hidden mpv window can still
    # have correct geometry and decoded frames behind an opaque Chromium child.
    width, height = geometry(wid)
    x.XGetImage.restype = c_void_p
    image = c_void_p(x.XGetImage(display, wid, 0, 0, width, height, c_ulong(-1), 2))
    if not image:
        return 0
    colorful = 0
    try:
        for row in range(1, 16):
            for col in range(1, 32):
                pixel = x.XGetPixel(image, width * col // 32, height * row // 16)
                rgb = [(pixel >> shift) & 255 for shift in (0, 8, 16)]
                colorful += max(rgb) - min(rgb) > 120
    finally:
        x.XDestroyImage(image)
    return colorful / (15 * 31)


print(json.dumps(dict(size=geometry(wid), pattern=pattern_fraction() if 'picture' in sys.argv else None, children={
    child: geometry(c_ulong(child)) for child in children[:count.value]
})))
x.XCloseDisplay(display)
