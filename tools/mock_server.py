#!/usr/bin/env python3
"""A stand-in for a StreamISO server, for working on the app without the real one or the TV.

Standard library only. Port 8090 answers like the catalog and also serves app/ and tests/. Port 8091 stands in
for the player's stream page, on a different origin as the real one is. Every title and cover here is invented.

    python tools/mock_server.py
    docker run --rm -p 8090:8090 -p 8091:8091 -v "$PWD:/repo:ro" python:3.12-slim python /repo/tools/mock_server.py

Then open http://localhost:8090/app/ (server address: localhost:8090, user Ana, password secret) or
http://localhost:8090/tests/.
"""
import json
import mimetypes
import os
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
API_PORT = int(os.environ.get("MOCK_PORT", "8090"))
STREAM_PORT = int(os.environ.get("MOCK_STREAM_PORT", "8091"))
VLC_START_SECONDS = 1.0


# The libraries, as the settings list them: "Everything" holds every disc (two libraries may share a folder), so
# most tests find any disc on the first tab.
LIBRARIES = [{"id": "a0000001", "name": "Everything", "kind": "video", "icon": "movie"},
             {"id": "a0000002", "name": "Films", "kind": "video", "icon": "movie"},
             {"id": "a0000003", "name": "Series", "kind": "video", "icon": "tv"},
             {"id": "a0000004", "name": "Music", "kind": "music", "icon": "music"}]


def dvd(number, title, year, genres, synopsis, **extra):
    disc = {"id": "d%011d" % number, "kind": "dvd", "title": title, "year": year, "genres": genres,
            "synopsis": synopsis, "watched": False, "favorite": False, "resume": None, "cover_v": 1,
            "season": None, "disc": None, "tmdb_series": None, "libraries": ["Everything", "Films"],
            "backdrop": None, "logo": None, "runtime": None, "age_rating": None, "rating": None, "ratings": None,
            "imdb_id": None, "tagline": ""}
    disc.update(extra)
    return disc


def cd(number, title, artist, year, genres, tracks, **extra):
    disc = {"id": "c%011d" % number, "kind": "cd", "title": title, "artist": artist, "year": year, "genres": genres,
            "synopsis": "", "track_count": len(tracks), "duration": sum(t[1] for t in tracks), "watched": False,
            "favorite": False, "resume": None, "cover_v": 1, "mock_tracks": tracks, "libraries": ["Everything", "Music"]}
    disc.update(extra)
    return disc


TONES = [("Morning on the Quay", 214), ("Paper Lanterns", 187), ("Slow Tide", 243), ("The Long Way Round", 201),
         ("Copper Sky", 176), ("Harbour Lights", 259), ("Salt and Cedar", 198), ("Last Ferry Home", 305)]

DISCS = [
    dvd(1, "The Lighthouse Keeper's Almanac", 1998, ["Drama"], "A keeper counts the years by storms, until a visitor brings a different calendar.",
        resume={"time": 2535, "pct": 41}, runtime=105, age_rating="12", rating=7.4, tagline="Every storm has a date.",
        ratings={"imdb": "7.9", "imdb_votes": "12,345", "rotten_tomatoes": "91%", "metacritic": ""}, imdb_id="tt0000001",
        backdrop="/api/cover/d00000000001?v=1", favorite=True),
    dvd(2, "Moonlit Marmalade", 2003, ["Comedy", "Family"], "Two rival jam makers discover the same secret recipe.", watched=True),
    dvd(3, "Orbit of the Paper Crane", 2011, ["Science Fiction"], "A folded bird drifts past a silent station, and its crew decides to follow."),
    dvd(4, "Seven Doors on Juniper Street", 1994, ["Mystery"], "Every house on the street has one door too many."),
    dvd(5, "The Cartographer's Daughter", 2007, ["Adventure"], "An unfinished map leads across a country that keeps changing shape."),
    dvd(6, "Rain Over Velvet Hill", 2001, ["Romance"], "One town, one summer, and a storm that will not leave."),
    dvd(7, "Clockwork Orchard", 2015, ["Animation", "Family"], "Machines tend the last apple trees, and one of them starts to dream."),
    dvd(8, "A Short History of Tin", 1989, ["Documentary"], "From mines to cans, told by the people who hold it."),
    dvd(9, "Night Train to Nowhere Near", 1997, ["Thriller"], "A sleeping car, a missing ticket and a station not on any map."),
    dvd(10, "Saltwater Symphony", 2009, ["Music", "Drama"], "A fishing village forms an orchestra."),
    dvd(11, "The Beekeeper's Gambit", 2013, ["Comedy"], "A chess tournament is thrown into chaos by a hive."),
    dvd(12, "Glass Mountain Radio", 2005, ["Drama"], "The last broadcaster above the snow line refuses to sign off.", watched=True),
    # A season: one disc names it in its title, the others have it set in the editor, as on the real server.
    dvd(13, "Tales from the Fifth Floor S01 D2", 2018, ["Comedy"], "The elevator is fixed, and that makes everything worse.",
        resume={"time": 1210, "pct": 30}, libraries=["Everything", "Series"]),
    dvd(14, "Tales from the Fifth Floor", 2018, ["Comedy"], "An office, an elevator and a very long Tuesday.", season=1, disc=1,
        libraries=["Everything", "Series"]),
    dvd(15, "Tales from the Fifth Floor", 2019, ["Comedy"], "A new floor opens, and nobody has the key.", season=2, disc=1,
        watched=True, libraries=["Everything", "Series"]),
    # A Blu-ray: its kind is "dvd" (it plays the same way) and its format "bluray".
    dvd(16, "The Paper Moon Harbour", 2012, ["Animation", "Family"], "A city of paper boats needs a lighthouse that will not burn.",
        format="bluray"),
    cd(1, "Harbour Songs", "The Quayside Quartet", 2002, ["Folk"], TONES, resume={"time": 603, "pct": 35, "track": 3, "track_time": 41}),
    cd(2, "Copper and Rain", "Marla Venn", 1999, ["Jazz"], TONES[:5], watched=True),
    cd(3, "Field Recordings for Small Rooms", "Ostinato Club", 2014, ["Ambient"], TONES[2:]),
    cd(4, "Twelve Short Goodbyes", "The Paper Boats", 2008, ["Pop"], TONES + TONES[:4]),
    # another by the artist of the second, their name written another way
    cd(5, "Tin Roof Sessions", "MARLA  VENN!", 1994, ["Jazz", "Folk"], TONES[1:4]),
]

