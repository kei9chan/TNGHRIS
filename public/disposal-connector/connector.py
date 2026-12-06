#!/usr/bin/env python3
"""TNG Disposal Check branch connector. Only events leave the branch."""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import signal
import sqlite3
import sys
import threading
import time
from datetime import datetime, timezone, timedelta
from urllib import request, error, parse
from uuid import uuid4
from zoneinfo import ZoneInfo

MANILA = ZoneInfo("Asia/Manila")
UTC = timezone.utc


def utc(ts):
    return datetime.fromtimestamp(ts, UTC).isoformat(timespec="microseconds")


def scheduled(ts, opens, closes):
    local = datetime.fromtimestamp(ts, MANILA).strftime("%H:%M:%S")
    return opens == closes or (
        opens <= local < closes if opens < closes else local >= opens or local < closes
    )


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Branch:
    def __init__(self, cfg):
        self.cfg = cfg
        url = parse.urlsplit(cfg["endpoint"])
        if (
            url.scheme != "https"
            or not url.hostname
            or url.username
            or url.password
            or url.fragment
            or url.query
        ):
            raise ValueError("Use the HTTPS event address from CCTV setup")
        self.key = os.environ.get(cfg.get("key_environment", "DISPOSAL_CONNECTOR_KEY"), "")
        if not self.key.startswith("dc1_"):
            raise ValueError("Set the branch key in the local environment")
        self.http = request.build_opener(NoRedirect())

    def post(self, data):
        base = {k: self.cfg[k] for k in ("unit_id", "exit_id", "camera")}
        payload = dict(base, **data)
        req = request.Request(
            self.cfg["endpoint"],
            data=json.dumps(payload).encode(),
            headers={"Authorization": "Bearer " + self.key, "Content-Type": "application/json"},
            method="POST",
        )
        with self.http.open(req, timeout=10) as response:
            return json.load(response)


class Spool:
    """Commit capture and its stable ID before delivery. Never renumber a retry."""

    def __init__(self, path):
        self.lock = threading.Lock()
        self.db = sqlite3.connect(path, check_same_thread=False, timeout=20)
        self.db.executescript(
            """pragma journal_mode=WAL; pragma synchronous=FULL;
          create table if not exists outbox(seq integer primary key, event_id text unique, payload text not null, rejection text);
          create table if not exists state(k text primary key,v text not null);"""
        )

    def add(self, data):
        binding = self.get("binding")
        if binding:
            data = {**data, "unit_id": binding[1], "exit_id": binding[2], "camera": binding[3]}
        with self.lock, self.db:
            self.db.execute(
                "insert into outbox(event_id,payload) values(?,?)",
                (data["event_id"], json.dumps(data, separators=(",", ":"))),
            )

    def get(self, k):
        with self.lock:
            row = self.db.execute("select v from state where k=?", (k,)).fetchone()
            return json.loads(row[0]) if row else None

    def put(self, k, v):
        with self.lock, self.db:
            self.db.execute("insert or replace into state values(?,?)", (k, json.dumps(v)))

    def send_one(self, branch):
        with self.lock:
            row = self.db.execute(
                "select seq,event_id,payload from outbox where rejection is null order by seq limit 1"
            ).fetchone()
        if not row:
            return False
        try:
            ack = branch.post(json.loads(row[2]))
            if ack.get("accepted") != row[1]:
                raise OSError("Missing receipt")
        except error.HTTPError as exc:
            if exc.code not in (400, 409, 422):
                raise
            with self.lock, self.db:
                self.db.execute(
                    "update outbox set rejection=? where seq=?", (str(exc.code), row[0])
                )
            print(
                "Event retained for installer review:",
                row[1],
                exc.code,
                file=sys.stderr,
                flush=True,
            )
            return True
        with self.lock, self.db:
            self.db.execute("delete from outbox where seq=?", (row[0],))
        return True


def iou(a, b):
    w = max(0, min(a[2], b[2]) - max(a[0], b[0]))
    h = max(0, min(a[3], b[3]) - max(a[1], b[1]))
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - w * h
    return w * h / union if union > 0 else 0


