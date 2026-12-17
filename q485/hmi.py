from uuid import uuid4
import json
import os
from pathlib import Path
import time
import tkinter as tk
from queue import SimpleQueue
from threading import Event, Thread

import serial

from meter import MASTER, SLAVE, Meter, poll, port, serve

BG, PANEL, INK, DIM, GREEN, RED = '#0a1726', '#15293f', '#eff6ff', '#a2bbd1', '#4ee2bf', '#ff957e'
ALARMS = ['系統', '空管', '上限', '下限']
stop, messages, meter = Event(), SimpleQueue(), Meter()


snapshot = Path(f'/run/user/{os.getuid()}/noah-q485.json')


panel_id = uuid4().hex
command_path = snapshot.with_name('noah-q485-motor.json')


# The Q wire protocol uses cubic metres/hour. The operator works in L/min.
MAX_LPM = 583.333


def lpm(value):
    return value * 1000 / 60


def wire_rate(value):
    if abs(value) == MAX_LPM:
        return 35 if value > 0 else -35
    return value * 60 / 1000


local = [(False, 12, 850), (False, 8, 850)]
remote = [False, False]
dual_messages = SimpleQueue()
extra = [Meter(2), Meter(3)]
for item in extra:
    item.forward = 0
# One-time handover of local simulator counters. Never restore a relay command.
if __name__ == '__main__' and 'Q485_LOCAL_HANDOVER' in os.environ:
    handover = Path(os.environ['Q485_LOCAL_HANDOVER'])
    if handover.exists():
        previous = json.loads(handover.read_text())
        handover.unlink()
        for i, reading in enumerate(previous):
            extra[i].forward = reading['liters'] / 1000
            local[i] = (reading['local'], reading.get('setting', round(reading['flow'], 1)), reading['ec'])

dual_path = snapshot.with_name('noah-dual.json')


def poll_dual(master):
    token, runs = None, [None, None]
    try:
        cmd = json.loads(dual_path.read_text())
        if cmd['panel'] == panel_id and 0 <= time.time()*1000 - cmd['ts'] <= 1500:
            token, runs = cmd['token'], cmd['runs']
    except (OSError, ValueError, KeyError, TypeError):
        pass
    sources = []
    for i, (item, run) in enumerate(zip(extra, runs, strict=True)):
        remote[i] = bool(run)
        on, rate, ec = local[i]
        item.set(rate, ec, 0)
        if run:
            local[i] = (False, rate, ec)
            item.motor(run['limit'])
        else:
            item.motor(10**12 if on else None)
        sources.append(on and not run)
    readings = []
    for i, item in enumerate(extra):
        time.sleep(.006)
        _, values = poll(master, item.station)
        if values[6]:
            raise ValueError('雙向站號警報')
        readings.append(dict(flow=values[0], liters=round(values[4]*1000), local=sources[i],
                             speed=values[1], percent=values[2], ec=values[3]))
    dual_messages.put(readings)
    return dict(token=token, readings=readings)


def sync_motor():
    try:
        cmd = json.loads(command_path.read_text())
        age = time.time_ns() // 1_000_000 - cmd['ts']
        if (cmd['panel'] == panel_id and 0 <= age <= 1500
                and isinstance(cmd['limit'], int) and cmd['limit'] > 0):
            meter.motor(cmd['limit'])
            return
    except (OSError, ValueError, KeyError, TypeError):
        pass
    meter.motor(None)


