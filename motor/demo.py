"""Desktop panel. Demo and unloaded relay test use distinct local sockets."""
import json
import os
import socket
import time
import tkinter as tk

PATH = f'/run/user/{os.getuid()}/noah-motor-demo.sock'
BG, CARD, WHITE, DIM, GREEN, WARN = '#0c1825', '#20364a', '#f3f8fc', '#b7cfdf', '#5ce1bb', '#ffc477'
NAMES = {'inbound': 'Q1  進料', 'outbound': 'Q2  卸料'}


class Demo:
    def __init__(self, root, relay_test=False):
        self.relay_test = relay_test
        self.path = PATH.replace('-demo.sock', '-relay.sock') if relay_test else PATH
        self.root = root
        self.conn = self.held = None
        self.state = {}
        self.notice = ''
        self.armed = self.retry = self.last = self.until = self.cool = 0
        root.title('NaOH  |  RS485  •  實體繼電器空載測試' if relay_test else 'NaOH  |  馬達演練  •  RS485')
        root.configure(bg=BG, padx=14, pady=9)
        root.geometry('660x412')
        root.minsize(580, 390)

        def label(title, size, color):
            widget = tk.Label(root, text=title, font=('Sans', size), bg=BG, fg=color)
            widget.pack(anchor='w', pady=2)
            return widget

        if relay_test:
            label('實體繼電器   /   GPIO17、27   •   模擬流量，禁接馬達', 15, WARN)
        else:
            label('馬達演練    /    RS485    •    無 GPIO 輸出', 16, GREEN)
        self.status = label('連線中…', 13, WHITE)
        self.metrics = label('', 12, DIM)
        self.progress = label('', 11, DIM)
        self.arm_button = tk.Button(root, text='允許單次點動', command=self.arm, bg=CARD, fg=WHITE,
                                    relief='flat', font=('Sans', 12), pady=6)
        self.arm_button.pack(fill='x', pady=4)
        row = tk.Frame(root, bg=BG)
        row.pack(fill='both', expand=True)
        self.buttons = {}
        for direction, title in NAMES.items():
            b = tk.Label(row, text=title, bg=CARD, fg=WHITE, font=('Sans', 15, 'bold'))
            b.pack(side='left', expand=True, fill='both', padx=3)
            b.bind('<ButtonPress-1>', lambda e, d=direction: self.press(d))
            b.bind('<Leave>', lambda e: self.release())
            self.buttons[direction] = b
        self.stop_button = tk.Button(root, text='兩路停止  /  實體繼電器' if relay_test else '停止演練  /  點動與網頁批次', command=self.stop,
                                     bg='#ab3039', fg=WHITE, font=('Sans', 15, 'bold'), relief='flat', pady=8)
        self.stop_button.pack(fill='x', pady=6)
        label('點動按住運轉，放開即停，最長 5 秒。網頁批次依目標量停止。', 10, DIM)
        root.bind_all('<ButtonRelease-1>', lambda e: self.release())
        root.bind('<FocusOut>', lambda e: self.release() if e.widget is root else None)
        root.bind('<Unmap>', lambda e: self.release() if e.widget is root else None)
        root.bind('<Escape>', lambda e: self.stop())
        root.protocol('WM_DELETE_WINDOW', self.close)
        self.tick()

    def clear(self):
        if self.held:
            self.buttons[self.held].grab_release()
            self.cool = time.monotonic() + 2
        self.held = None
        self.armed = 0

    def disconnect(self):
        self.clear()
        if self.conn:
            self.conn.close()
        self.conn = None
        self.state = {}
        self.retry = time.monotonic() + 1

    def send(self, action, direction=None):
        if not self.conn:
            return
        msg = dict(relayTest=self.relay_test, action=action, direction=direction, ts=time.time_ns() // 1000000)
        try:
            self.conn.sendall((json.dumps(msg) + '\n').encode())
        except OSError:
            self.disconnect()

    def arm(self):
        if self.state.get('meterOk') and not self.state['pump'] and time.monotonic() >= self.cool:
            self.armed = time.monotonic() + 15
            self.notice = ''
            self.render()

    def press(self, direction):
        now = time.monotonic()
        if self.held or self.armed <= now or self.state.get('pump'):
            return
        self.armed = 0
        self.held = direction
        self.buttons[direction].grab_set()
        self.until = now + 5
        self.last_hold = now
        self.send('start', direction)

    def release(self):
        if self.held:
            self.send('release')
        self.clear()

    def stop(self):
        self.clear()
        self.send('stop')

    def receive(self, msg):
        if 'error' in msg:
            self.clear()
            self.notice = msg['error']
            return
        if (not msg.get('linked') or bool(msg.get('relayTest')) != self.relay_test
                or msg.get('simulation') == self.relay_test):
            raise ValueError('mode')
        if not msg['gpioOk'] or not msg['meterOk'] or (self.state.get('pump') and not msg['pump']):
            self.clear()
        if msg['pump']:
            self.armed = 0
            self.notice = ''
        self.state = msg
        self.last = time.monotonic()

    def render(self):
        s = self.state
        now = time.monotonic()
        batch = s.get('batch') or {}
        active = batch.get('direction') if s.get('pump') else None
        ok = s.get('meterOk') and s.get('gpioOk')
        armed = self.armed > now
        if not s:
            title = '等待輸送系統連線  ·  請啟動 RS485 聯動'
        elif not s.get('gpioOk'):
            title = 'GPIO 離線，輸出未知'
        elif not ok:
            title = '流量計斷訊  ·  禁止點動'
        elif active:
            title = NAMES[active] + ('  ·  點動中' if batch['jog'] else '  ·  網頁批次運轉中')
        elif armed:
            title = '請按住進料或卸料  ·  15 秒內有效'
        else:
            title = self.notice or 'RS485 已連線  ·  兩路停止'
        self.status.config(text=title, fg=GREEN if active else WHITE if ok else WARN)
        self.metrics.config(text=(f"流量  {s['flow']:.2f} L/min     正向  {s['total']:.0f} L     導電率  {s['conductivity']:.0f} µS/cm"
                                  if ok else '流量  —      正向累積  —      導電率  —'))
        detail = '請在網頁設定目標量，或在此點動。'
        if batch:
            goal = '' if batch['jog'] else f" / {batch['target']:.0f}"
            status = {'fault': '異常停止', 'complete': '達標停止', 'stopped': '手動停止', 'running': '運轉中'}
            detail = f"{NAMES[batch['direction']]}    本次  {batch['liters']:.0f}{goal} L    {status[batch['status']]}"
        self.progress.config(text=detail)
        allow = ok and not active and not self.held and not armed and now >= self.cool
        dual = s.get('dual') or {}
        if dual.get('busy'):
            armed = allow = False
            self.armed = 0
            self.status.config(text='雙向輸送  ·  請在雙向頁操作')
            self.metrics.config(text='      '.join(f"{name} {lane['flow']:.2f} L/min" for name, lane in zip(NAMES.values(),dual['lanes'])))
            self.progress.config(text='單向點動已鎖定')
        self.arm_button.config(state='normal' if allow else 'disabled')
        for d, b in self.buttons.items():
            if dual.get('busy'):
                active = d if dual['lanes'][list(NAMES).index(d)]['running'] else None
            b.config(bg='#176455' if active == d or armed else CARD,
                     fg=WHITE if active == d or armed else DIM,
                     text=NAMES[d] + (('\n輸出開啟' if self.relay_test else '\n運轉中') if active == d else '\n按住點動' if armed else '\n停止' if ok else '\n—'))

    def tick(self):
        now = time.monotonic()
        try:
            if not self.conn and now >= self.retry:
                self.conn = socket.socket(socket.AF_UNIX)
                self.conn.setblocking(False)
                self.conn.connect(self.path)
                self.buffer = b''
                self.last = now
            if self.conn:
                while True:
                    try:
                        chunk = self.conn.recv(8192)
                    except BlockingIOError:
                        break
                    if not chunk:
                        raise EOFError
                    self.buffer += chunk
                    while b'\n' in self.buffer:
                        data, self.buffer = self.buffer.split(b'\n', 1)
                        self.receive(json.loads(data))
                if now - self.last > 2.5:
                    self.disconnect()
        except (OSError, EOFError, ValueError):
            self.disconnect()
        if self.held:
            if now >= self.until or now - self.last_hold > .3:
                self.release()
            elif now - self.last_hold >= .1:
                self.last_hold = now
                self.send('hold')
        self.render()
        self.root.after(40, self.tick)

    def close(self):
        self.disconnect()
        self.root.destroy()