class Gate:
    """Track bag boxes across a finite directed segment, with a dead band for jitter."""

    def __init__(self, cfg):
        line = cfg.get("line")
        if (
            not line
            or len(line) != 2
            or any(len(p) != 2 or any(not 0 <= v <= 1 for v in p) for p in line)
        ):
            raise ValueError("Mark two normalized endpoints for the outward exit line")
        self.a, self.b = line
        self.dx = self.b[0] - self.a[0]
        self.dy = self.b[1] - self.a[1]
        self.length = math.hypot(self.dx, self.dy)
        self.sign = cfg.get("outward_side", 1)
        if self.length < 0.04 or self.sign not in (-1, 1):
            raise ValueError("Invalid counting line or outward side")
        self.step = float(cfg.get("maximum_step", 0.12))
        self.tracks = {}
        self.sequence = 0
        self.seen_issue = {}

    def distance(self, p):
        return (
            self.sign * (self.dx * (p[1] - self.a[1]) - self.dy * (p[0] - self.a[0])) / self.length
        )

    def along(self, p):
        return ((p[0] - self.a[0]) * self.dx + (p[1] - self.a[1]) * self.dy) / (
            self.length * self.length
        )

    def near(self, p):
        return abs(self.distance(p)) <= 0.12 and -0.08 <= self.along(p) <= 1.08

    def update(self, boxes, ts, weak=False):
        centres = [((b[0] + b[2]) / 2, (b[1] + b[3]) / 2) for b in boxes]
        uncertain = set()
        issues = set()
        for i, a in enumerate(boxes):
            for j in range(i):
                if iou(a, boxes[j]) > 0.22 and (self.near(centres[i]) or self.near(centres[j])):
                    uncertain.update((i, j))
                    issues.add("overlap")
        if weak:
            issues.add("unclear")
        distances = sorted(
            (math.dist(t["p"], p), tid, i)
            for tid, t in self.tracks.items()
            if ts - t["last"] <= 0.65
            for i, p in enumerate(centres)
        )
        used = set()
        assigned = {}
        count = 0
        for dist, tid, i in distances:
            if dist > self.step:
                break
            if tid in used or i in assigned:
                continue
            if self.near(centres[i]) and any(
                other != tid and abs(dd - dist) < 0.018 and dd <= self.step
                for dd, other, idx in distances
                if idx == i
            ):
                uncertain.add(i)
                issues.add("overlap")
            used.add(tid)
            assigned[i] = tid
        for i, p in enumerate(centres):
            d = self.distance(p)
            side = 1 if d > 0.014 else -1 if d < -0.014 else 0
            tid = assigned.get(i)
            if tid is None:
                self.sequence += 1
                tid = self.sequence
                self.tracks[tid] = {
                    "p": p,
                    "anchor": p,
                    "side": side,
                    "last": ts,
                    "unclear": i in uncertain or weak,
                    "band": side == 0,
                }
                if side == 0 and self.near(p):
                    issues.add("direction")
                continue
            t = self.tracks[tid]
            t["last"] = ts
            t["p"] = p
            if i in uncertain or weak:
                t["unclear"] = True
            if side and t["side"] and side != t["side"]:
                start = t["anchor"]
                old = self.distance(start)
                frac = old / (old - d)
                point = (start[0] + frac * (p[0] - start[0]), start[1] + frac * (p[1] - start[1]))
                if side == 1 and 0 <= self.along(point) <= 1:
                    if t["unclear"]:
                        issues.add("overlap")
                    else:
                        count += 1
                t["unclear"] = i in uncertain or weak
            if side:
                t["side"] = side
                t["anchor"] = p
            t["band"] = side == 0
        for tid, t in list(self.tracks.items()):
            if ts - t["last"] > 0.65:
                if t["band"] and self.near(t["p"]):
                    issues.add("direction")
                del self.tracks[tid]
        result = [("clear", count)] if count else []
        for issue in sorted(issues):
            if ts - self.seen_issue.get(issue, -100) > 1.5:
                result.append((issue, None))
                self.seen_issue[issue] = ts
        return result


