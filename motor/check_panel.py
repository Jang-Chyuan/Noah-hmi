"""Exercise the Tk UI using the no-GPIO worker only."""
from time import monotonic, sleep
import tkinter as tk
from panel import Panel

def wait(check, seconds=4):
    end = monotonic() + seconds
    while monotonic() < end:
        root.update()
        if check():
            return
        sleep(.02)
    raise AssertionError(panel.status['text'])

if __name__ == '__main__':
    root = tk.Tk()
    panel = Panel(root, demo=True)
    try:
        wait(lambda: root.winfo_ismapped())
        root.update()
        assert panel.stop_button.winfo_height() > 30
        for pin in (17, 27):
            b = panel.buttons[pin]
            wait(lambda: str(panel.arm_button['state']) == 'normal')
            panel.arm_button.invoke()
            wait(lambda: panel.armed)
            b.event_generate('<ButtonPress-1>', x=25, y=25)
            wait(lambda: f'GPIO{pin} 輸出開啟' in panel.status['text'])
            if pin == 17:
                b.event_generate('<ButtonRelease-1>', x=25, y=25)
            else:
                sleep(.65)
            wait(lambda: '兩路輸出已關閉' in panel.status['text'])
            assert panel.held is None and not panel.armed
        print('PASS demo, both buttons, release, stalled UI watchdog')
    finally:
        panel.close()
