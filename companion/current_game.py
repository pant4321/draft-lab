"""Read a draft from a public in-game lookup page."""

from html.parser import HTMLParser
import json
import re
import threading
import time
import unicodedata
from urllib.error import HTTPError
from urllib.parse import quote
from urllib.request import HTTPRedirectHandler, Request, build_opener

from companion.provider_hosts import CURRENT_GAME_HOST


REGIONS = {
    "na1": "na", "euw1": "euw", "eun1": "eune", "kr": "kr", "br1": "br", "jp1": "jp",
    "la1": "lan", "la2": "las", "oc1": "oce", "ru": "ru", "sg2": "sg", "tw2": "tw",
    "tr1": "tr", "vn2": "vn",
}
DRAFT_QUEUES = {"SOLORANKED", "FLEXRANKED", "NORMAL", "NORMALDRAFT", "NORMAL_DRAFT", "DRAFT"}
MAX_PAGE_BYTES = 6 * 1024 * 1024
SCRIPT_PREFIX = "self.__next_f.push("
_lookup = threading.Lock()
_retry_at = 0.0


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class PageScripts(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.chunks = []

    def handle_data(self, data):
        if data.startswith(SCRIPT_PREFIX) and data.endswith(")"):
            frame = json.loads(data[len(SCRIPT_PREFIX):-1])
            if isinstance(frame, list) and len(frame) == 2 and frame[0] == 1 and isinstance(frame[1], str):
                self.chunks.append(frame[1])


class LookupErrorCode(Exception):
    def __init__(self, code, status):
        super().__init__(code)
        self.code = code
        self.status = status


def parse_lookup(payload):
    if (not isinstance(payload, dict) or set(payload) != {"riotId", "platform"}
            or not isinstance(payload["riotId"], str)):
        raise ValueError("Invalid Riot ID.")
    platform = payload.get("platform")
    if not isinstance(platform, str) or platform not in REGIONS:
        raise ValueError("Invalid League server.")
    name, _, tag = payload["riotId"].strip().partition("#")
    name = name.strip()
    if (not 1 <= len(name) <= 40 or not 1 <= len(tag) <= 12
            or any(unicodedata.category(char)[0] not in "LMN" and unicodedata.category(char) != "Zs" for char in name)
            or any(unicodedata.category(char)[0] not in "LMN" for char in tag)):
        raise ValueError("Invalid Riot ID.")
    return name, tag, REGIONS[platform]


def game_objects(html):
    parser = PageScripts()
    parser.feed(html)
    parser.close()
    if not parser.chunks:
        raise ValueError("In-game data is unavailable.")
    for line in "".join(parser.chunks).splitlines():
        _, _, payload = line.partition(":")
        if not payload.startswith(("[", "{")) or '"teamsData"' not in payload:
            continue
        values = [json.loads(payload)]
        while values:
            value = values.pop()
            if isinstance(value, list):
                values.extend(value)
            elif isinstance(value, dict):
                if "teamsData" in value:
                    yield value
                else:
                    values.extend(value.values())


def pick_id(participant):
    value = participant.get("champion_id") if isinstance(participant, dict) else None
    return value if type(value) is int and 0 < value < 1_000_000 else None


def published_draft(html, name, tag):
    for game in game_objects(html):
        mode = game.get("game_type")
        queue = mode.get("game_type") if isinstance(mode, dict) else None
        teams = game["teamsData"]
        if (game.get("game_map") != "SUMMONERS_RIFT" or not isinstance(queue, str)
                or queue not in DRAFT_QUEUES or not isinstance(teams, dict)):
            continue
        blue, red = (teams.get(key) for key in ("blueTeam", "redTeam"))
        if not isinstance(blue, dict) or not isinstance(red, dict):
            continue
        participants = [team.get("participants") for team in (blue, red)]
        if any(not isinstance(team, list) or len(team) != 5 for team in participants):
            continue
        picks = [[pick_id(player) for player in team] for team in participants]
        ids = picks[0] + picks[1]
        if None in ids or len(set(ids)) != 10:
            continue
        matches = [(i, player["champion_id"]) for i, team in enumerate(participants) for player in team
                   if isinstance(player.get("game_name"), str) and isinstance(player.get("tagline"), str)
                   and isinstance(player.get("puuid"), str) and len(player["puuid"]) == 78
                   and player["game_name"].casefold() == name.casefold()
                   and player["tagline"].casefold() == tag.casefold()]
        if len(matches) != 1:
            continue
        side, focus = matches[0]
        bans = []
        for team in (blue, red):
            rows = team.get("banned_champions")
            if isinstance(rows, list):
                bans.extend(ban["key"] for ban in rows[:5]
                            if isinstance(ban, dict) and isinstance(ban.get("key"), str)
                            and re.fullmatch(r"[a-z0-9]{1,32}", ban["key"], re.IGNORECASE | re.ASCII))
        return {"focus": focus, "allies": picks[side], "enemies": picks[1 - side], "bans": list(dict.fromkeys(bans))}
    return None


def find_live_game(name, tag, region):
    global _retry_at
    if not CURRENT_GAME_HOST:
        raise LookupErrorCode("unavailable", 502)
    if not _lookup.acquire(blocking=False):
        raise LookupErrorCode("rate_limited", 429)
    try:
        if time.monotonic() < _retry_at:
            raise LookupErrorCode("rate_limited", 429)
        slug = quote(f"{name}-{tag}", safe="")
        request = Request(f"https://{CURRENT_GAME_HOST}/lol/summoners/{region}/{slug}/ingame", headers={
            "User-Agent": "DraftEdge-Companion/1.0", "Accept": "text/html",
        })
        try:
            with build_opener(NoRedirect).open(request, timeout=7) as response:
                body = response.read(MAX_PAGE_BYTES + 1)
        except HTTPError as error:
            with error:
                if error.code == 404:
                    raise LookupErrorCode("no_current_game", 404) from None
                if error.code == 429:
                    retry = error.headers.get("Retry-After", "")
                    _retry_at = time.monotonic() + (int(retry) if re.fullmatch(r"\d{1,5}", retry) else 60)
                    raise LookupErrorCode("rate_limited", 429) from None
                raise LookupErrorCode("unavailable", 502) from None
        if len(body) > MAX_PAGE_BYTES:
            raise LookupErrorCode("unavailable", 502)
        game = published_draft(body.decode("utf-8"), name, tag)
        if game is None:
            raise LookupErrorCode("no_current_game", 404)
        return game
    finally:
        _lookup.release()
