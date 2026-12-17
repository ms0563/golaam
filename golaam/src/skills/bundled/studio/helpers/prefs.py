"""Studio defaults, chosen in the web UI and read here.

WHY THIS EXISTS AS A FILE RATHER THAN AS PROMPT TEXT.

The web UI can hand settings straight to a research run, because that path is
JavaScript calling JavaScript. Studio is not that shape: you type
`/studio-short`, the MODEL reads the skill, writes a script, picks footage and
eventually calls these helpers. A setting mentioned only in the prompt has to
survive that whole trip, and "the model usually honours it" is not a contract
— it is the failure mode where a setting looks applied and silently is not.

So the browser writes this file and the helpers read it. The model does not
have to cooperate: if the helper runs at all, the preference applies.

PRECEDENCE, deliberately:

    explicit CLI flag  >  prefs.json  >  the helper's own default

An argument the model passed on purpose always wins — it usually passed it
because the conversation called for it, which is exactly the judgement the
settings panel is not trying to replace. prefs.json only fills in what nobody
asked for.

Settings configure the machinery. They never make the decisions.
"""

from __future__ import annotations

import json
import os
from pathlib import Path


def studio_dir() -> Path:
    configured = os.environ.get("GOLAAM_CONFIG_DIR")
    home = Path(configured) if configured else Path.home() / ".golaam-next"
    return home / "studio"


def prefs_path() -> Path:
    return studio_dir() / "prefs.json"


def load() -> dict:
    """Read prefs.json. Always returns a dict — never raises.

    A missing file is the normal case (nobody has opened the settings panel),
    and a corrupt one must not take a render down with it: the helper's own
    defaults are all perfectly good. Failing loudly here would turn a cosmetic
    preference into a broken feature.
    """
    try:
        data = json.loads(prefs_path().read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def explicitly_set(parser, argv=None) -> set[str]:
    """Which dests the caller actually passed on the command line.

    Comparing the parsed value against the default CANNOT answer this, and the
    failure is silent: `--width 1080` where the default is also 1080 looks
    identical to an untouched default, so a pref of 1920 would override an
    explicit flag. Measured — that is exactly what happened before this
    function existed.

    So parse a second time against a parser whose defaults are all None. What
    comes back non-None is what was really typed.
    """
    import argparse

    probe = argparse.ArgumentParser(add_help=False)
    for action in parser._actions:
        if not action.option_strings or action.dest == "help":
            continue
        kwargs: dict = {"dest": action.dest, "default": None}
        if isinstance(action, argparse._StoreTrueAction):
            kwargs["action"] = "store_const"
            kwargs["const"] = True
        elif isinstance(action, argparse._StoreFalseAction):
            kwargs["action"] = "store_const"
            kwargs["const"] = False
        elif isinstance(action, argparse._AppendAction):
            kwargs["action"] = "append"
        else:
            kwargs["nargs"] = action.nargs
            kwargs["type"] = action.type
        try:
            probe.add_argument(*action.option_strings, **kwargs)
        except (TypeError, ValueError, argparse.ArgumentError):
            continue
    try:
        seen, _ = probe.parse_known_args(argv)
    except SystemExit:
        return set()
    return {d for d, v in vars(seen).items() if v is not None}


def apply(args, mapping: dict[str, str], parser=None, argv=None) -> list[str]:
    """Fill in argparse values the caller did not set explicitly.

    `mapping` is {prefs key: argparse dest}. Returns the names actually
    applied, so a helper can report them — a setting that changed the output
    without saying so is the thing this whole file exists to avoid.
    """
    prefs = load()
    if not prefs:
        return []

    applied: list[str] = []
    explicit = explicitly_set(parser, argv) if parser is not None else set()

    for key, dest in mapping.items():
        if key not in prefs or not hasattr(args, dest):
            continue
        current = getattr(args, dest)
        # An explicit flag always wins — the model passed it on purpose.
        if dest in explicit:
            continue
        value = prefs[key]
        if value is None or value == "":
            continue
        try:
            if isinstance(current, bool):
                value = bool(value)
            elif isinstance(current, int) and not isinstance(current, bool):
                value = int(value)
            elif isinstance(current, float):
                value = float(value)
        except (TypeError, ValueError):
            continue   # a malformed pref is ignored, not fatal
        if value == current:
            continue
        setattr(args, dest, value)
        applied.append(key)

    return applied
