"""Manual integration test. Close the left window before running this script."""
import getpass
import http.cookiejar
import json
import time
import urllib.request
from threading import Thread

import hmi

base = 'http://127.0.0.1:3000'
client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))


def request(path, body=None):
    req = urllib.request.Request(base + '/api/' + path,
                                 json.dumps(body).encode() if body is not None else None,
                                 {'Origin': base, 'Content-Type': 'application/json'})
    with client.open(req, timeout=3) as response:
        return json.loads(response.read() or b'null')


def wait_for(test):
    deadline = time.monotonic() + 6
    while time.monotonic() < deadline:
        hmi.root.update()
        state = request('state')
        if test(state):
            return state
        time.sleep(.05)
    raise RuntimeError((hmi.status['text'], state))


def compare(rate, ec, running=True):
    flow = rate if running else 0
    hmi.rate.set(rate)
    hmi.ec.set(ec)
    hmi.apply()
    def matches(s):
        return (s['meterOk'] and abs(s['flow'] - flow) < .001 and s['pump'] == running and s['motor'] == running and s['conductivity'] == ec
                and hmi.fields[0]['text'] == f'{flow:.3f}'
                and hmi.fields[3]['text'] == f'{ec:.3f}'
                and hmi.fields[4]['text'] == f"{s['total']:,}")
    state = wait_for(matches)
    print('MATCH setting/actual', rate, flow, ec, state['total'], hmi.status['text'])
    return state['total']


if __name__ == '__main__':
    request('login', dict(username='admin', password=getpass.getpass()))
    worker = Thread(target=hmi.communication)
    try:
        if request('settings')['mode'] != 'q485' or request('state')['pump'] is not False:
            raise RuntimeError('需使用 RS485 聯動模式，且無批次運轉中')
        worker.start()
        hmi.refresh()
        first = compare(583.333, 850, False)
        time.sleep(1.1)
        assert compare(400, 1200, False) == first
        request('control', dict(action='start', target=15))
        compare(400, 1200)
        final = wait_for(lambda s: s['batch']['status'] == 'complete' and not s['pump'])
        assert final['flow'] == 0 and final['total'] == first + 15 and final['batch']['liters'] == 15
        time.sleep(1.1)
        assert compare(583.333, 850, False) == first + 15
        assert all(hmi.fields[i]['text'] == '0.000' for i in range(3))
        assert '馬達停止' in hmi.motor_label['text']
        request('control', dict(action='start', target=100))
        compare(583.333, 850)
        assert '馬達運轉中' in hmi.motor_label['text']
        manual = request('control', dict(action='stop'))
        assert manual['flow'] == 0 and manual['batch']['liters'] == manual['total'] - final['total']
        time.sleep(1.1)
        assert compare(-150, 700, False) == manual['total']
        resumed = request('control', dict(action='resume', target=100))
        assert resumed['batch']['liters'] == manual['batch']['liters']
        assert resumed['batch']['target'] == 100
        assert compare(-150, 700) == manual['total']
        hmi.muted.set(True)
        hmi.apply()
        wait_for(lambda s: not s['meterOk'] and s['total'] is None and s['flow'] is None
                 and hmi.fields[0]['text'] == '—')
        hmi.reset()
        assert compare(200, 850, False) == manual['total']
        assert request('state')['batch']['status'] == 'fault'
        request('control', dict(action='reset'))
        print('PASS idle, target stop, manual stop, reverse, timeout, recovery')
    finally:
        hmi.stop.set()
        if worker.is_alive():
            worker.join()
        hmi.root.destroy()
        request('logout', {})
