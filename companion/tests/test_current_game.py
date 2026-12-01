import json
import unittest

from companion.current_game import parse_lookup, published_draft


def live_game():
    return {
        "game_map": "SUMMONERS_RIFT",
        "game_type": {"game_type": "SOLORANKED"},
        "game_id": "private-game-id",
        "teamsData": {
            side: {"participants": [
                {"champion_id": i, "game_name": "Example" if i == 7 else "Anonymous",
                 "tagline": "NA1" if i == 7 else None, "puuid": "P" * 78 if i == 7 else None}
                for i in range(first, first + 5)
            ], "banned_champions": [{"key": "wukong"}, {"key": ""}, {"key": "aatrox"}]}
            for side, first in (("blueTeam", 1), ("redTeam", 6))
        },
    }


def page(data):
    flight = "1:" + json.dumps(["$", "component", None, {"data": data}]) + "\n"
    return "".join(f"<script>self.__next_f.push({json.dumps([1, chunk])})</script>"
                   for chunk in (flight[:55], flight[55:]))


class CurrentGameTests(unittest.TestCase):
    def test_public_page_retains_only_champions_and_bans_from_the_requested_side(self):
        data = published_draft(page(live_game()), "example", "na1")
        self.assertEqual(data, {"focus": 7, "allies": [6, 7, 8, 9, 10],
                                "enemies": [1, 2, 3, 4, 5], "bans": ["wukong", "aatrox"]})

    def test_hidden_player_incomplete_roster_and_unsupported_game_are_unavailable(self):
        data = live_game()
        self.assertIsNone(published_draft(page(data), "No match", "NA1"))
        data["teamsData"]["redTeam"]["participants"][1]["puuid"] = None
        self.assertIsNone(published_draft(page(data), "Example", "NA1"))
        data = live_game()
        data["teamsData"]["blueTeam"]["participants"].pop()
        self.assertIsNone(published_draft(page(data), "Example", "NA1"))
        data = live_game()
        data["game_type"]["game_type"] = "CUSTOM"
        self.assertIsNone(published_draft(page(data), "Example", "NA1"))
        self.assertIsNone(published_draft(page(None), "Example", "NA1"))

    def test_lookup_accepts_a_full_riot_id_on_a_supported_server(self):
        self.assertEqual(parse_lookup({"riotId": " Éclair One#NA1 ", "platform": "na1"}),
                         ("Éclair One", "NA1", "na"))
        for invalid in ({"riotId": "Example"}, {"riotId": "Example#NA/1"}, {"platform": "other.example"}):
            with self.assertRaises(ValueError):
                parse_lookup({"riotId": "Example#NA1", "platform": "na1", **invalid})