class Detector:
    """Post-NMS ONNX contract: one box per object, normalized x1,y1,x2,y2,score,class."""

    def __init__(self, cfg):
        import cv2

        self.cv = cv2
        self.cfg = cfg
        self.net = cv2.dnn.readNetFromONNX(cfg["model_file"])
        self.size = int(cfg.get("model_size", 640))
        self.minimum = float(cfg.get("confidence", 0.55))

    def detect(self, frame, gate):
        import numpy as np

        blob = self.cv.dnn.blobFromImage(
            frame, 1 / 255, (self.size, self.size), swapRB=True, crop=False
        )
        self.net.setInput(blob)
        out = np.asarray(self.net.forward())
        if out.ndim == 3 and out.shape[0] == 1:
            out = out[0]
        if out.ndim != 2 or out.shape[1] != 6 or not np.isfinite(out).all():
            raise ValueError("Unsupported detector output")
        boxes = []
        weak = False
        for x1, y1, x2, y2, score, cls in out.tolist():
            if score < 0.05:
                continue
            if not 0 <= score <= 1 or not float(cls).is_integer():
                raise ValueError("Invalid score/class")
            if int(cls) != int(self.cfg["bag_class"]):
                continue
            if not (0 <= x1 < x2 <= 1 and 0 <= y1 < y2 <= 1):
                raise ValueError("Expected normalized post-NMS bag boxes")
            if score >= self.minimum:
                boxes.append((x1, y1, x2, y2))
            elif gate.near(((x1 + x2) / 2, (y1 + y2) / 2)):
                weak = True
        return boxes, weak


def fingerprint(cfg):
    h = hashlib.sha256()
    with open(cfg["model_file"], "rb") as src:
        for chunk in iter(lambda: src.read(65536), b""):
            h.update(chunk)
    h.update(Path(__file__).read_bytes())
    h.update(
        json.dumps(
            {
                k: cfg.get(k)
                for k in (
                    "line",
                    "outward_side",
                    "bag_class",
                    "model_size",
                    "confidence",
                    "maximum_step",
                    "camera",
                    "camera_clock_offset_seconds",
                )
            },
            sort_keys=True,
        ).encode()
    )
    return h.hexdigest()


def event(spool, state, stream, model, kind, a, b, quality, count=None):
    spool.add(
        {
            "action": "event",
            "event_id": str(uuid4()),
            "generation": state["generation"],
            "stream": stream,
            "model": model,
            "kind": kind,
            "captured": utc(a),
            "until": utc(b),
            "quality": quality,
            "count": count,
            "clip": utc(a),
        }
    )


class Coverage:
    def __init__(self, emit):
        self.emit = emit
        self.start = None
        self.end = None
        self.quality = None

    def flush(self):
        if self.start is not None and self.end > self.start:
            self.emit(self.start, self.end, self.quality)
        self.start = self.end = self.quality = None

    def interval(self, a, b, quality):
        if b <= a:
            return
        if self.quality != quality or self.end != a:
            self.flush()
        if self.start is None:
            self.start = a
            self.quality = quality
        self.end = b
        if b - a > 300:
            # An unmonitored gap stays missing; never certify a gap as covered.
            self.start = self.end = self.quality = None
            return
        if b - self.start >= 10:
            self.flush()


def worker(branch, spool, stop):
    next_config = 0
    backoff = 1
    while not stop.is_set():
        try:
            if time.monotonic() >= next_config:
                spool.put("policy", branch.post({"action": "config"}))
                next_config = time.monotonic() + 30
            sent = spool.send_one(branch)
            backoff = 1
            if not sent:
                stop.wait(0.5)
        except (OSError, ValueError) as exc:
            print(
                "Delivery paused; captures stay queued.",
                type(exc).__name__,
                file=sys.stderr,
                flush=True,
            )
            stop.wait(backoff)
            backoff = min(30, backoff * 2)


