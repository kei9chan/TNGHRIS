"""Synthetic footage and branch delivery checks; never contacts a real exit."""

import importlib.util
from pathlib import Path
import tempfile
import unittest
import urllib.error
from uuid import uuid4
from datetime import datetime
import numpy as np
import cv2
import onnx
from onnx import helper as h, TensorProto as T, numpy_helper as nh

path = Path(__file__).resolve().parents[1] / "public/disposal-connector/connector.py"
spec = importlib.util.spec_from_file_location("branch_connector", path)
c = importlib.util.module_from_spec(spec)
spec.loader.exec_module(c)


def test_model(out):
    # Test-only network: separated RGB synthetic bags; a grayscale person cannot activate a bag channel.
    # ReLU(color - mean of the other channels), then image moments give each colored object's centre.
    nodes = []
    init = []

    def ar(name, a):
        init.append(nh.from_array(np.array(a, dtype=np.float32), name))
        return name

    filt = np.full((3, 3, 1, 1), -0.5, np.float32)
    for i in range(3):
        filt[i, i] = 1
    ar("w", filt)
    ar("noise_floor", [0.15])
    nodes.extend(
        [
            h.make_node("Conv", ["input", "w"], ["ch"], kernel_shape=[1, 1]),
            h.make_node("Sub", ["ch", "noise_floor"], ["clean"]),
            h.make_node("Relu", ["clean"], ["fg"]),
        ]
    )
    x, y = np.meshgrid(np.linspace(0, 1, 64, dtype="f"), np.linspace(0, 1, 64, dtype="f"))
    ar("xs", x.reshape(1, 1, 64, 64))
    ar("ys", y.reshape(1, 1, 64, 64))
    ar("eps", [0.00001])
    ar("width", [0.055])
    ar("height", [0.055])
    ar("gain", [200.0])
    ar("zero", [0.0])

    def op(kind, ins, name, **kw):
        nodes.append(h.make_node(kind, ins, [name], **kw))

    op("GlobalAveragePool", ["fg"], "mass")
    op("Add", ["mass", "eps"], "den")
    for field, grid in [("x", "xs"), ("y", "ys")]:
        op("Mul", ["fg", grid], field + "m")
        op("GlobalAveragePool", [field + "m"], field + "sum")
        op("Div", [field + "sum", "den"], field)
    op("Sub", ["x", "width"], "x1")
    op("Sub", ["y", "height"], "y1")
    op("Add", ["x", "width"], "x2")
    op("Add", ["y", "height"], "y2")
    op("Mul", ["mass", "gain"], "mass2")
    op("Clip", ["mass2"], "conf", min=0.0, max=1.0)
    op("Mul", ["mass", "zero"], "cls")
    op("Concat", ["x1", "y1", "x2", "y2", "conf", "cls"], "concat", axis=3)
    init.append(nh.from_array(np.array([3, 6], dtype=np.int64), "shape"))
    op("Reshape", ["concat", "shape"], "output")
    graph = h.make_graph(
        nodes,
        "TEST only RGB bags",
        [h.make_tensor_value_info("input", T.FLOAT, [1, 3, 64, 64])],
        [h.make_tensor_value_info("output", T.FLOAT, [3, 6])],
        init,
    )
    m = h.make_model(graph, opset_imports=[h.make_opsetid("", 10)])
    m.ir_version = 7
    onnx.save(m, out)


class ConnectorTest(unittest.TestCase):
    def setUp(self):
        self.cfg = {
            "line": [[0.05, 0.55], [0.95, 0.55]],
            "outward_side": 1,
            "maximum_step": 0.15,
            "model_size": 64,
            "bag_class": 0,
            "confidence": 0.5,
        }

    def test_decoded_video(self):
        with tempfile.TemporaryDirectory() as tmp:
            model = Path(tmp) / "synthetic.onnx"
            test_model(model)
            self.cfg["model_file"] = str(model)
            d = c.Detector(self.cfg)
            for count, brightness, direction in [
                (3, 254, 1),
                (1, 170, 1),
                (0, 230, 1),
                (2, 240, -1),
            ]:
                output = Path(tmp) / "TEST.avi"
                v = cv2.VideoWriter(str(output), cv2.VideoWriter_fourcc(*"MJPG"), 12, (64, 64))
                for frame in range(17):
                    img = np.full((64, 64, 3), 45, np.uint8)
                    y = 13 + frame * 2 if direction == 1 else 47 - frame * 2
                    cv2.rectangle(img, (3, y - 3), (8, y + 3), (160, 160, 160), -1)
                    for i, color in enumerate(
                        [(0, 0, brightness), (0, brightness, 0), (brightness, 0, 0)][:count]
                    ):
                        x = 16 + i * 16
                        cv2.rectangle(img, (x - 3, y - 3), (x + 3, y + 3), color, -1)
                    v.write(img)
                v.release()
                cap = cv2.VideoCapture(str(output))
                gate = c.Gate(self.cfg)
                events = []
                i = 0
                while True:
                    ok, img = cap.read()
                    if not ok:
                        break
                    boxes, weak = d.detect(img, gate)
                    events += gate.update(boxes, 100 + i / 12, weak)
                    i += 1
                cap.release()
                self.assertEqual(i, 17)
                self.assertEqual(
                    sum(n for q, n in events if q == "clear"),
                    count if direction == 1 else 0,
                    events,
                )

    def test_flags_and_inspection(self):
        gate = c.Gate(self.cfg)

        def box(x, y):
            return (x - 0.05, y - 0.05, x + 0.05, y + 0.05)

        self.assertFalse(gate.update([box(0.4, 0.2)], 5))
        self.assertFalse(gate.update([box(0.42, 0.22)], 5.1))
        gate = c.Gate(self.cfg)
        self.assertIn(("overlap", None), gate.update([box(0.5, 0.55), box(0.51, 0.55)], 10))
        self.assertIn(("direction", None), c.Gate(self.cfg).update([box(0.5, 0.55)], 5))
        self.assertIn(("unclear", None), c.Gate(self.cfg).update([], 5, True))

    def test_store_forward_and_coverage(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "outbox"
            q = c.Spool(path)
            entry = {"event_id": str(uuid4()), "stream": "test", "captured": "2026-12-01T12:00:00Z"}
            q.add(entry)
            q.db.close()
            q = c.Spool(path)

            class Endpoint:
                def __init__(self):
                    self.items = []

                def post(self, d):
                    self.items.append(d)
                    if len(self.items) == 1:
                        raise OSError("lost receipt")
                    return {"accepted": d["event_id"]}

            b = Endpoint()
            with self.assertRaises(OSError):
                q.send_one(b)
            self.assertTrue(q.send_one(b))
            self.assertFalse(q.send_one(b))
            self.assertEqual(b.items, [entry, entry])
            q.db.close()
        spans = []
        a = c.Coverage(lambda *v: spans.append(v))
        a.interval(10, 11, "clear")
        a.interval(11, 13, "offline")
        a.interval(16, 17, "clear")
        a.flush()
        self.assertEqual(spans, [(10, 11, "clear"), (11, 13, "offline"), (16, 17, "clear")])
        for time, hours, expected in [
            ("2026-12-02T01:15:00+08:00", ("18:00:00", "04:00:00"), True),
            ("2026-12-02T08:00:00+08:00", ("18:00:00", "04:00:00"), False),
        ]:
            self.assertEqual(
                c.scheduled(datetime.fromisoformat(time).timestamp(), *hours), expected
            )


if __name__ == "__main__":
    unittest.main()