COLORS = ["#27496d", "#6d2e46", "#2e6d5b", "#6b5b2e", "#3f2e6d", "#6d4a2e"]

lock = threading.Lock()
state = {}
log = []
tokens = set()
USER = {"id": 1, "username": "ana", "name": "Ana", "admin": True, "jellyfin": False}
MEDIA_TOKEN = "m1"
# Calls an app makes before it has logged in, as on the real server.
OPEN = ("/api/info", "/api/auth/token", "/api/quickconnect")


langs = {}  # the DVD languages chosen, by disc
# what reset() puts back after a test forgets a position or marks a disc
KEPT = {d["id"]: (d["resume"], d["watched"], d["favorite"]) for d in DISCS}
GENRES = {d["id"]: list(d["genres"]) for d in DISCS}


chat = []  # the session's chat: {id, user, at, text, reaction}
REACTIONS = ["\u2764\ufe0f", "\U0001f602", "\U0001f62e", "\U0001f622", "\U0001f44f", "\U0001f525"]
BIA = {"id": 7, "name": "Bia"}


def say(user, text=None, reaction=None):
    message = {"id": (chat[-1]["id"] if chat else 40) + 1, "user": user, "at": int(time.time()), "text": text, "reaction": reaction}
    chat.append(message)
    return message


# The account's one playlist: a DVD's title, a CD's track and a disc gone from the library.
PLAYLIST = {"id": "pl1", "name": "Sunday night", "items": [
    {"disc": "d00000000002", "title": 1, "chapter": 0, "track": 0, "disc_title": "Moonlit Marmalade", "kind": "dvd", "format": "dvd",
     "cover": "/api/cover/d00000000002?v=1", "duration": 5400},
    {"disc": "c00000000001", "title": 0, "chapter": 0, "track": 2, "disc_title": "Harbour Songs", "kind": "cd", "format": "cd",
     "cover": "/api/cover/c00000000001?v=1", "duration": 200, "name": "Paper Lanterns"},
    {"disc": "gone0000000", "title": 0, "chapter": 0, "track": 0, "missing": True}]}


# A mix's queue: a track of each of two CDs.
MIX = [{"disc": "c00000000005", "title": 0, "chapter": 0, "track": 2, "kind": "cd"},
       {"disc": "c00000000002", "title": 0, "chapter": 0, "track": 4, "kind": "cd"}]

ARTIST = {"name": "Marla Venn", "mbid": "m-1", "type": "Person", "area": "Norway", "begin_area": "Bergen", "begin": "1961-04-02", "end": "",
          "ended": False, "disambiguation": "jazz pianist", "genres": ["Jazz"], "about": "Marla Venn is a pianist.\nShe plays slowly.",
          "about_url": "https://example.com/venn", "photo": "/api/cover/c00000000002?v=1"}
# The lyrics by track: timed, only words, an instrumental, none, and the service not answering.
LYRICS = {1: {"plain": "One\nTwo", "instrumental": False, "synced": [{"t": 0, "text": "The boats are out"}, {"t": 2, "text": ""},
                                                                  {"t": 4, "text": "The rain is in"}, {"t": 500, "text": "The end"}]},
          2: {"plain": "\n".join("Line %d of the lanterns" % n for n in range(1, 61)), "instrumental": False, "synced": []},
          3: {"plain": "", "instrumental": True, "synced": []}}


def queue_items():
    return state.get("mix_items") or PLAYLIST["items"]


def playlist_view(full):
    out = {"id": PLAYLIST["id"], "name": PLAYLIST["name"], "count": len(PLAYLIST["items"]),
           "covers": [it["cover"] for it in PLAYLIST["items"] if it.get("cover")]}
    if full:
        out["items"] = PLAYLIST["items"]
    return out


def open_queue(at):
    """Opens the playlist's item at in the session, as the server does when the playlist plays or moves on."""
    item = queue_items()[at]
    state.update({"disc": find(item["disc"]), "queue": at, "resume": False, "opened_at": time.time(), "started": False,
                  "paused": True, "time": 0.0, "track": max(item["track"] - 1, 0), "in_menu": item["kind"] != "dvd",
                  "tick": time.time()})


