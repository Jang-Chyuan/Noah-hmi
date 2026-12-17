import time
from threading import Event, Thread

from meter import MASTER, SLAVE, QUERY, Meter, decode, frame, poll, port, serve


def check(condition):
    if not condition:
        raise AssertionError('驗證失敗')


meter = Meter()
meter.motor(200000)
check(QUERY.hex() == '010400640014b1da')
check(not meter.reply(QUERY[:-1] + b'\x00'))
check(meter.reply(frame(bytes.fromhex('010400770001'))) == frame(bytes.fromhex('0104020000')))
check(meter.reply(frame(bytes.fromhex('010400780001'))) == frame(bytes.fromhex('018402')))
try:
    decode(meter.reply(QUERY)[:-2] + b'\x00\x00')
except ValueError:
    pass
else:
    raise AssertionError('CRC')
stop = Event()
with port(SLAVE) as slave, port(MASTER) as master:
    slave.reset_input_buffer()
    worker = Thread(target=serve, args=(slave, meter, stop))
    worker.start()
    try:
        print('TX', QUERY.hex(' '))
        for q, alarm in [(12, 0), (35, 4), (-18, 8), (0, 3), (15, 0)]:
            meter.set(q, 850 + alarm, alarm)
            for i in range(5):
                time.sleep(.12)
                raw, values = poll(master)
                check(values[0] == q and values[-1] == alarm and values[3] == 850 + alarm)
                check(abs(values[1] - q / 3600 / (3.14159265 * .025**2)) < .00001)
                check(abs(values[2] - q / 35 * 100) < .00001)
                if not i:
                    first = values[4:6]
                    print('RX', raw.hex(' '), values)
            f, r = values[4:6]
            check((f > first[0]) == (q > 0) and (r > first[1]) == (q < 0))
        meter.set(0, 0, 0, True)
        master.write(QUERY)
        check(master.read(45) == b'')
        meter.set(12, 850, 0)
        check(poll(master)[1][0] == 12)
        print('PASS 25 reads, slave silence, recovery')
    finally:
        stop.set()
        worker.join()
