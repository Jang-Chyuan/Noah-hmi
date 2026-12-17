"""Unloaded relay bench test. One request holds both active-high outputs."""
import select
import signal
import sys
import time

import gpiod
from gpiod.line import Direction, Value

PINS = {'inbound': 17, 'outbound': 27}
WATCHDOG = 1.8


def control(request, source, reply):
    def drive(directions=()):
        values = {pin: Value.ACTIVE if name in directions else Value.INACTIVE
                  for name, pin in PINS.items()}
        request.set_values(values)
        if request.get_values(list(values)) != list(values.values()):
            raise RuntimeError('GPIO readback mismatch')

    active = None
    deadline = None
    try:
        drive()
        reply('ready')
        while True:
            wait = None if deadline is None else max(0, deadline - time.monotonic())
            readable, _, _ = select.select([source], [], [], wait)
            if not readable or (deadline is not None and time.monotonic() >= deadline):
                raise TimeoutError('GPIO watchdog expired')
            line = source.readline()
            if not line:
                return
            cmd = line.strip()
            if cmd == 'off':
                drive()
                active = deadline = None
            elif cmd in PINS and active is None:
                drive([cmd])
                active = cmd
                deadline = time.monotonic() + WATCHDOG
            elif cmd in ('dual10', 'dual01', 'dual11') and active in (None, 'dual'):
                drive([name for name, bit in zip(PINS, cmd[4:]) if bit == '1'])
                active = 'dual'
                deadline = time.monotonic() + WATCHDOG
            elif cmd == 'hold' and active is not None:
                deadline = time.monotonic() + WATCHDOG
            else:
                raise ValueError('Invalid relay transition')
            reply('ok')
    finally:
        request.set_values({p: Value.INACTIVE for p in PINS.values()})


def terminate(*_):
    raise SystemExit


if __name__ == '__main__':
    signal.signal(signal.SIGTERM, terminate)
    chip, polarity = sys.argv[1:]
    if polarity not in ('true', 'false'):
        raise ValueError('Missing trigger polarity')
    with gpiod.Chip(chip) as dev:
        for pin in PINS.values():
            info = dev.get_line_info(pin)
            if info.name != f'GPIO{pin}' or info.used:
                raise RuntimeError(f'GPIO{pin} unavailable')
    settings = gpiod.LineSettings(direction=Direction.OUTPUT, active_low=polarity == 'true',
                                 output_value=Value.INACTIVE)
    with gpiod.request_lines(chip, consumer='naoh-relay-test',
                             config={tuple(PINS.values()): settings}) as lines:
        control(lines, sys.stdin, lambda text: print(text, flush=True))