def session_view():
    disc = state["disc"]
    bia = {"user": BIA}
    return {"id": "2", "disc": {"id": disc["id"], "title": disc["title"], "kind": disc["kind"]} if disc else None,
            "opened_by": bia if state["others"] else None, "viewers": [bia] if state["others"] else [],
            "together": bool(disc and state["together"])}


def reset():
    DISCS[:] = [d for d in DISCS if d["id"] in KEPT]  # /_mock/add-season-disc's disc goes
    for d in DISCS:
        d["resume"], d["watched"], d["favorite"] = KEPT[d["id"]]
        d.pop("collection", None)
        d["genres"] = list(GENRES[d["id"]])
    state.clear()
    langs.clear()
    state.update({"user_lang": "", "disc": None, "resume": False, "opened_at": 0, "started": False, "paused": True, "time": 0.0,
                  "tick": time.time(), "volume": 80, "track": 0, "in_menu": True, "api_down": False,
                  "stream_silent": False, "audio_blocked": True, "unlock_blocked": 0, "fail_start": 0, "film_length": 6300,
                  # a Blu-ray's time stays at 0 for this long after the start, as while its Java program starts
                  "bd_opening": 3.0, "bd_hold_until": 0.0,
                  "bd_straight": False,  # the Blu-ray opened at a title, without its menus
                  # Quick Connect: the code an app is showing, and whether someone typed it
                  "qc_secret": None, "qc_authorized": False, "setup_needed": False, "jellyfin_login": False,
                  # every session of the player plays a disc: playing answers 409 no_free_session
                  "busy": False,
                  # the opening and credits found in the film (the "segments" task), as its status says them
                  "skip": None,
                  "more_libraries": 0,  # empty libraries added after the others, for more tabs than fit
                  # watching together: someone else (Bia) opened the disc, and whether the TV may control it
                  "others": False, "no_control": False, "together": False, "everyone": True, "control_users": []})
    del chat[:]
    # The apps' logins. "tok-test" is the one the tests start with.
    tokens.clear()
    tokens.add("tok-test")
    del log[:]


reset()


def find(disc_id):
    return next((d for d in DISCS if d["id"] == disc_id), None)


def advance():
    now = time.time()
    if state["disc"] and state["started"] and not state["paused"] and now > state["bd_hold_until"]:
        state["time"] += now - max(state["tick"], state["bd_hold_until"])
    state["tick"] = now


def vlc_ready():
    return time.time() - state["opened_at"] >= VLC_START_SECONDS


def public_disc(disc):
    out = {k: v for k, v in disc.items() if k != "mock_tracks"}
    if state.get("logos") and disc["kind"] == "dvd":  # a picture with the disc's name
        out["logo"] = "/api/cover/" + disc["id"] + "?v=1&logo=1"
    return out


def title(n, duration, chapters=None):
    return {"n": n, "duration": duration, "chapters": chapters or [0], "angles": 1,
            "video": {"codec": "MPEG-2", "standard": "NTSC", "aspect": "16:9", "width": 720, "height": 480},
            "audio": [{"codec": "AC-3", "channels": 6, "lang": "en", "kind": ""}, {"codec": "AC-3", "channels": 2, "lang": "en", "kind": "commentary"},
                      {"codec": "AC-3", "channels": 2, "lang": "es", "kind": ""}],
            "subtitles": [{"lang": "pt", "kind": ""}]}


def detail(disc):
    """GET /api/disc/<id>: the disc page. The first DVD is a film with chapters, extras and an easter egg; the first
    disc of the season has episodes; any other DVD one title with a few chapters."""
    out = public_disc(disc)
    if disc["kind"] == "cd":
        out["tracks"] = tracks_of(disc)
        return out
    out["people"] = [{"id": 1, "name": "Ada Lindqvist", "role": "", "kind": "director", "photo": None},
                     {"id": 2, "name": "Tomas Reyes", "role": "The keeper", "kind": "cast", "photo": "/api/cover/" + disc["id"] + "?v=1"},
                     {"id": 3, "name": "Mira Okafor", "role": "The visitor", "kind": "cast", "photo": None}]
    if disc.get("format") == "bluray":
        return out
    episodes = None
    if disc["id"] == "d00000000001":
        titles = [title(1, 6300, [0, 600, 1500, 2400, 3600, 6299]), title(2, 900), title(3, 12), title(4, 120)]
        thumbs = {"t1c1": "/api/cover/d00000000001?v=1", "t1c2": "/api/cover/d00000000002?v=1"}
    elif disc["id"] == "d00000000014":
        titles = [title(n, 1500, [0, 500, 1000]) for n in (1, 2, 3)] + [title(4, 4500)]
        episodes = {"list": [{"title": n, "episode": n, "duration": 1500, "name": ["Pilot", "Stuck", "Going Up"][n - 1], "overview": ""}
                             for n in (1, 2, 3)], "play_all": 4, "season": [], "by_hand": False}
        out["credits"] = ["tvdb"]  # its episodes came from TheTVDB
        thumbs = {}
    else:
        titles = [title(1, 5400, [0, 900, 1800, 2700])]
        thumbs = {}
    out["dvd"] = {"titles": titles, "main": 4 if episodes else 1, "episodes": episodes, "thumbs": thumbs,
                  "thumbs_pending": 0, "menu_languages": ["en"] if disc["id"] == "d00000000002" else ["en", "pt"]}
    out["langs"] = langs.get(disc["id"], {"menu": "", "audio": "", "subtitles": ""})
    out["default_langs"] = {"menu": "", "audio": "pt", "subtitles": ""}
    return out


