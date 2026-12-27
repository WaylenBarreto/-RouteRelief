import unittest
from backend.app import Scenario, simulate

class Demo(unittest.TestCase):
    def test_bridge(self):
        r=simulate(Scenario(bridge=True))
        self.assertEqual([r[k]["served"] for k in ("baseline","disrupted","recovered")],[18,12,18])
        self.assertEqual(r["recovered"]["shuttles"],("BD",))
    def test_combined(self):
        r=simulate(Scenario(bridge=True,bus=True,flood=True))
        self.assertIsNone(r["disrupted"]["trips"]["A"]["hospital"])
        self.assertEqual(r["recovered"]["served"],15)
    def test_cap(self):
        r=simulate(Scenario(bridge=True,fleet=0))
        self.assertEqual(r["disrupted"],r["recovered"])
    def test_no_waste(self):
        self.assertEqual(simulate(Scenario())["recovered"]["shuttles"],())
