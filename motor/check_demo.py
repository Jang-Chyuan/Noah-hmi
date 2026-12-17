"""Exercise both desktop and web control against a running q485 loopback."""
import getpass
import http.cookiejar
import json
import urllib.request
import urllib.error
from time import sleep, monotonic
import tkinter as tk
from demo import Demo

base = 'http://127.0.0.1:3000'
client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))


def request(path, **body):
    req = urllib.request.Request(base + '/api/' + path, json.dumps(body).encode() if body else None,
                                 {'Origin': base, 'Content-Type': 'application/json'})
    with client.open(req, timeout=3) as response:
        return json.loads(response.read() or b'null')


def wait(check, limit=7):
    end = monotonic() + limit
    while monotonic() < end:
        root.update()
        if check(d.state):
            return d.state
        sleep(.015)
    raise AssertionError((d.state, d.status['text']))


def press(direction):
    wait(lambda s: str(d.arm_button['state']) == 'normal')
    d.arm_button.invoke()
    d.buttons[direction].event_generate('<ButtonPress-1>', x=20, y=20)
    state = wait(lambda s: s.get('pump') and s.get('motor') and s.get('flow'))
    assert state['batch']['direction'] == direction and state['batch']['jog']
    print(direction, d.status['text'], d.metrics['text'])


def idle(s):
    return s.get('meterOk') and not s['pump'] and not s['motor'] and s['flow'] == 0


if __name__ == '__main__':
    request('login', username='admin', password=getpass.getpass())
    assert request('settings')['mode'] == 'q485' and request('state')['pump'] is False
    root = tk.Tk()
    d = Demo(root)
    try:
        first = wait(idle)['total']
        press('inbound')
        try:
            request('control', action='start', target=10, direction='outbound')
            raise AssertionError('concurrent start')
        except urllib.error.HTTPError as exc:
            assert exc.code == 409
        d.buttons['inbound'].event_generate('<ButtonRelease-1>', x=20, y=20)
        wait(idle)
        press('outbound')
        request('control', action='stop')
        wait(idle)
        request('control', action='start', target=500, direction='inbound')
        wait(lambda s: s['pump'] and s.get('motor') and not s['batch']['jog'])
        print(d.status['text'])
        d.stop_button.invoke()
        baseline = wait(idle)['total']
        request('control', action='start', target=6, direction='outbound')
        wait(lambda s: s['pump'] and s['batch']['direction'] == 'outbound')
        final = wait(lambda s: idle(s) and s['batch']['status'] == 'complete')
        assert final['total'] == baseline + 6
        print(d.progress['text'])
        press('inbound')
        sleep(.8)
        wait(idle)
        press('outbound')
        d.disconnect()
        sleep(.3)
        wait(idle)
        press('inbound')
        wait(idle)
        print('PASS both directions, interlock, release, web stop, desktop stop, target, timeout, disconnect, 5s limit',first, d.state['total'])
        request('control', action='reset', direction='inbound')
    finally:
        d.close()
        request('logout', logout=True)
