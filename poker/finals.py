"""London regional final winners, from Redtooth's news posts.

    python -m poker finals    # -> data/processed/finals.csv (gitignored: names)

Each Redtooth season ends with regional finals. Since mid-2017 London has
"London One" and "London Two" (and from 2024 "London Three"). The news
category "Regional Finals" (/news/?cat=3) has one post per final up to 2020
("RF London One", winner first in the results), then one post per season
listing every region's winner ("London One: Name – Pub, Town"). Three 2022-23
posts list winners without regions; for those, a winner counts if their pub
is one of our London pubs.

Winners are matched to players by cleaned name (model._norm_name), preferring
someone who played that season and at the pub the post names.
"""
from __future__ import annotations

import html
import re

import pandas as pd

from . import config
from .model import _norm_name

LIST = "/news/?cat=3&paged={}"
TAGS = ["london-one", "london-two", "london-three"]
REGION = re.compile(r"\bLondon (One|Two|Three)\b", re.I)
DASH = r"\s*[–—-]\s*"


def _text_lines(page: str) -> tuple[str, list[str]]:
    """Title and text lines of a post (up to the 'Filed in' footer)."""
    i = page.find("<h2")
    j = page.find("Filed in", i)
    body = re.sub(r"<style.*?</style>", "", page[i:j if j > 0 else None], flags=re.S)
    body = re.sub(r"<(br|p|div|dd|dt|li|figcaption|h\d|tr)\b[^>]*>", "\n", body, flags=re.I)
    lines = [re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", l))).strip() for l in body.split("\n")]
    lines = [l for l in lines if l]
    return (lines[0] if lines else ""), lines[1:]


def _published(page: str):
    m = re.search(r"Published (\w+ \d+, \d{4})", re.sub(r"<[^>]+>", " ", page))
    return pd.Timestamp(m.group(1)) if m else None


def season_of(title: str, date) -> tuple[int, int] | None:
    """Redtooth (year id, season) of a final, from 'Season 15.4' / '17.1' in the
    title, else from the date (finals follow the season: Jun/Jul -> .1,
    Aug-Oct -> .2, Nov-Jan -> .3, Feb-Apr -> .4)."""
    m = re.search(r"\b(1\d|2\d)\.([1-4])\b", title)
    if m:
        return int(m.group(1)), int(m.group(2))
    if date is None:
        return None
    y, mo = date.year, date.month
    if 5 <= mo <= 7:
        return y - 2006, 1
    if 8 <= mo <= 10:
        return y - 2006, 2
    if mo >= 11:
        return y - 2006, 3
    return y - 2007, (3 if mo == 1 else 4)


def _split(rest: str) -> tuple[str, str]:
    """'Name – Pub, Town' -> (name, pub); 'Name, Pub, Town' and 'Name' too."""
    rest = re.sub(r"\(.*?\)", "", rest).strip(" :–—-")
    parts = re.split(DASH, rest, maxsplit=1)
    if len(parts) == 1:
        parts = rest.split(",", 1)
    return parts[0].strip(), (parts[1].strip() if len(parts) > 1 else "")


def parse(title: str, lines: list[str]) -> list[dict]:
    """London winners in one post: [{region, name, pub}]."""
    out = []
    # Individual winners come before the team event section.
    for k, l in enumerate(lines):
        if re.match(r"(TEAM|Team Event)", l):
            lines = lines[:k]
            break
    one = REGION.search(title) if re.match(r"RF\b", title) else None
    if one:   # one post per final: the first result line is the winner
        for l in lines:
            m = re.match(r"(?:VEGAS100 QUALIFIER|WINNER|01)" + DASH + "(.+)", l, re.I)
            if m:
                name, pub = _split(m.group(1))
                out.append({"region": "London " + one.group(1).title(), "name": name, "pub": pub})
                break
        return out
    labelled = False
    for l in lines:
        m = re.match(r"LONDON (ONE|TWO|THREE)\s*(?::|[–—-])\s*(.+)", l, re.I)
        if m:
            labelled = True
            name, pub = _split(m.group(2))
            out.append({"region": "London " + m.group(1).title(), "name": name, "pub": pub})
    if not labelled and re.search(r"winners", title, re.I):   # no regions given
        for l in lines:
            m = re.match(r"([A-Z][\w'’.-]+(?: [\w'’.-]+){1,3})" + DASH + "(.+,.+)$", l)
            if m:
                out.append({"region": "London", "name": m.group(1), "pub": m.group(2).strip()})
    return out


def scrape(client) -> pd.DataFrame:
    posts = {}
    pages = [LIST.format(n) for n in range(1, 200)]
    for i, path in enumerate(pages):
        page = client.get(path, f"news/cat3_p{i + 1}")
        if page is None or "Full story" not in page:
            break
        for pid, t in re.findall(r'href="https://www.redtoothpoker.com/news/\?p=(\d+)"[^>]*>([^<]+)<', page):
            if t.strip() != "Full story":
                posts[int(pid)] = html.unescape(t.strip())
    for tag in TAGS:   # a few London posts are only tagged, not in the category
        page = client.get(f"/news/?tag={tag}", f"news/tag_{tag}") or ""
        for pid, t in re.findall(r'href="https://www.redtoothpoker.com/news/\?p=(\d+)"[^>]*>([^<]+)<', page):
            if t.strip() != "Full story":
                posts[int(pid)] = html.unescape(t.strip())
    rows = []
    for pid, title in sorted(posts.items()):
        if not (REGION.search(title) and title.startswith("RF")
                                          or re.search(r"winners", title, re.I) and int(pid) > 11000):
            continue
        page = client.get(f"/news/?p={pid}", f"news/post_{pid}")
        if page is None:
            continue
        t, lines = _text_lines(page)
        ys = season_of(t or title, _published(page))
        for r in parse(t or title, lines):
            rows.append({"post": pid, "year_id": ys[0], "season": ys[1], **r})
    return pd.DataFrame(rows, columns=["post", "year_id", "season", "region", "name", "pub"])


# Common short forms, so "David" in a post finds "Dave" in a league table.
NICK = {n: grp[0] for grp in [
    ("david", "dave", "davey"), ("matthew", "matt", "mat"), ("christopher", "chris", "chirstopher"),
    ("thomas", "tom", "tommy"), ("michael", "mike", "mick", "micheal"), ("daniel", "dan", "danny"),
    ("jonathan", "jon", "jonny", "johnny"), ("steven", "steve", "stephen", "stevie"),
    ("robert", "rob", "robbie", "bob", "bobby"), ("james", "jim", "jimmy", "jamie"), ("anthony", "tony"),
    ("alexander", "alex"), ("andrew", "andy"), ("benjamin", "ben"), ("samuel", "sam"),
    ("nicholas", "nick", "nicky"), ("william", "will", "bill", "billy"), ("joseph", "joe", "joey"),
    ("peter", "pete"), ("richard", "rich", "richie", "rick", "ricky"), ("edward", "ed", "eddie", "eddy"),
    ("raymond", "ray"), ("kevin", "kev"), ("gregory", "greg"), ("philip", "phil", "phillip"),
    ("ronald", "ron", "ronnie"), ("gary", "gaz"), ("lawrence", "laurence", "larry"), ("kenneth", "ken", "kenny"),
    ("terence", "terry"), ("timothy", "tim"), ("jeffrey", "jeff", "jeffery")] for n in grp}


def _loose(key: str) -> str:
    """Name key with the first name replaced by its full form."""
    first, _, rest = key.partition(" ")
    return f"{NICK.get(first, first)} {rest}" if rest else key


def _pub_key(s: str) -> str:
    s = re.sub(r"\b(the|inn|pub|bar|club|hotel|tavern|arms|ph)\b", " ", s.lower())
    return " ".join("".join(c if c.isalnum() else " " for c in s).split())


def match(finals: pd.DataFrame, st: pd.DataFrame, venues: pd.DataFrame, people: dict) -> pd.DataFrame:
    """Add 'person' (None if no confident match) to each winner.

    Candidates: people who played under the winner's name (or the same name
    with a short/long first name: Dave for David). Score +2 for playing that
    season, +2 more if at the pub the post names, +1 for playing within a year
    either side. Keep the best if unique and it scores >= 1. Also accepted: a
    rare full name (one person has it) at any time. Short-name matches and
    winners from posts without regions need the pub as well."""
    st = st.assign(person=st["player_id"].map(people), key=st["player_name"].map(_norm_name),
                   tt=st["year_id"] * 4 + st["season"])
    st = st[st["key"] != ""]
    st = st.assign(loose=st["key"].map(_loose), last=st["key"].str.split().str[-1])
    vname = venues.set_index("venue_id")["name"].map(_pub_key)
    by_key = {k: g for k, g in st.groupby("key")}
    by_loose = {k: g for k, g in st.groupby("loose")}
    surname_people = st.groupby("last")["person"].nunique()
    out = []
    for r in finals.itertuples():
        key, tt, pub = _norm_name(r.name), r.year_id * 4 + r.season, _pub_key(str(r.pub).split(",")[0])
        exact = key in by_key
        g = by_key.get(key) if exact else by_loose.get(_loose(key))
        scored = []
        if g is not None:
            for person, d in g.groupby("person"):
                same = d[d["tt"] == tt]
                at_pub = bool(pub) and any(vname.get(v, "") == pub or (len(pub) > 4 and pub in vname.get(v, ""))
                                          for v in same["venue_id"])
                score = (2 if len(same) else 0) + (2 if at_pub else 0) + (1 if (abs(d["tt"] - tt) <= 4).any() else 0)
                if (r.region == "London" or not exact) and not at_pub:
                    score = 0
                scored.append((score, person))
        scored.sort(reverse=True)
        pick = None
        if scored and scored[0][0] >= 1 and (len(scored) == 1 or scored[1][0] < scored[0][0]):
            pick = scored[0][1]
        elif exact and r.region != "London" and len(scored) == 1 and surname_people.get(key.split()[-1], 99) <= 3:
            pick = scored[0][1]
        out.append(pick)
    return finals.assign(person=out)


def cmd(args) -> None:
    from .client import Client

    df = scrape(Client())
    df.to_csv(config.PROCESSED / "finals.csv", index=False)
    print(f"{len(df)} London regional final winners -> {config.PROCESSED / 'finals.csv'}")