def monitor(cfg, spool, stop):
    os.environ["OPENCV_FFMPEG_LOGLEVEL"] = "-8"
    os.environ["OPENCV_LOG_LEVEL"] = "SILENT"
    import cv2

    cv2.setLogLevel(0)
    import numpy as np

    model = fingerprint(cfg)
    detector = Detector(cfg)
    stream_url = os.environ.get(cfg.get("stream_environment", "DISPOSAL_CAMERA_URL"))
    if not stream_url:
        raise ValueError("Set the local recorder feed URL")
    offset = float(cfg.get("camera_clock_offset_seconds", 0))
    if not -300 <= offset <= 30:
        raise ValueError("Synchronize the recorder and branch clock")
    cap = None
    policy = None
    gate = None
    coverage = None
    last = None
    previous = None
    last_change = 0
    last_good = False
    try:
        while not stop.is_set():
            state = spool.get("policy")
            now = time.time() + offset
            active = (
                state
                and state["mode"] in ("pilot", "live")
                and scheduled(now, state["opens"], state["closes"])
            )
            identity = (
                (state["generation"], state["mode"], state.get("approved_model"))
                if active
                else None
            )
            if identity != policy:
                if coverage:
                    coverage.flush()
                if cap:
                    cap.release()
                cap = None
                last = None
                previous = None
                last_good = False
                policy = identity
                gate = Gate(cfg)
                last_change = now
                if active:
                    channel = state["mode"]
                    coverage = Coverage(
                        lambda a, b, q, s=state, ch=channel: event(
                            spool, s, ch, model, "coverage", a, b, q
                        )
                    )
            if not active:
                stop.wait(1)
                continue
            if state["mode"] == "live" and model != state["approved_model"]:
                # A different line or set of weights cannot certify coverage for this exit.
                stop.wait(2)
                continue
            if cap is None:
                cap = cv2.VideoCapture(
                    stream_url,
                    cv2.CAP_FFMPEG,
                    [cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, 4500, cv2.CAP_PROP_READ_TIMEOUT_MSEC, 3500],
                )
            ok, frame = cap.read() if cap.isOpened() else (False, None)
            ts = time.time() + offset
            q = "clear"
            crossings = []
            if not ok:
                q = "offline"
                cap.release()
                cap = None
                gate = Gate(cfg)
                previous = None
            else:
                grey = cv2.resize(cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY), (48, 32))
                if (
                    previous is None
                    or np.abs(grey.astype(float) - previous.astype(float)).mean() > 0.45
                ):
                    last_change = ts
                previous = grey
                if grey.std() < 4 or ts - last_change > 12:
                    q = "blocked"
                elif last is not None and (ts - last > 1.25 or ts <= last):
                    q = "unclear"
                if q == "clear":
                    try:
                        boxes, weak = detector.detect(frame, gate)
                        crossings = gate.update(boxes, ts, weak)
                    except (cv2.error, ValueError):
                        q = "unclear"
                if q != "clear":
                    gate = Gate(cfg)
            if last is not None and ts > last:
                quality = (
                    q if q != "clear" else "clear" if last_good and ts - last <= 1.25 else "unclear"
                )
                coverage.interval(last, ts, quality)
            for quality, count in crossings:
                event(spool, state, state["mode"], model, "crossing", ts, ts, quality, count)
            last = ts
            last_good = q == "clear"
            if q == "offline":
                stop.wait(2)
    finally:
        if coverage:
            coverage.flush()
        if cap:
            cap.release()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["run", "test", "status"])
    parser.add_argument("--config", default="exit-config.json")
    parser.add_argument("--count", type=int, default=3)
    args = parser.parse_args()
    cfg = json.loads(Path(args.config).read_text())
    branch = Branch(cfg)
    spool = Spool(cfg.get("queue_file", "disposal-events.sqlite3"))
    binding = [cfg[k] for k in ("endpoint", "unit_id", "exit_id", "camera")]
    if spool.get("binding") and spool.get("binding")[:3] != binding[:3]:
        raise ValueError("Use a separate queue file for each exit")
    spool.put("binding", binding)
    if args.command == "status":
        print(json.dumps(branch.post({"action": "config"}), indent=2))
        return
    if args.command == "test":
        if args.count < 0:
            raise ValueError("Choose a non-negative test count")
        state = branch.post({"action": "config"})
        ts = time.time()
        event(spool, state, "test", "0" * 64, "crossing", ts, ts, "clear", args.count)
        while spool.send_one(branch):
            pass
        print("Submitted a TEST event. Open the test workspace in Disposal Check.")
        return
    stop = threading.Event()
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda *_: stop.set())
    thread = threading.Thread(target=worker, args=(branch, spool, stop), daemon=True)
    thread.start()
    try:
        monitor(cfg, spool, stop)
    finally:
        stop.set()
        thread.join(timeout=12)


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        # Never log the RTSP URL, camera credentials or branch key.
        print(
            "Connector stopped:",
            str(exc) if isinstance(exc, ValueError) else type(exc).__name__,
            file=sys.stderr,
        )
        sys.exit(1)
