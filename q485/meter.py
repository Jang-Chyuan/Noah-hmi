"""Q V1.5 input registers, 9600 8N1, default station 1, high word first."""
import math
import struct
import time
from threading import Lock

import serial

BASE = '/dev/serial/by-id/usb-FTDI_USB__-__Serial_Converter_FT8LB8Z8-if'
MASTER, SLAVE = [BASE + i + '-port0' for i in ('00', '03')]
FORMAT = '>4f4I4H'


def frame(data):
    crc = 65535
    for byte in data:
        crc ^= byte
        for _ in range(8):
            crc = (crc >> 1) ^ (0xa001 if crc & 1 else 0)
    return data + crc.to_bytes(2, 'little')


QUERY = frame(bytes.fromhex('01 04 00 64 00 14'))


def split_total(volume):
    return divmod(round(volume * 1000), 1000)


class Meter:
    def __init__(self, station=1):
        self.station = station
        self.lock = Lock()
        self.last = time.monotonic()
        self.forward, self.reverse = 123.456, 1.234
        self.rate, self.ec, self.alarm = 12, 850, 0
        self.muted = False
        self.limit = None

    def motor(self, limit_liters):
        """None stops the motor. The limit is an absolute forward register value."""
        with self.lock:
            self.advance()
            self.limit = limit_liters if limit_liters is not None and round(self.forward * 1000) < limit_liters else None

    @property
    def running(self):
        return self.limit is not None

    def advance(self):
        now = time.monotonic()
        elapsed = now - self.last
        self.last = now
        if not self.running:
            return
        delta = self.rate * elapsed / 3600
        self.forward += max(delta, 0)
        self.reverse += max(-delta, 0)
        if round(self.forward * 1000) >= self.limit:
            self.forward = self.limit / 1000
            self.limit = None

    def set(self, rate, ec, alarm, muted=False):
        with self.lock:
            self.advance()
            self.rate, self.ec, self.alarm, self.muted = rate, ec, alarm, muted

    def reply(self, request):
        if (len(request) != 8 or request[:2] != bytes([self.station, 4])
                or frame(request[:-2]) != request):
            return b''
        start, count = struct.unpack('>HH', request[2:6])
        with self.lock:
            if self.muted:
                return b''
            if not 1 <= count <= 125:
                return frame(bytes([self.station, 132, 3]))
            if start < 100 or start + count > 120:
                return frame(bytes([self.station, 132, 2]))
            self.advance()
            flow = self.rate if self.running else 0.0
            velocity = flow / 3600 / (math.pi * .025**2)
            data = struct.pack(FORMAT, flow, velocity, flow / 35 * 100,
                               self.ec, *split_total(self.forward), *split_total(self.reverse),
                               1, 2, 1, self.alarm)
        offset = (start - 100) * 2
        return frame(bytes([self.station, 4, count * 2]) + data[offset:offset + count * 2])


def decode(raw, station=1):
    if len(raw) != 45:
        raise ValueError(f'回覆逾時或不完整  {len(raw)}/45 B')
    if frame(raw[:-2]) != raw:
        raise ValueError('CRC 錯誤')
    if raw[:3] != bytes([station, 4, 40]):
        raise ValueError('站號、功能碼或長度錯誤')
    q, v, pct, ec, f, ff, r, rf, unit, period, total_unit, alarm = struct.unpack(FORMAT, raw[3:-2])
    if (unit, period, total_unit) != (1, 2, 1) or max(ff, rf) > 999 or not all(
            map(math.isfinite, (q, v, pct, ec))):
        raise ValueError('單位或數值異常')
    return q, v, pct, ec, f + ff / 1000, r + rf / 1000, alarm


def port(path):
    return serial.Serial(path, 9600, timeout=.35, write_timeout=.3, exclusive=True)


def serve(device, meter, stop):
    while not stop.is_set():
        data = device.read(1)
        if not data:
            continue
        request = data + device.read(7)
        target = meter.get(data[0]) if isinstance(meter, dict) else meter
        reply = target.reply(request) if target else None
        if reply:
            time.sleep(.005)
            device.write(reply)


def poll(device, station=1):
    device.reset_input_buffer()
    device.write(frame(bytes([station]) + QUERY[1:6]))
    raw = device.read(45)
    return raw, decode(raw, station)
