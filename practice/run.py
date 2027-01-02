"""A whole practice search with the real service, website and app. See the text it prints.

    RIAN_EMAIL=... RIAN_PASSWORD=... python practice/run.py

Only the GPS is made up: positions are given to the emulators with `adb emu geo fix`. The
phones join, record and report by themselves, through the app's own buttons, which this
script presses. It acts as the leader through the public API.
"""

import argparse
import json
import os
import signal
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone

import emulator
import walk

# Cathedral Rock: (longitude, latitude)
LAST_SEEN = (-111.790250, 34.821750)
TRAILHEAD = (-111.788370, 34.825180)
HIKER = "34.816376,-111.785335"  # latitude,longitude
SEEN_AGO = timedelta(minutes=30)
FOUND_WITHIN_M = 20
REPORT_WITHIN_M = 50


def say(words: str) -> None:
    print(f"{datetime.now():%H:%M:%S}  {words}", flush=True)


class Service:
    """The public API, as the leader."""

    def __init__(self, url: str):
        self.url, self.token = url.rstrip("/"), None

    def call(self, path: str, body=None, form=None):
        headers = {"Authorization": f"Bearer {self.token}"} if self.token else {}
        data = None
        if form:
            data = urllib.parse.urlencode(form).encode()
        elif body is not None:
            data = json.dumps(body).encode()
            headers["Content-Type"] = "application/json"
        request = urllib.request.Request(self.url + path, data=data, headers=headers)
        with urllib.request.urlopen(request, timeout=120) as reply:
            return json.loads(reply.read() or "null")


def missing(service: Service, trail: str) -> tuple[list[str], list[str]]:
    """What stands in the way, a sentence each, and the emulators to use."""
    problems, serials, up = [], [], True
    try:
        service.call("/health")
    except (OSError, ValueError):
        up = False
        problems.append(f"No Rian service answers at {service.url}; start it or give --url.")
    email, password = os.environ.get("RIAN_EMAIL"), os.environ.get("RIAN_PASSWORD")
    if not (email and password):
        problems.append("Set RIAN_EMAIL and RIAN_PASSWORD to a leader's sign-in.")
    elif up:
        try:
            service.token = service.call(
                "/api/v1/auth/login", form={"username": email, "password": password})["access_token"]
            if service.call(f"/api/v1/trails/{trail}/searches/open"):
                problems.append(f"A search is already open on {trail}; end it first "
                                "(this script never ends someone else's).")
        except urllib.error.HTTPError as error:
            problems.append(f"The service refused the sign-in or the trail (HTTP {error.code}).")
    try:
        serials = emulator.with_app()[:3]
        if not serials:
            problems.append("No running emulator has Rian installed; start one and install "
                            "the app (README, “The phone app”).")
    except (OSError, emulator.subprocess.SubprocessError):
        problems.append("adb can't be run; install the Android SDK or set ANDROID_HOME.")
    return problems, serials


