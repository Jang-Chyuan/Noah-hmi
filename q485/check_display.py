import time
from threading import Thread
import hmi as app

worker = Thread(target=app.communication)
worker.start()
app.refresh()


def wait_for(test):
    end = time.monotonic() + 5
    while time.monotonic() < end:
        app.root.update()
        if test():
            return
        time.sleep(.02)
    raise RuntimeError(app.status['text'])


try:
    app.root.geometry('800x480')
    wait_for(lambda: app.success >= 3)
    assert app.fields[0]['text'] == '0.000'
    assert app.buttons.winfo_y() + app.buttons.winfo_reqheight() <= 480
    print(app.status['text'], [field['text'] for field in app.fields])
    app.rate.set(-10)
    app.flags[1].set(True)
    app.apply()
    wait_for(lambda: app.fields[0]['text'] == '0.000' and '空管' in app.alarm['text'])
    app.muted.set(True)
    app.apply()
    wait_for(lambda: app.errors and all(f['text'] == '—' for f in app.fields))
    app.reset()
    wait_for(lambda: app.fields[0]['text'] == '0.000' and '正常' in app.alarm['text'])
    print('PASS HMI 800x480, idle interlock, alarm, timeout, recovery')
finally:
    app.stop.set()
    worker.join()
    app.root.destroy()
