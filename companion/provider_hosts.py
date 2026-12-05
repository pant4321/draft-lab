"""Companion lookup hosts supplied by the build or the source environment."""

import json
import os
from pathlib import Path
import re
import sys


CONFIG_FILE = "provider-hosts.json"
BUILD_HOST_VAR = "DRAFTEDGE_BUILD_HOST"
CURRENT_GAME_HOST_VAR = "DRAFTEDGE_CURRENT_GAME_HOST"
_DNS_LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
_HOSTNAME = re.compile(rf"(?:{_DNS_LABEL}\.)+{_DNS_LABEL}")


def provider_host(settings, name):
    value = settings.get(name, "")
    host = value.strip().lower() if isinstance(value, str) else ""
    return host if len(host) <= 253 and _HOSTNAME.fullmatch(host) else None


def load_provider_settings():
    if not getattr(sys, "frozen", False):
        return os.environ
    try:
        settings = json.loads(Path(__file__).with_name(CONFIG_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return settings if isinstance(settings, dict) else {}


_settings = load_provider_settings()
BUILD_HOST = provider_host(_settings, BUILD_HOST_VAR)
CURRENT_GAME_HOST = provider_host(_settings, CURRENT_GAME_HOST_VAR)