class Practice:
    def __init__(self, service: Service, search: str, hiker: tuple, pace: float):
        self.service, self.search, self.hiker, self.pace = service, search, hiker, pace
        self.stopping, self.lock = threading.Event(), threading.Lock()
        self.taken: set = set()
        self.finder, self.gap, self.errors = None, None, []
        self.areas = service.call(f"/api/v1/searches/{search}/areas")["features"]
        trails = [a for a in self.areas if a["properties"]["kind"] == "trail"]
        self.near = walk.graph([line for a in trails for line in walk.corners(a["geometry"])])
        self.start = walk.nearest(self.near, TRAILHEAD)
        spot = walk.nearest(self.near, hiker)
        if walk.metres(spot, hiker) > FOUND_WITHIN_M or not walk.path(self.near, self.start, {spot}):
            raise RuntimeError("The hiker's spot isn't on a trail that can be walked to.")

    def join(self, phone: emulator.Emulator, name: str, code: str) -> str:
        phone.fix(self.start)
        phone.open_fresh()
        say(f"{name} is {phone.serial}: cleared the app's data and opened it")
        phone.press("Join a search")
        phone.type_code(code)
        phone.press("Next")
        phone.wait("Your name")
        phone.type(name)
        for button in ("Next", "Allow location", "While using the app", "Allow"):
            phone.press(button)
        phone.press("Open the map", 240)
        say(f"{name} joined with the code and saved the map")
        people = self.service.call(f"/api/v1/searches/{self.search}/rescuers")
        return next(p["id"] for p in people if p["name"] == name)

    def assign(self, name: str, rescuer: str, here: tuple) -> dict | None:
        with self.lock:
            fresh = self.service.call(f"/api/v1/searches/{self.search}/areas?shapes=false")
            shapes = {a["properties"]["id"]: a["geometry"] for a in self.areas}
            areas = [a | {"geometry": shapes[a["properties"]["id"]]} for a in fresh["features"]]
            area, passed = walk.choose(areas, self.near, here, self.taken)
            if area is None:
                return None
            about = area["properties"]
            self.taken.add(about["id"])
            if passed:
                say(f"Passed over {len(passed)} higher in the order, off trail or not "
                    f"reachable by trail, such as “{passed[0]}”")
            self.service.call(f"/api/v1/searches/{self.search}/assignments", {
                "id": str(uuid.uuid4()), "rescuer_id": rescuer, "area_id": about["id"]})
            say(f"Leader sent {name} to {about['name']}")
        return area

    def walk(self, phone, name: str, way: list) -> tuple:
        """One fix a second along the way, stopping where the hiker is."""
        due = time.monotonic()
        for point in walk.spaced(way, self.pace):
            # A late fix is never made up for, so the walk is never faster than the pace.
            due = max(due + 1, time.monotonic())
            if self.stopping.wait(due - time.monotonic()):
                raise InterruptedError
            phone.fix(point)
            if walk.metres(point, self.hiker) <= FOUND_WITHIN_M:
                self.found(phone, name)
        return way[-1]

    def found(self, phone, name: str) -> None:
        with self.lock:
            if self.finder:
                raise InterruptedError
            self.finder = name
        say(f"{name} is within {FOUND_WITHIN_M} m of the hiker")
        time.sleep(6)  # let the app take the position in
        phone.press("I found them")
        phone.press("Yes, I found them")
        phone.wait("Sent to the leader")
        say(f"{name} pressed “I found them”; the app says it was sent to the leader")
        report = self.service.call(f"/api/v1/searches/{self.search}")["found"]
        if not report or report["lat"] is None:
            raise RuntimeError("The leader sees no find with coordinates.")
        self.gap = walk.metres((report["lon"], report["lat"]), self.hiker)
        say(f"The leader sees it: {report['name']} at {report['lat']:.5f}, {report['lon']:.5f}, "
            f"{self.gap:.0f} m from the spot")
        self.stopping.set()
        raise InterruptedError

    def rescue(self, phone, name: str, rescuer: str) -> None:
        here = self.start
        while area := self.assign(name, rescuer, here):
            about, lines = area["properties"], walk.corners(area["geometry"])
            shown = phone.wait("I'm heading there")
            if not any(about["name"] in text for text, _, _ in shown):
                raise RuntimeError(f"{name}'s screen doesn't name {about['name']}.")
            phone.press("I'm heading there")
            say(f"{name}: I'm heading there")
            to = walk.path(self.near, here, {p for line in lines for p in line})
            here = self.walk(phone, name, to)
            phone.press("I'm here")
            say(f"{name}: I'm here, searching {about['name']}")
            here = self.walk(phone, name, walk.cover(self.near, here, lines))
            phone.press("Area searched")
            say(f"{name}: Area searched (waiting out the undo)")
            self.stopping.wait(11)
            self.until_free(rescuer)
        say(f"No trail area is left for {name}")

    def until_free(self, rescuer: str) -> None:
        for _ in range(45):
            people = self.service.call(f"/api/v1/searches/{self.search}/rescuers")
            if self.stopping.is_set():
                raise InterruptedError
            if not next(p for p in people if p["id"] == rescuer)["assignment"]:
                return
            self.stopping.wait(2)
        raise RuntimeError("The service never got “Area searched”.")

    def guard(self, work, *args) -> None:
        try:
            work(*args)
        except InterruptedError:
            pass
        except Exception as error:  # a thread's failure has to reach the main one
            if not self.stopping.is_set():
                self.errors.append(error)
                self.stopping.set()

    def go(self, serials: list, code: str) -> None:
        crew = []
        for number, serial in enumerate(serials, 1):
            phone = emulator.Emulator(serial, self.stopping)
            crew.append((phone, f"Rescuer {number}"))
        joined: dict = {}
        self.together(lambda phone, name: joined.update({name: self.join(phone, name, code)}), crew)
        self.together(lambda phone, name: self.rescue(phone, name, joined[name]), crew)

    def together(self, work, crew: list) -> None:
        threads = [threading.Thread(target=self.guard, args=(work, *one), daemon=True)
                   for one in crew]
        for thread in threads:
            thread.start()
        while any(thread.is_alive() for thread in threads):
            time.sleep(0.5)  # where Ctrl-C lands
        if self.errors:
            raise self.errors[0]

    def recorded(self) -> str:
        """What the service kept of the walking, as it draws it."""
        tracks = self.service.call(f"/api/v1/searches/{self.search}/tracks")["features"]
        lines = [line for t in tracks for line in walk.corners(t["geometry"])]
        length = sum(walk.metres(a, b) for line in lines for a, b in zip(line, line[1:]))
        return (f"{len(tracks)} tracks, {length:.0f} m, {sum(map(len, lines))} points "
                "in the service's simplified lines")


def arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run a practice search on running emulators.")
    parser.add_argument("--url", default="http://127.0.0.1:8000", help="the Rian service")
    parser.add_argument("--trail", default="cathedral-rock")
    parser.add_argument("--hiker", default=HIKER, metavar="LAT,LON",
                        help="where the practice hiker is; only this script knows")
    parser.add_argument("--pace", type=float, default=1.4, help="walking speed, m/s, up to 3")
    args = parser.parse_args()
    if not 0 < args.pace <= 3:
        parser.error("--pace must be above 0 and at most 3")
    try:
        lat, lon = map(float, args.hiker.split(","))
    except ValueError:
        parser.error("--hiker is LAT,LON")
    args.hiker = (lon, lat)
    return args


def stop(*_) -> None:
    raise KeyboardInterrupt


def main() -> int:
    args = arguments()
    signal.signal(signal.SIGINT, stop)
    signal.signal(signal.SIGTERM, stop)
    service = Service(args.url)
    problems, serials = missing(service, args.trail)
    if problems:
        print("\n".join(problems), file=sys.stderr)
        return 1
    say("Practice search. Only the GPS is simulated. This script presses the app's real "
        "buttons and acts as the leader through the public API.")
    search, began, practice = str(uuid.uuid4()), time.monotonic(), None
    seen = (datetime.now(timezone.utc) - SEEN_AGO).isoformat(timespec="seconds")
    try:
        try:
            started = service.call(f"/api/v1/trails/{args.trail}/searches", {
                "id": search, "description": "Practice search", "seen_at": seen,
                "lon": LAST_SEEN[0], "lat": LAST_SEEN[1]})
            say(f"Leader started a search; join code {started['join_code']}")
            practice = Practice(service, search, args.hiker, args.pace)
            practice.go(serials, started["join_code"])
        finally:
            signal.signal(signal.SIGINT, signal.SIG_IGN)  # ending must not be cut short
            signal.signal(signal.SIGTERM, signal.SIG_IGN)
            if practice:
                practice.stopping.set()
            try:
                service.call(f"/api/v1/searches/{search}/end", {})
                say("Leader ended the search")
            except urllib.error.HTTPError as error:
                if error.code != 404:  # 404: it was never started
                    raise
    except KeyboardInterrupt:
        say("Stopped by hand.")
        return 130
    except Exception as error:
        say(f"Failed: {error}")
        return 1
    minutes, seconds = divmod(int(time.monotonic() - began), 60)
    if practice.gap is None:
        say(f"NOT FOUND after {minutes} min {seconds} s. Recorded: {practice.recorded()}.")
        return 1
    good = practice.gap <= REPORT_WITHIN_M
    say(f"FOUND by {practice.finder} after {minutes} min {seconds} s; report {practice.gap:.0f} m "
        f"from the spot{'' if good else ', too far'}. Recorded: {practice.recorded()}.")
    return 0 if good else 1


if __name__ == "__main__":
    sys.exit(main())