PEOPLE = {
    1: {"name": "Ada Lindqvist", "birthday": "1961-03-14", "place_of_birth": "Uppsala, Sweden", "photo": None,
        "biography": "A director of quiet films about weather and the people who wait for it.",
        "discs": [{"id": "d00000000001", "role": "", "kind": "director"}, {"id": "d00000000006", "role": "", "kind": "director"}]},
    2: {"name": "Tomas Reyes", "birthday": "1970-08-02", "place_of_birth": "Valparaíso, Chile", "photo": "/api/cover/d00000000003?v=1",
        "biography": "An actor of the stage first, then of the screen.",
        "discs": [{"id": "d00000000001", "role": "The keeper", "kind": "cast"}, {"id": "d00000000003", "role": "Captain Orr", "kind": "cast"},
                  {"id": "d00000000099", "role": "A disc the account does not see", "kind": "cast"}]},
    3: {"name": "Mira Okafor", "birthday": None, "place_of_birth": None, "photo": None, "biography": "",
        "discs": [{"id": "d00000000001", "role": "The visitor", "kind": "cast"}]},
}


def person(pid):
    p = PEOPLE.get(pid)
    if not p:
        return None
    return dict(p, id=pid, deathday=None, department="Acting", imdb_id=None)


def tracks_of(disc):
    return [{"n": i + 1, "title": t[0], "artist": disc.get("artist", ""), "start": sum(x[1] for x in disc["mock_tracks"][:i]), "length": t[1]}
            for i, t in enumerate(disc["mock_tracks"])]


def status():
    disc = state["disc"]
    if not disc:
        return {"state": "idle"}
    if not vlc_ready():
        return {"state": "offline"}
    advance()
    out = disc_status(disc)
    if disc.get("format") == "bluray":
        out["menus"] = [] if state["bd_straight"] else ["title", "popup"]
    if state.get("queue") is not None:
        playable = [i for i, it in enumerate(queue_items()) if not it.get("missing")]
        out["disc"] = disc["id"]
        out["playlist"] = {"id": PLAYLIST["id"], "name": PLAYLIST["name"], "index": playable.index(state["queue"]),
                           "pos": state["queue"], "count": len(playable)}
        if state.get("mix_items"):
            out["playlist"].update({"id": 0, "name": state["mix_name"], "mix": {"by": "artist", "value": "x", "radio": False}})
    return out


def disc_status(disc):
    vlc_state = "paused" if state["paused"] else "playing"
    if disc["kind"] == "cd":
        tracks = disc["mock_tracks"]
        state["track"] = min(state["track"], len(tracks) - 1)
        length = tracks[state["track"]][1]
        return {"state": vlc_state, "kind": "cd", "volume": state["volume"], "track": state["track"], "tracks": len(tracks),
                "time": int(state["time"]), "length": length, "abs": int(state["time"])}
    if disc.get("format") == "bluray":
        # A Blu-ray reports title 1 everywhere, and the background of its menu is a long video.
        return {"state": vlc_state, "time": int(state["time"]), "length": 3908 if state["in_menu"] else state["film_length"],
                "volume": state["volume"], "chapter": 0, "title": 1,
                "audio": [{"id": 4352, "name": "Track 1 - [English]"}],
                "subtitles": [{"id": -1, "name": "Disable"}, {"id": 4608, "name": "Track 1 - [English]"}]}
    # A real disc's menu reports title 0 and a short duration, not "no duration".
    out = {"state": vlc_state, "time": int(state["time"]) % 190 if state["in_menu"] else int(state["time"]),
            "length": 190 if state["in_menu"] else state["film_length"],
            "volume": state["volume"], "chapter": 0 if state["in_menu"] else 3, "title": 0 if state["in_menu"] else 1,
            "audio": [{"id": 1, "name": "English"}, {"id": 2, "name": "Portuguese"}],
            "subtitles": [{"id": -1, "name": "Disable"}, {"id": 3, "name": "English"}, {"id": 4, "name": "Portuguese"}]}
    if state["skip"] and not state["in_menu"]:
        out["skip"] = state["skip"]
    return out


