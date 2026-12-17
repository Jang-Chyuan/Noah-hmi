"""Two mutually exclusive active-high outputs. No network or simulated meter inputs."""
import signal
from time import monotonic

PINS = (17, 27)
CHIP = '/dev/gpiochip0'
MAX_RUN = 5.0
WATCHDOG = 0.45
COOLDOWN = 2.0


class Drive:
    def __init__(self, write):
        self.write = write
        self.pin = None
        self.ready_at = self.deadline = self.started = 0
        self.write(None)

    def stop(self, now):
        if self.pin is not None:
            self.write(None)
            self.ready_at = now + COOLDOWN
            self.pin = None

    def update(self, now, command=None):
        if self.pin is not None and now >= self.deadline:
            self.stop(now)
            return 'timeout'
        if command is None:
            return None
        action, pin, sent = command
        if action == 'stop':
            self.stop(now)
            return 'off'
        if pin not in PINS or not 0 <= now - sent < WATCHDOG:
            self.stop(now)
            return 'rejected'
        if action == 'start' and self.pin is None and now >= self.ready_at:
            self.write(pin)
            self.pin = pin
            self.started = sent
        elif action != 'hold' or self.pin != pin:
            self.stop(now)
            return 'rejected'
        self.deadline = min(sent + WATCHDOG, self.started + MAX_RUN)
        return 'on' if action == 'start' else None


def control(pipe, write):
    drive = Drive(write)
    try:
        pipe.send(('ready', None))
        while True:
            cmd = pipe.recv() if pipe.poll(.025) else None
            result = drive.update(monotonic(), cmd)
            if result:
                pipe.send((result, drive.pin))
    finally:
        write(None)


def terminate(*_):
    raise SystemExit


def worker(pipe, demo):
    signal.signal(signal.SIGTERM, terminate)
    try:
        if demo:
            control(pipe, lambda pin: None)
            return
        import gpiod
        from gpiod.line import Direction, Value
        with gpiod.Chip(CHIP) as chip:
            for pin in PINS:
                info = chip.get_line_info(pin)
                if info.name != f'GPIO{pin}' or info.used or info.direction != Direction.INPUT:
                    raise RuntimeError(f'GPIO{pin} 被占用或腳位設定不符')
        settings = gpiod.LineSettings(direction=Direction.OUTPUT, active_low=False,
                                     output_value=Value.INACTIVE)
        with gpiod.request_lines(CHIP, consumer='naoh-manual',
                                 config={PINS: settings}) as lines:
            def write(pin):
                lines.set_values({p: Value.ACTIVE if p == pin else Value.INACTIVE for p in PINS})
            control(pipe, write)
    except EOFError:
        pass
    except Exception as exc:
        try:
            pipe.send(('error', str(exc)))
        except OSError:
            pass
    finally:
        pipe.close()
