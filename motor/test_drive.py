import unittest
from unittest.mock import MagicMock, patch
import gpiod
from gpiod.line import Direction, Value
from drive import Drive, worker, PINS, CHIP


class Tests(unittest.TestCase):
    def setUp(self):
        self.outputs = []
        self.d = Drive(self.outputs.append)

    def test_interlock_and_restart(self):
        self.d.update(1, ('start', 17, 1))
        self.d.update(1.1, ('start', 27, 1.1))
        self.d.update(1.2, ('start', 27, 1.2))
        self.d.update(3.2, ('start', 27, 3.2))
        self.d.update(3.3, ('stop', None, 3.3))
        self.assertEqual(self.outputs, [None, 17, None, 27, None])

    def test_deadman(self):
        self.d.update(1, ('start', 27, 1))
        self.assertEqual(self.d.update(1.46), 'timeout')
        self.d.update(4, ('hold', 27, 4))
        self.assertEqual(self.outputs, [None, 27, None])

    def test_cap(self):
        self.d.update(0, ('start', 17, 0))
        for i in range(1, 50):
            self.d.update(i/10, ('hold', 17, i/10))
        self.assertEqual(self.d.pin, 17)
        self.assertEqual(self.d.update(5), 'timeout')
        self.assertIsNone(self.d.pin)

    def test_bad_requests(self):
        for cmd in [('start', 12, 2), ('start', 17, 1), ('hold', 17, 2), ('other', 17, 2)]:
            self.assertEqual(self.d.update(2, cmd), 'rejected')
        self.assertEqual(self.outputs, [None])

    @patch('drive.signal.signal')
    @patch('gpiod.Chip')
    @patch('gpiod.request_lines')
    @patch('drive.monotonic', return_value=1)
    def test_gpio_backend_and_disconnect(self, clock, request, chip, signal):
        info = chip.return_value.__enter__.return_value.get_line_info
        def line(p):
            result = MagicMock(used=False, direction=Direction.INPUT)
            result.name = f'GPIO{p}'
            return result
        info.side_effect = line
        for pin in PINS:
            pipe = MagicMock()
            pipe.recv.side_effect = [('start', pin, 1), EOFError()]
            worker(pipe, False)
            self.assertEqual(request.call_args.args[0], CHIP)
            settings = request.call_args.kwargs['config'][PINS]
            self.assertFalse(settings.active_low)
            self.assertEqual(settings.output_value, Value.INACTIVE)
            calls = request.return_value.__enter__.return_value.set_values.call_args_list
            self.assertEqual([[p for p, v in c.args[0].items() if v == Value.ACTIVE] for c in calls],
                             [[], [pin], []])
            request.reset_mock()
        info.side_effect = lambda p: MagicMock(used=True)
        worker(MagicMock(), False)
        request.assert_not_called()


if __name__ == '__main__':
    unittest.main()
