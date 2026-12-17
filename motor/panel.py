"""Local, one-shot hold-to-run panel for commissioning."""
import argparse
import multiprocessing as mp
import signal
import tkinter as tk
from time import monotonic
from tkinter import messagebox
from drive import PINS, MAX_RUN, COOLDOWN, worker

BG, CARD, WHITE, DIM, GREEN, WARN = '#0c1825', '#20364a', '#f3f8fc', '#b7cfdf', '#5ce1bb', '#ffc477'


class Panel:
    def __init__(self, root, demo):
        self.root, self.demo = root, demo
        self.process = self.pipe = self.held = None
        self.ready = self.armed = self.pending = False
        self.unlock = 0
        self.last_hold = 0
        root.title('NaOH  |  雙馬達手動測試' + ('  •  演練' if demo else ''))
        root.configure(bg=BG, padx=18, pady=12)
        root.geometry('720x428')
        root.minsize(640, 390)
        def label(text, size=12, color=DIM):
            item = tk.Label(root, text=text, fg=color, bg=BG, font=('Sans', size))
            item.pack(anchor='w', pady=3)
            return item
        label('演練模式   /   不使用 GPIO' if demo else '實體馬達   /   手動點動', 18, GREEN if demo else WARN)
        label('網頁停止鍵只控制模擬器。此處無達標停機，僅顯示輸出命令。')
        self.status = label('未啟用 GPIO', 14, WHITE)
        self.arm_button = tk.Button(root, text='允許單次點動', font=('Sans', 13), command=self.arm,
                                    bg=CARD, fg=WHITE, relief='flat', pady=7)
        self.arm_button.pack(fill='x', pady=5)
        row = tk.Frame(root, bg=BG)
        row.pack(fill='both', expand=True)
        self.buttons = {}
        for pin, name in zip(PINS, ['Q1   進料', 'Q2   卸料']):
            b = tk.Label(row, text=f'{name}    GPIO{pin}\n按住運轉', font=('Sans', 16, 'bold'),
                         fg=DIM, bg=CARD, padx=10, pady=8)
            b.pack(side='left', fill='both', expand=True, padx=3)
            b.bind('<ButtonPress-1>', lambda e, p=pin: self.press(p))
            b.bind('<Leave>', lambda e: self.release())
            self.buttons[pin] = b
        self.stop_button = tk.Button(root, text='全部停止', command=self.stop, font=('Sans', 18, 'bold'),
                                     bg='#ae2732', fg=WHITE, activebackground='#82202b', relief='flat', pady=8)
        self.stop_button.pack(fill='x', pady=7)
        self.stop_button.bind('<ButtonPress-1>', lambda e: self.stop())
        label('放開即停  ·  單次最長 5 秒  ·  Esc 停止  ·  現場須有獨立急停', 11)
        root.bind_all('<ButtonRelease-1>', lambda e: self.release())
        root.bind('<Escape>', lambda e: self.stop())
        root.bind('<FocusOut>', self.focus_out)
        root.bind('<Unmap>', lambda e: self.stop() if e.widget is root else None)
        root.protocol('WM_DELETE_WINDOW', self.close)
        self.tick()

    def focus_out(self, event):
        if event.widget is self.root and (self.held or self.armed or self.pending):
            self.stop()

    def arm(self):
        if self.held or self.armed or self.pending or monotonic() < self.unlock:
            return
        if not self.demo and not messagebox.askyesno(
                '實體輸出確認', '將啟用 GPIO17、GPIO27，高電位吸合。\n'
                '請確認觸發極性、硬體互鎖、急停及現場試車條件。\n'
                '模擬流量不會保護馬達或防止溢流。\n\n允許下一次按住點動？',
                parent=self.root, default='no'):
            return
        self.arm_button.config(state='disabled')
        if not self.pipe:
            self.pending = True
            context = mp.get_context('spawn')
            self.pipe, child = context.Pipe()
            self.process = context.Process(target=worker, args=(child, self.demo))
            self.process.start()
            child.close()
            self.status.config(text='正在檢查輸出…')
        else:
            self.enable()

    def enable(self):
        self.armed = True
        self.expires = monotonic() + 15
        self.status.config(text='已允許單次點動  ·  請於 15 秒內按住一個方向', fg=WARN)
        for b in self.buttons.values():
            b.config(bg='#175c53', fg=WHITE)

    def send(self, action, pin=None):
        try:
            self.pipe.send((action, pin, monotonic()))
        except (OSError, ValueError):
            self.fault('控制程序中斷')

    def press(self, pin):
        if self.held:
            self.stop()
        elif self.armed and self.ready and monotonic() < self.expires:
            self.armed = False
            self.buttons[pin].grab_set()
            self.held = pin
            self.started = self.last_hold = monotonic()
            self.send('start', pin)

    def release(self):
        if self.held:
            self.stop()

    def clear(self):
        if self.held:
            self.buttons[self.held].grab_release()
        self.armed = False
        self.held = None
        for b in self.buttons.values():
            b.config(bg=CARD, fg=DIM)

    def stop(self):
        self.pending = False
        self.clear()
        if self.ready:
            self.unlock = float("inf")
            self.status.config(text='正在要求兩路停止…', fg=WARN)
            self.send('stop')

    def fault(self, reason):
        self.clear()
        self.ready = False
        if self.pipe:
            self.pipe.close()
            self.pipe = None
        self.arm_button.config(state='disabled')
        self.status.config(text='輸出未知，請現場確認  ·  ' + str(reason)[:38], fg=WARN)

    def tick(self):
        try:
            while self.pipe and self.pipe.poll():
                msg, value = self.pipe.recv()
                if msg == 'ready':
                    self.ready = True
                    if self.pending:
                        self.pending = False
                        self.enable()
                    else:
                        self.stop()
                elif msg == 'on' and self.held == value:
                    self.buttons[value].config(bg='#9c551c', fg=WHITE)
                    self.status.config(text=f'GPIO{value} 輸出開啟  ·  放開即停', fg=WARN)
                elif msg in ('off', 'timeout', 'rejected'):
                    self.clear()
                    self.unlock = monotonic() + COOLDOWN
                    self.status.config(text='兩路輸出已關閉  ·  再次點動須重新允許', fg=GREEN)
                elif msg == 'error':
                    self.fault(value)
        except (EOFError, OSError):
            self.fault('控制程序中斷')
        now = monotonic()
        if self.held:
            if now - self.started >= MAX_RUN or now - self.last_hold > .3:
                self.stop()
            elif now - self.last_hold >= .1:
                self.last_hold = now
                self.send('hold', self.held)
        elif self.armed and now >= self.expires:
            self.stop()
        elif self.ready and not self.armed and now >= self.unlock:
            self.arm_button.config(state='normal')
        self.root.after(30, self.tick)

    def close(self):
        self.ready = False
        if self.pipe:
            self.pipe.close()
            self.pipe = None
        if self.process:
            self.process.join(timeout=1)
        self.root.destroy()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--relay-test', action='store_true', help='Control unloaded relays through the RS485 service')
    modes.add_argument('--demo', action='store_true', help='Disable GPIO access')
    args = parser.parse_args()
    root = tk.Tk()
    if args.demo or args.relay_test:
        from demo import Demo
        panel = Demo(root, args.relay_test)
    else:
        panel = Panel(root, False)
    signal.signal(signal.SIGTERM, lambda *_: root.after_idle(panel.close))
    root.mainloop()
