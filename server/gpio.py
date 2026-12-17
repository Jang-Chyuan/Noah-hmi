"""Hold one GPIO output for the lifetime of the Node controller."""
import sys
import gpiod
from gpiod.line import Direction, Value

chip, line, active_low = sys.argv[1:]
offset = int(line)
settings = gpiod.LineSettings(
    direction=Direction.OUTPUT,
    active_low=active_low == "true",
    output_value=Value.INACTIVE,
)
with gpiod.request_lines(chip, consumer="water-hmi", config={offset: settings}) as request:
    try:
        print("ready", flush=True)
        for command in sys.stdin:
            enabled = command.strip() == "on"
            request.set_value(offset, Value.ACTIVE if enabled else Value.INACTIVE)
            print("ok", flush=True)
    finally:
        request.set_value(offset, Value.INACTIVE)
