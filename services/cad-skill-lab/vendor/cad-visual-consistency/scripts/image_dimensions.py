#!/usr/bin/env python3
"""Read PNG/JPEG dimensions from the actual local file.

Checks PNG chunk framing/CRC and JPEG marker framing through an end marker.
This is NOT full image decoding, pixel-content validation, or visual QA.
Other formats are deliberately unsupported; convert only with authorization.
"""
import struct
import zlib
from pathlib import Path


class ImageFormatError(ValueError):
    pass


def _png(data):
    offset, dimensions, seen_idat = 8, None, False
    while offset < len(data):
        if offset + 12 > len(data):
            raise ImageFormatError('Truncated PNG chunk')
        length, kind = struct.unpack('>I4s', data[offset:offset + 8])
        end = offset + 12 + length
        if end > len(data):
            raise ImageFormatError('Truncated PNG chunk payload/CRC')
        body = data[offset + 8:offset + 8 + length]
        crc = struct.unpack('>I', data[end - 4:end])[0]
        if zlib.crc32(kind + body) & 0xffffffff != crc:
            raise ImageFormatError('PNG chunk CRC mismatch')
        if dimensions is None and kind != b'IHDR':
            raise ImageFormatError('PNG must begin with IHDR')
        if kind == b'IHDR':
            if dimensions is not None or length != 13:
                raise ImageFormatError('Invalid or duplicate PNG IHDR')
            w, h, depth, color, compression, filtering, interlace = struct.unpack('>IIBBBBB', body)
            depths = {0: (1, 2, 4, 8, 16), 2: (8, 16), 3: (1, 2, 4, 8), 4: (8, 16), 6: (8, 16)}
            if not (0 < w < 2**31 and 0 < h < 2**31 and depth in depths.get(color, ())
                    and compression == filtering == 0 and interlace in (0, 1)):
                raise ImageFormatError('Invalid PNG IHDR values')
            dimensions = (w, h)
        elif kind == b'IDAT':
            seen_idat = seen_idat or length > 0
        elif kind == b'IEND':
            if length or not seen_idat or end != len(data):
                raise ImageFormatError('Invalid PNG ending or missing image data')
            return dimensions
        offset = end
    raise ImageFormatError('Truncated PNG: missing IEND')


def _jpeg(data):
    offset, dimensions, seen_scan, in_scan = 2, None, False, False
    sof = {0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf}
    while offset < len(data):
        if in_scan:
            offset = data.find(b'\xff', offset)
            if offset < 0:
                break
        elif data[offset] != 0xff:
            raise ImageFormatError('Invalid JPEG marker framing')
        while offset < len(data) and data[offset] == 0xff:
            offset += 1
        if offset >= len(data):
            break
        marker = data[offset]
        offset += 1
        if in_scan and (marker == 0x00 or 0xd0 <= marker <= 0xd7):
            continue
        in_scan = False
        if marker == 0xd9:
            if dimensions is None or not seen_scan or offset != len(data):
                raise ImageFormatError('Invalid JPEG ending or missing image scan')
            return dimensions
        if marker in (0x00, 0xd8) or 0xd0 <= marker <= 0xd7:
            raise ImageFormatError('Unexpected JPEG standalone marker')
        if marker == 0x01:
            continue
        if offset + 2 > len(data):
            break
        length = struct.unpack('>H', data[offset:offset + 2])[0]
        if length < 2 or offset + length > len(data):
            raise ImageFormatError('Truncated/invalid JPEG segment')
        body = data[offset + 2:offset + length]
        if marker in sof:
            if len(body) < 6 or len(body) != 6 + 3 * body[5]:
                raise ImageFormatError('Invalid JPEG frame header')
            h, w = struct.unpack('>HH', body[1:5])
            if not w or not h or not body[5]:
                raise ImageFormatError('Invalid JPEG dimensions/components')
            if dimensions is not None and dimensions != (w, h):
                raise ImageFormatError('Conflicting JPEG frame dimensions')
            dimensions = (w, h)
        if marker == 0xda:
            if not body or len(body) != 1 + 2 * body[0] + 3 or not body[0] or dimensions is None:
                raise ImageFormatError('Invalid JPEG scan header')
            seen_scan = in_scan = True
        offset += length
    raise ImageFormatError('Truncated JPEG: missing EOI')


def read_dimensions(path):
    data = Path(path).read_bytes()
    if data.startswith(b'\x89PNG\r\n\x1a\n'):
        return _png(data)
    if data.startswith(b'\xff\xd8'):
        return _jpeg(data)
    raise ImageFormatError('Unsupported image format: only structurally framed PNG/JPEG supported')
