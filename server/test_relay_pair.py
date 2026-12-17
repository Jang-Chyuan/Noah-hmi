"""No GPIO is requested. Check the paired-output protocol over a local pipe."""
import os
import unittest
from unittest.mock import patch
from gpiod.line import Value
from relay_pair import control


class Pair(unittest.TestCase):
    def set_values(self, levels):
        self.assertEqual(set(levels), {17, 27})
        self.values = levels
        active = [p for p, value in levels.items() if value == Value.ACTIVE]
        self.assertLessEqual(len(active), 2 if self.dual else 1)
        self.history.append(active)

    def get_values(self, pins):
        return [self.values[p] for p in pins]

    def feed(self, commands):
        self.history = []
        r, w = os.pipe()
        with os.fdopen(r) as source, os.fdopen(w, 'w') as dest:
            def respond(_):
                if commands:
                    dest.write(commands.pop(0) + '\n')
                    dest.flush()
                elif not self.stall:
                    dest.close()
            control(self, source, respond)

    def setUp(self):
        self.stall = self.dual = False

    def test_dual(self):
        self.dual = True
        self.feed(['dual10','dual11','hold','dual01','off'])
        self.assertEqual(self.history, [[], [17], [17,27], [27], [], []])

    def test_single_cannot_switch_to_dual(self):
        with self.assertRaises(ValueError):
            self.feed(['inbound','dual11'])
        self.assertEqual(self.history, [[], [17], []])

    def test_directions(self):
        self.feed(['inbound', 'hold', 'off', 'outbound'])
        self.assertEqual(self.history, [[], [17], [], [27], []])

    def test_interlock(self):
        with self.assertRaises(ValueError):
            self.feed(['outbound', 'inbound'])
        self.assertEqual(self.history, [[], [27], []])

    @patch('relay_pair.WATCHDOG', .05)
    def test_timeout(self):
        self.stall = True
        with self.assertRaises(TimeoutError):
            self.feed(['inbound'])
        self.assertEqual(self.history, [[], [17], []])

    def test_no_implicit_resume(self):
        with self.assertRaises(ValueError):
            self.feed(['inbound', 'off', 'hold'])
        self.assertEqual(self.history, [[], [17], [], []])


if __name__ == '__main__':
    unittest.main()