def share(values, dual=None):
    # Publish only the master's decoded reply, never the simulator's setpoints.
    data = {'ts': time.time_ns() // 1_000_000, 'panel': panel_id, 'motor': meter.running, 'dual': dual, 'rate': meter.rate}
    if values is not None:
        data.update(flow=values[0], forwardLiters=round(values[4] * 1000), ec=values[3])
    pending = snapshot.with_suffix('.tmp')
    pending.write_text(json.dumps(data), encoding='utf8')
    pending.replace(snapshot)


def stop_local():
    for i, item in enumerate(extra):
        local[i] = (False, *local[i][1:])
        remote[i] = False
        item.motor(None)
    dual_messages.put(None)


def communication():
    while not stop.is_set():
        try:
            with port(SLAVE) as slave, port(MASTER) as master:
                slave.reset_input_buffer()
                done = Event()

                def respond():
                    try:
                        serve(slave, {1: meter, 2: extra[0], 3: extra[1]}, done)
                    except OSError:
                        done.set()

                thread = Thread(target=respond)
                thread.start()
                try:
                    while not stop.is_set() and not done.is_set():
                        start = time.monotonic()
                        try:
                            sync_motor()
                            raw, values = poll(master)
                            messages.put((values, f'{len(raw)} B    CRC OK    {(time.monotonic()-start)*1000:.0f} ms'))
                        except ValueError as error:
                            meter.motor(None)
                            values = None
                            messages.put((None, str(error)))
                        try:
                            share(values, poll_dual(master))
                        except ValueError:
                            stop_local()
                            share(values)
                        stop.wait(max(.1, .5 - (time.monotonic() - start)))
                finally:
                    meter.motor(None)
                    stop_local()
                    done.set()
                    thread.join()
                    snapshot.unlink(missing_ok=True)
        except (OSError, serial.SerialException) as error:
            messages.put((None, f'無法開啟或讀寫序列埠  ({error.errno})'))
            stop.wait(1)


root = tk.Tk()
root.title('Q 系列流量計  •  RS485 測試')
root.configure(bg=BG)
root.geometry(f'{min(930,root.winfo_screenwidth())}x{min(530,root.winfo_screenheight())}')
root.option_add('*Font', 'Sans 11')


def label(parent, text, size=11, color=INK, bold=False):
    return tk.Label(parent, text=text, bg=parent['bg'], fg=color, anchor='w',
                    font=('Sans', size, 'bold' if bold else 'normal'))


nav = tk.Frame(root, bg=BG)
nav.pack(fill='x', padx=9, pady=4)
single_page = tk.Frame(root, bg=BG)
dual_page = tk.Frame(root, bg=BG)


def row():
    block = tk.Frame(single_page, bg=BG)
    block.pack(fill='x', padx=15, pady=4)
    return block


header = row()
label(header, 'Q 系列   /   RS485 實測', 16, INK, True).pack(side='left')
status = label(header, '等待通訊', 12, DIM, True)
status.pack(side='right')
line = row()
label(line, 'PORT 1   主站讀值     •     ID 01    /    9600 8N1    /    FC 04    /    100–119', 10, DIM).pack(side='left')
counts = label(line, '', 10, DIM)
counts.pack(side='right')
grid = tk.Frame(single_page, bg=BG)
grid.pack(fill='both', expand=True, padx=11)
grid.columnconfigure((0, 1, 2), weight=1, uniform='c')
grid.rowconfigure((0, 1), weight=1)
fields = []
for i, title in enumerate(['瞬時流量    L/min', '瞬時流速    m/s', '流量百分比    %',
                           '導電率    µS/cm', '正向累積    L', '反向累積    L']):
    card = tk.Frame(grid, bg=PANEL, padx=13)
    card.grid(row=i//3, column=i%3, sticky='nsew', padx=4, pady=4)
    label(card, title, 11, DIM).pack(anchor='w', expand=True)
    number = label(card, '—', 23, GREEN if not i else INK, True)
    number.pack(anchor='w', expand=True)
    fields.append(number)
line = row()
alarm = label(line, '警報狀態未知', 12, DIM, True)
alarm.pack(side='left')
net = label(line, '', 12)
net.pack(side='right')

bar = row()
label(bar, 'PORT 4   單向 ID 01', 12, INK, True).pack(side='left')
motor_label = label(bar, '●  馬達停止', 12, DIM, True)
motor_label.pack(side='left', padx=18)
label(bar, '雙向請選上方雙路模擬', 10, DIM).pack(side='right')
controls = row()
if __name__ == '__main__' and 'Q485_INITIAL_LITERS' in os.environ:
    meter.forward = int(os.environ['Q485_INITIAL_LITERS']) / 1000
    meter.rate = float(os.environ.get('Q485_INITIAL_RATE', '12'))
    meter.ec = float(os.environ.get('Q485_INITIAL_EC', '850'))
rate, ec = tk.DoubleVar(value=lpm(meter.rate)), tk.DoubleVar(value=meter.ec)
flags = [tk.BooleanVar() for _ in ALARMS]
muted = tk.BooleanVar()


def apply(*_):
    mask = sum(1 << i for i, flag in enumerate(flags) if flag.get())
    meter.set(wire_rate(rate.get()), ec.get(), mask, muted.get())


for name, var, lo, hi, step in [('設定流量 L/min', rate, -MAX_LPM, MAX_LPM, .001), ('導電率 µS/cm', ec, 0, 2500, 10)]:
    label(controls, name, 10, DIM).pack(side='left')
    tk.Scale(controls, variable=var, from_=lo, to=hi, resolution=step, orient='horizontal',
             bg=BG, fg=INK, troughcolor=PANEL, highlightthickness=0, activebackground=GREEN,
             sliderlength=26, command=apply).pack(side='left', expand=True, fill='x', padx=8)

buttons = row()
for name, var in zip(ALARMS + ['暫停回覆'], flags + [muted]):
    tk.Checkbutton(buttons, text=name, variable=var, indicatoron=False, selectcolor='#963b31',
                   fg=INK, bg=PANEL, activebackground='#375675', activeforeground=INK,
                   bd=0, pady=8, command=apply).pack(side='left', expand=True, fill='x', padx=3)


def reset():
    rate.set(200)
    ec.set(850)
    for var in flags + [muted]:
        var.set(False)
    apply()


tk.Button(buttons, text='恢復預設', command=reset, bg=GREEN, fg=BG, bd=0, pady=8).pack(side='left', expand=True, fill='x', padx=3)
success = errors = 0


def switch(dual):
    for page in (single_page, dual_page):
        page.pack_forget()
    (dual_page if dual else single_page).pack(fill='both', expand=True)
    for i, button in enumerate(tabs):
        button.config(bg='#21566a' if i == int(dual) else PANEL)


def set_local(i, enabled):
    # Only the serial thread updates the two meters. No GPIO commands here.
    if not enabled or not remote[i]:
        local[i] = (enabled, wire_rate(rates[i].get()), conductivity[i].get())


def render_dual(readings):
    for i, (title, flow, total, metrics, start_btn, stop_btn) in enumerate(cards):
        r = readings[i] if readings else None
        color = GREEN if i == 0 else '#77ceff'
        title.config(text='HMI 聯動中' if remote[i] else '獨立模擬中' if local[i][0] else '待機',
                     fg=color if remote[i] or local[i][0] else DIM)
        start_btn.config(state='disabled' if remote[i] or local[i][0] or not r else 'normal')
        stop_btn.config(state='normal' if local[i][0] else 'disabled')
        flow.config(text=f"{lpm(r['flow']):.3f} L/min" if r else '—')
        total.config(text=f"{r['liters']:,} L" if r else '—')
        metrics.config(text=(f"{r['speed']:.3f} m/s   ·   {r['percent']:.1f}%   ·   {r['ec']:.0f} µS/cm"
                             if r else '等待 PORT 1 回覆'))
    link.config(text='雙站 45 B  /  CRC OK' if readings else '雙站等待回覆', fg=GREEN if readings else RED)


tabs = []
for i, text in enumerate(('單向測試   ID 01', '雙路模擬   ID 02 ＋ 03')):
    button = tk.Button(nav, text=text, fg=INK, bd=0, pady=6, command=lambda i=i: switch(i))
    button.pack(side='left', expand=True, fill='x', padx=2)
    tabs.append(button)
top = tk.Frame(dual_page, bg=BG)
top.pack(fill='x', padx=14, pady=6)
label(top, 'PORT 1 主站  →  PORT 4 模擬站    /    9600 8N1    FC04', 11, INK, True).pack(side='left')
link = label(top, '', 11, GREEN, True)
link.pack(side='right')
bottom = tk.Frame(dual_page, bg=BG)
bottom.pack(side='bottom', fill='x', padx=14, pady=6)
label(bottom, '流量由此設定。獨立模擬無 GPIO，聯動請從 HMI 停機。', 10, DIM).pack(side='left')
tk.Button(bottom, text='停止兩路獨立模擬', bg='#913b42', fg=INK, bd=0, pady=6,
          command=lambda: (set_local(0, False), set_local(1, False))).pack(side='right')
cards, rates, conductivity = [], [], []
for i, name in enumerate(('ID 02    進料', 'ID 03    卸料')):
    color = GREEN if i == 0 else '#77ceff'
    card = tk.Frame(dual_page, bg=PANEL, padx=12, pady=7)
    card.pack(side='left', expand=True, fill='both', padx=7)
    title = tk.Frame(card, bg=PANEL)
    title.pack(fill='x')
    label(title, name, 14, color, True).pack(side='left')
    source = label(title, '', 11, DIM)
    source.pack(side='right')
    action = tk.Frame(card, bg=PANEL)
    action.pack(side='bottom', fill='x', pady=4)
    buttons_local = []
    for enabled, text, bg in [(True, '啟動模擬', '#176455'), (False, '停止模擬', '#913b42')]:
        b = tk.Button(action, text=text, bg=bg, fg=INK, disabledforeground='#9da9b5', bd=0, pady=8,
                      command=lambda i=i, enabled=enabled: set_local(i, enabled))
        b.pack(side='left', expand=True, fill='x', padx=3)
        buttons_local.append(b)
    fields_local = []
    for text in ('瞬時流量', '正向累積'):
        line = tk.Frame(card, bg=PANEL)
        line.pack(fill='x', expand=True)
        label(line, text, 11, DIM).pack(side='left')
        field = label(line, '—', 17, INK, True)
        field.pack(side='right')
        fields_local.append(field)
    info = label(card, '', 11, color)
    info.pack(expand=True)
    cards.append((source, *fields_local, info, *buttons_local))
    rates.append(tk.DoubleVar(value=lpm(local[i][1])))
    conductivity.append(tk.DoubleVar(value=local[i][2]))
    for text, var, high, step in [('流量 L/min', rates[i], MAX_LPM, .001), ('導電率 µS/cm', conductivity[i], 2500, 10)]:
        line = tk.Frame(card, bg=PANEL)
        line.pack(fill='x', expand=True)
        label(line, text, 10, DIM).pack(side='left')
        tk.Scale(line, variable=var, from_=0, to=high, resolution=step, orient='horizontal',
                 bg=PANEL, fg=INK, troughcolor=BG, highlightthickness=0, activebackground=color,
                 command=lambda _, i=i: set_local(i, local[i][0])).pack(side='left', fill='x', expand=True)
render_dual(None)
switch(True)


def refresh():
    global success, errors
    while not dual_messages.empty():
        render_dual(dual_messages.get())
    while not messages.empty():
        values, detail = messages.get()
        if values:
            success += 1
            status.config(text='●  已連線     ' + detail, fg=GREEN)
            for field, value in zip(fields[:4], (lpm(values[0]), *values[1:4])):
                field.config(text=f'{value:.3f}')
            for field, volume in zip(fields[4:], values[4:6]):
                field.config(text=f'{volume*1000:,.0f}')
            active = [name for i, name in enumerate(ALARMS) if values[6] & (1 << i)]
            alarm.config(text='警報   ' + ('  /  '.join(active) or '正常'), fg=RED if active else GREEN)
            net.config(text=f'淨累積    {(values[4]-values[5])*1000:,.0f} L')
        else:
            errors += 1
            for field in fields:
                field.config(text='—')
            status.config(text='●  ' + detail, fg=RED)
            net.config(text='')
            alarm.config(text='警報狀態未知', fg=DIM)
        counts.config(text=f'成功  {success}     失敗  {errors}')
    motor_label.config(text='●  馬達運轉中' if meter.running else '●  馬達停止',
                       fg=GREEN if meter.running else DIM)
    root.after(60, refresh)


if __name__ == '__main__':
    worker = Thread(target=communication)
    worker.start()
    try:
        refresh()
        root.mainloop()
    finally:
        stop.set()
        worker.join()