def command(action, value):
    log.append({"action": action, "value": value})
    disc = state["disc"]
    if not disc:
        return 409, {"error": "nothing is playing"}
    if state["no_control"] and action not in ("start", "resume_apply"):
        return 403, {"error": "Only who controls this session can do that", "code": "not_in_control"}
    if not vlc_ready():
        return 503, {"error": "VLC is not ready"}
    advance()
    if action in ("playlist_next", "playlist_prev"):
        playable = [i for i, it in enumerate(queue_items()) if not it.get("missing")]
        if state.get("queue") is None:
            return 409, {"error": "No playlist is playing", "code": "no_playlist"}
        at = playable.index(state["queue"]) + (1 if action == "playlist_next" else -1)
        if at < 0 or at >= len(playable):
            return 409, {"error": "There is no other item", "code": "playlist_edge"}
        open_queue(playable[at])
        return 200, {"ok": True}
    elif action == "start":
        if state["fail_start"] > 0:
            state["fail_start"] -= 1
            return 503, {"error": "VLC is not ready"}
        state["started"] = True
        state["paused"] = False
        if disc.get("format") == "bluray":
            state["bd_hold_until"] = time.time() + state["bd_opening"]
    elif action == "resume_apply":
        if state["resume"] and disc["resume"]:
            state["time"] = float(disc["resume"]["time"])
            state["in_menu"] = False
            if disc["kind"] == "cd":
                state["track"] = disc["resume"].get("track", 1) - 1
                state["time"] = float(disc["resume"].get("track_time", 0))
    elif action == "toggle":
        state["paused"] = not state["paused"]
    elif action == "seek":
        state["time"] = float(value)
    elif action == "volume":
        state["volume"] = int(value)
    elif action == "track":
        state["track"] = int(value)
        state["time"] = 0.0
    elif action in ("chapter_next", "track_next") and disc["kind"] == "cd":
        state["track"] += 1
        state["time"] = 0.0
    elif action == "skip":
        part = state["skip"] and not state["in_menu"] and state["skip"].get(value)
        if not part:
            return 409, {"error": "Nothing to skip here", "code": "nothing_to_skip"}
        state["time"] = float(part[1] if value == "intro" else state["film_length"] - 1)
    elif action == "nav" and value == "activate":
        state["in_menu"] = False
    elif action == "return" and disc.get("format") == "bluray":
        return 400, {"error": "Use the menu button: on a Blu-ray it opens the disc's pop-up menu"}
    elif action == "menu" and disc.get("format") == "bluray":
        pass  # the disc's pop-up menu, over the film
    elif action == "return":
        state["in_menu"] = True
    elif action == "menu":
        state["in_menu"] = True
    elif action not in ("chapter_next", "chapter_prev", "track_prev", "audio", "subtitle", "nav"):
        return 400, {"error": "unknown action"}
    return 200, {"ok": True}


def cover_svg(disc):
    size = (300, 300) if disc["kind"] == "cd" else (300, 450)
    color = COLORS[hash(disc["id"]) % len(COLORS)]
    words, line, lines = disc["title"].split(), "", []
    for word in words:
        if len(line) + len(word) > 15:
            lines.append(line)
            line = ""
        line = (line + " " + word).strip()
    lines.append(line)
    text = "".join('<text x="24" y="%d" font-family="Georgia,serif" font-size="30" fill="#fff">%s</text>' % (70 + i * 38, l.replace("&", "&amp;"))
                   for i, l in enumerate(lines))
    return ('<svg xmlns="http://www.w3.org/2000/svg" width="%d" height="%d"><rect width="100%%" height="100%%" fill="%s"/>'
            '<circle cx="%d" cy="%d" r="90" fill="#ffffff" opacity=".1"/>%s</svg>' % (size[0], size[1], color, size[0] - 60, size[1] - 70, text))


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def send_bytes(self, code, body, kind):
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        # The real server answers every origin; only a login's token lets one do anything.
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.end_headers()
        self.wfile.write(body)

    def send_json(self, code, data):
        self.send_bytes(code, json.dumps(data).encode(), "application/json")

    def read_json(self):
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b""
        try:
            return json.loads(raw or b"{}")
        except ValueError:
            return {}

    def send_file(self, relative):
        path = os.path.normpath(os.path.join(ROOT, relative))
        if not path.startswith(ROOT) or not os.path.isfile(path):
            self.send_json(404, {"error": "not found"})
            return
        with open(path, "rb") as handle:
            body = handle.read()
        self.send_bytes(200, body, mimetypes.guess_type(path)[0] or "application/octet-stream")

    def drop_if_down(self, path):
        if state["api_down"] and path.startswith("/api/"):
            self.close_connection = True
            self.connection.close()
            return True
        return False

    def token(self):
        auth = self.headers.get("Authorization") or ""
        return auth[7:].strip() if auth.lower().startswith("bearer ") else ""

    def refuse_login(self, path):
        """Every call under /api/ needs a login's token, but those an app makes to log in. Covers also take the
        media token in their URL (?t=), as <img> sends no header."""
        if not path.startswith("/api/") or path.startswith(OPEN):
            return False
        if self.token() in tokens:
            return False
        if path.startswith("/api/cover/") and re.search(r"[?&]t=" + MEDIA_TOKEN + r"(\.\d+)?(&|$)", self.path):
            return False
        log.append({"action": "refused", "value": path})
        self.send_json(401, {"error": "Log in first", "code": "login_required"})
        return True

    def do_OPTIONS(self):
        self.send_bytes(204, b"", "text/plain")

    def do_GET(self):
        path = self.path.split("?")[0]
        if self.server.server_port == STREAM_PORT:
            self.send_file("tools/mock_stream.html")
            return
        with lock:
            if self.drop_if_down(path):
                return
            if self.refuse_login(path):
                return
            if path == "/api/info":
                self.send_json(200, {"product": "StreamISO", "version": "mock", "id": "mock-server", "name": "Mock server",
                                     "setup_needed": state["setup_needed"], "jellyfin_login": state["jellyfin_login"]})
            elif path == "/api/me":
                self.send_json(200, dict(USER, lang=state["user_lang"]))
            elif path == "/api/discs":
                playing = state["disc"]["id"] if state["disc"] else None
                media = MEDIA_TOKEN
                if state.get("renew_media"):  # a new one at each answer, as a server may give
                    state["renew_media"] += 1
                    media += ".%d" % state["renew_media"]
                self.send_json(200, {"discs": [public_disc(d) for d in DISCS], "genres": [], "media_token": media,
                                     "media_dir": "/media", "tmdb": False, "playing": playing,
                                     "libraries": LIBRARIES + [dict(LIBRARIES[0], name="Library number %d" % (n + 1), id="more%d" % n)
                                                               for n in range(state["more_libraries"])],
                                     "because": state.get("because", [])})
            elif path == "/api/artist":
                name = unquote((re.search(r"[?&]name=([^&]*)", self.path) or [None, ""])[1])
                log.append({"action": "artist", "value": name})
                self.send_json(200, dict(ARTIST, name=name) if "venn" in name.lower() else {"name": name, "mbid": "", "type": "", "area": "",
                               "begin_area": "", "begin": "", "end": "", "ended": False, "disambiguation": "", "genres": [], "about": "",
                               "about_url": "", "photo": ""})
            elif re.match(r"^/api/disc/[^/]+/album$", path):
                about = "Copper and Rain was recorded in one night." if path.split("/")[3] == "c00000000002" else ""
                self.send_json(200, {"artists": [], "about": about, "about_url": ""})
            elif re.match(r"^/api/disc/[^/]+/lyrics/\d+$", path):
                n = int(path.rsplit("/", 1)[1])
                log.append({"action": "lyrics", "value": path.split("/")[3] + ":" + str(n)})
                if n in LYRICS:
                    self.send_json(200, dict(LYRICS[n], n=n, source="LRCLIB"))
                elif n == 4:
                    self.send_json(404, {"error": "No lyrics", "code": "no_lyrics"})
                else:
                    self.send_json(502, {"error": "LRCLIB does not answer", "code": "lyrics_unavailable"})
            elif re.match(r"^/api/person/\d+$", path):
                p = person(int(path.rsplit("/", 1)[1]))
                self.send_json(200, p) if p else self.send_json(404, {"error": "no such person", "code": "no_such_person"})
            elif re.match(r"^/api/disc/[^/]+$", path):
                disc = find(path.rsplit("/", 1)[1])
                self.send_json(200, detail(disc)) if disc else self.send_json(404, {"error": "no such disc", "code": "no_such_disc"})
            elif path.startswith("/api/quickconnect/"):
                if path.rsplit("/", 1)[1] != state["qc_secret"]:
                    self.send_json(404, {"error": "The Quick Connect request expired", "code": "no_such_request"})
                elif not state["qc_authorized"]:
                    self.send_json(200, {"authorized": False})
                else:
                    state.update({"qc_secret": None, "qc_authorized": False})
                    self.send_json(200, dict(self.login("quick_connect"), authorized=True))
            elif path.startswith("/api/cover/"):
                time.sleep(state.get("slow_covers", 0))
                disc = find(path.rsplit("/", 1)[1])
                self.send_bytes(200, cover_svg(disc).encode(), "image/svg+xml") if disc else self.send_json(404, {"error": "no disc"})
            elif path == "/api/sessions/2":
                disc = state["disc"]
                self.send_json(200, {"id": "2", "disc": {"id": disc["id"], "title": disc["title"], "kind": disc["kind"]} if disc else None,
                                     "opened_by": None, "viewers": [], "player": self.player_info()})
            elif path == "/api/sessions":
                self.send_json(200, {"sessions": [session_view()] if state["disc"] else []})
            elif path == "/api/sessions/2/group":
                after = int((re.search(r"[?&]after=(\d+)", self.path) or [None, "0"])[1])
                group = dict(session_view(), control={"everyone": state["everyone"] and not state["no_control"],
                                                      "users": [BIA for uid in state["control_users"] if uid == BIA["id"]]},
                             can_control=not state["no_control"], can_set_control=not state["others"], can_switch=not state["others"],
                             messages=[m for m in chat if m["id"] > after],
                             last=chat[-1]["id"] if chat else 0, reactions=REACTIONS)
                self.send_json(200, group)
            elif path == "/api/sessions/2/status":
                self.send_json(200, status())
            elif path == "/api/playlists":
                self.send_json(200, {"playlists": [] if state.get("no_playlists") else [playlist_view(False)]})
            elif path == "/api/playlists/" + PLAYLIST["id"]:
                self.send_json(200, playlist_view(True))
            elif path.startswith("/api/playlists/"):
                self.send_json(404, {"error": "no such playlist", "code": "no_such_playlist"})
            elif path == "/healthz":
                self.send_json(200, {"ok": True, "version": "mock"})
            elif path == "/_mock/log":
                self.send_json(200, {"log": log, "state": {k: v for k, v in state.items() if k != "disc"}})
            elif path == "/_mock/stream-config":
                self.send_json(200, {"silent": state["stream_silent"], "audio_blocked": state["audio_blocked"],
                                     "unlock_blocked": state["unlock_blocked"]})
            elif path == "/":
                self.send_json(200, {"app": "/app/", "tests": "/tests/"})
            else:
                relative = path.lstrip("/")
                if relative.endswith("/") or relative in ("app", "tests"):
                    relative = relative.rstrip("/") + "/index.html"
                self.send_file(relative)

    def login(self, how):
        token = "tok-%d" % (len(tokens) + 1)
        tokens.add(token)
        log.append({"action": "login", "value": how})
        return {"token": token, "user": dict(USER, lang=state["user_lang"]), "media_token": MEDIA_TOKEN}

    def player_info(self):
        host = self.headers.get("Host", "localhost").split(":")[0]
        disc = state["disc"]
        info = {"url": "http://%s:%d/?usr=tv&pwd=neko&cast=1" % (host, STREAM_PORT), "title": None, "id": None,
                "kind": "dvd", "resume": False, "resume_at": None}
        if disc:
            info.update({"title": disc["title"], "id": disc["id"], "kind": disc["kind"], "format": disc.get("format"), "resume": bool(state["resume"] and disc["resume"]),
                         "resume_at": disc["resume"]["time"] if state["resume"] and disc["resume"] else None})
            # What the server says of every disc, for the splash while it opens.
            info.update({"name": disc["title"], "year": disc.get("year"), "season": disc.get("season"), "disc": disc.get("disc"),
                         "cover": "/api/cover/" + disc["id"] + "?v=1", "cover_fill": bool(disc.get("cover_fill"))})
            if disc["kind"] == "cd":
                info.update({"artist": disc["artist"], "tracks": tracks_of(disc)})
        return info

    def do_POST(self):
        path = self.path.split("?")[0]
        body = self.read_json()
        with lock:
            if self.drop_if_down(path):
                return
            if self.refuse_login(path):
                return
            match = re.match(r"^/api/play/([^/]+)$", path)
            if match and state["busy"]:
                self.send_json(409, {"error": "Every session of the player is playing a disc: stop one first", "code": "no_free_session"})
                return
            if match:
                disc = find(match.group(1))
                if not disc:
                    self.send_json(404, {"error": "no such disc"})
                    return
                state.update({"disc": disc, "resume": bool(body.get("resume")), "opened_at": time.time(), "started": False,
                              "paused": True, "time": 0.0, "track": 0, "in_menu": True, "tick": time.time(),
                              "together": bool(body.get("together")), "queue": None, "mix_items": None})
                played = {"id": disc["id"], "resume": bool(body.get("resume"))}
                for key in ("title", "chapter", "together"):
                    if key in body:
                        played[key] = body[key]
                log.append({"action": "play", "value": played})
                self.send_json(200, {"session": "2", "player_url": "/player?session=2", "title": disc["title"], "kind": disc["kind"]})
            elif path == "/api/playlists/" + PLAYLIST["id"] + "/play":
                start = int(body.get("from") or 0)
                at = next((i for i, it in enumerate(PLAYLIST["items"]) if i >= start and not it.get("missing")), None)
                if at is None:
                    self.send_json(409, {"error": "Nothing in the playlist can play", "code": "playlist_empty"})
                    return
                state["mix_items"] = None
                open_queue(at)
                log.append({"action": "playlist_play", "value": {"id": PLAYLIST["id"], "from": start}})
                self.send_json(200, {"session": "2", "player_url": "/player?session=2", "title": state["disc"]["title"],
                                     "kind": state["disc"]["kind"]})
            elif path == "/api/mix/play":
                log.append({"action": "mix_play", "value": body})
                if state.get("empty_mix"):
                    self.send_json(404, {"error": "No CD of the library has that", "code": "empty_mix"})
                    return
                state["mix_items"] = MIX
                state["mix_name"] = ("Radio: " if body.get("radio") else "Mix: ") + str(body.get("value"))
                open_queue(0)
                self.send_json(200, {"session": "2", "player_url": "/player?session=2", "title": state["disc"]["title"], "kind": "cd"})
            elif re.match(r"^/api/disc/[^/]+/resume/clear$", path):
                disc = find(path.split("/")[3])
                if not disc:
                    self.send_json(404, {"error": "no such disc"})
                    return
                disc["resume"] = None
                log.append({"action": "resume_clear", "value": disc["id"]})
                self.send_json(200, {"ok": True})
            elif re.match(r"^/api/disc/[^/]+/(watched|favorite)$", path):
                disc = find(path.split("/")[3])
                field = path.rsplit("/", 1)[1]
                if not disc:
                    self.send_json(404, {"error": "no such disc"})
                    return
                if state.get("refuse_marks"):
                    self.send_json(500, {"error": "could not save"})
                    return
                disc[field] = bool(body.get(field))
                log.append({"action": field, "value": {"id": disc["id"], field: disc[field]}})
                self.send_json(200, {"ok": True})
            elif path == "/api/auth/token":
                if str(body.get("username", "")).strip().lower() == "ana" and body.get("password") == "secret":
                    log.append({"action": "device", "value": body.get("device")})
                    self.send_json(200, self.login("password"))
                else:
                    self.send_json(401, {"error": "Wrong username or password", "code": "wrong_login"})
            elif path == "/api/auth/logout":
                tokens.discard(self.token())
                log.append({"action": "logout", "value": None})
                self.send_json(200, {"ok": True})
            elif path == "/api/quickconnect":
                state.update({"qc_secret": "qc-%d" % int(time.time() * 1000), "qc_authorized": False})
                log.append({"action": "quick_connect", "value": body.get("device")})
                self.send_json(200, {"code": "123456", "secret": state["qc_secret"], "expires": int(time.time()) + 300})
            elif path == "/api/sessions/2/chat":
                if not state["disc"]:
                    self.send_json(409, {"error": "nothing is playing", "code": "nothing_playing"})
                    return
                if not state["together"]:
                    self.send_json(409, {"error": "Watching together is off", "code": "together_off"})
                    return
                message = say({"id": 1, "name": "Ana"}, body.get("text"), body.get("reaction"))
                log.append({"action": "chat", "value": body.get("reaction") or body.get("text")})
                self.send_json(200, message)
            elif path == "/_mock/watching":
                # Bia opened a disc and watches it: playing, past its menu
                state.update({"disc": find(body.get("id")), "others": True, "together": True, "resume": False, "opened_at": time.time() - 10,
                              "started": True, "paused": False, "time": 600.0, "in_menu": False, "tick": time.time()})
                self.send_json(200, {"ok": True})
            elif path == "/_mock/say":
                say(BIA, body.get("text"), body.get("reaction"))
                self.send_json(200, {"ok": True})
            elif path == "/api/sessions/2/stop":
                state.update({"disc": None, "started": False})
                log.append({"action": "stop", "value": None})
                self.send_json(200, {"ok": True})
            elif path == "/api/sessions/2/hls":
                log.append({"action": "plain_video", "value": None})
                self.send_json(200, {"url": "/_mock/plain.m3u8"})
            elif path == "/api/sessions/2/command":
                code, answer = command(body.get("action"), body.get("value"))
                self.send_json(code, answer)
            elif path == "/_mock/quick-connect":
                # someone typed the code on their phone
                state["qc_authorized"] = bool(state["qc_secret"])
                self.send_json(200, {"ok": state["qc_authorized"]})
            elif path == "/_mock/reset":
                reset()
                self.send_json(200, {"ok": True})
            elif path == "/_mock/big-library":  # films enough for a TV to feel them, until the next reset
                for i in range(600):
                    title = "%s%s film" % (chr(65 + i * 26 // 600), chr(97 + i % 26))
                    DISCS.append(dict(DISCS[1], id="e%011d" % i, title=title, sort_title=title, rel="film-%d.iso" % i, label="",
                                      resume=None, watched=False, favorite=False, season=None, disc=None, collection=None, tmdb_series=None))
                self.send_json(200, {"ok": True})
            elif path == "/_mock/add-season-disc":
                # a third disc of season 1, until the next reset
                if not find("d00000000017"):
                    DISCS.append(dvd(17, "Tales from the Fifth Floor", 2018, ["Comedy"], "The lift inspector arrives.", season=1, disc=3,
                                     libraries=["Everything", "Series"]))
                self.send_json(200, {"ok": True})
            elif path == "/_mock/resume":  # the disc was watched for a while
                find(body["id"])["resume"] = {"time": body["time"], "duration": 6000, "pct": 100 * body["time"] / 6000, "title": 1}
                self.send_json(200, {"ok": True})
            elif path == "/_mock/genres":
                for d in DISCS:
                    if d["id"] in body.get("ids", []):
                        d["genres"] = body.get("genres") or []
                self.send_json(200, {"ok": True})
            elif path == "/_mock/because":
                state["because"] = body.get("rows") or []
                self.send_json(200, {"ok": True})
            elif path == "/_mock/collection":
                for d in DISCS:
                    if d["id"] in body.get("ids", []):
                        d["collection"] = body.get("collection")
                self.send_json(200, {"ok": True})
            elif path == "/_mock/set":
                state.update(body)
                self.send_json(200, {"ok": True})
            elif path == "/_mock/clear-log":
                del log[:]
                self.send_json(200, {"ok": True})
            else:
                self.send_json(404, {"error": "not found"})


def do_PUT(self):
    path = self.path.split("?")[0]
    body = self.read_json()
    with lock:
        if self.refuse_login(path):
            return
        match = re.match(r"^/api/disc/([^/]+)/langs$", path)
        if path == "/api/sessions/2/together":
            state.update({"together": bool(body.get("on")), "everyone": True, "control_users": []})
            log.append({"action": "together", "value": bool(body.get("on"))})
            self.send_json(200, {"ok": True})
        elif path == "/api/sessions/2/control":
            state.update({"everyone": bool(body.get("everyone")), "control_users": list(body.get("users") or [])})
            log.append({"action": "control", "value": {"everyone": state["everyone"], "users": state["control_users"]}})
            self.send_json(200, {"ok": True})
        elif match and find(match.group(1)):
            langs[match.group(1)] = {k: str(body.get(k, "")) for k in ("menu", "audio", "subtitles")}
            log.append({"action": "langs", "value": dict(langs[match.group(1)], id=match.group(1))})
            self.send_json(200, {"ok": True})
        else:
            self.send_json(404, {"error": "not found"})


Handler.do_PUT = do_PUT


def main():
    servers = [ThreadingHTTPServer(("0.0.0.0", port), Handler) for port in (API_PORT, STREAM_PORT)]
    threading.Thread(target=servers[1].serve_forever, daemon=True).start()
    print("Mock StreamISO: http://localhost:%d/app/  tests: http://localhost:%d/tests/" % (API_PORT, API_PORT), flush=True)
    servers[0].serve_forever()


if __name__ == "__main__":
    main()
