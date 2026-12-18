#!/usr/bin/env python3
"""Read-only iMessage thread tools for the imessage-search Skill.

  thread.py handles <phone|email|name>        list matching handles + contact cards
  thread.py export  <phone|email|name> <out>  write the 1:1 thread as TSV (date, who, text)
  thread.py context <tsv> <line[:before[:after]]>...   print windows, ▶ marks the hit

Never writes to chat.db or the AddressBook. Tapback reactions are dropped on export.
"""
import glob, os, re, sqlite3, sys

CHAT_DB = os.path.expanduser("~/Library/Messages/chat.db")
AB_GLOB = os.path.expanduser("~/Library/Application Support/AddressBook/Sources/*/AddressBook-v22.abcddb")
REACTION = re.compile(r"^(Liked|Loved|Laughed at|Emphasized|Disliked|Questioned|Reacted .{1,8} to) ")


def ro(path):
    try:
        return sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    except sqlite3.OperationalError as e:
        sys.exit(f"cannot open {path}: {e}. Grant Full Disk Access to this terminal/editor and restart it.")


def digits(s):
    return re.sub(r"\D", "", s)


def contact_handles(query):
    """Phones/emails from Contacts cards whose name matches query."""
    out, cards = set(), []
    parts = query.split()
    for f in glob.glob(AB_GLOB):
        db = ro(f)
        rows = db.execute(
            "select Z_PK, ZFIRSTNAME, ZLASTNAME from ZABCDRECORD where (ZFIRSTNAME||' '||coalesce(ZLASTNAME,'')) like ?",
            (f"%{'%'.join(parts)}%",)).fetchall()
        for pk, first, last in rows:
            phones = [r[0] for r in db.execute("select ZFULLNUMBER from ZABCDPHONENUMBER where ZOWNER=?", (pk,))]
            emails = [r[0] for r in db.execute("select ZADDRESS from ZABCDEMAILADDRESS where ZOWNER=?", (pk,))]
            cards.append((f"{first or ''} {last or ''}".strip(), phones, emails))
            out.update(phones + emails)
    return out, cards


def resolve(query):
    db = ro(CHAT_DB)
    keys = {query} if (digits(query) or "@" in query) else set()
    cards = []
    if not keys:
        keys, cards = contact_handles(query)
    rows = set()
    for k in keys:
        if "@" in k:
            rows.update(db.execute("select ROWID, id, service from handle where lower(id)=lower(?)", (k,)).fetchall())
        else:
            d = digits(k)[-10:]
            rows.update(db.execute("select ROWID, id, service from handle where id like ?", (f"%{d}%",)).fetchall())
    return db, sorted(rows), cards


def decode(blob):
    """Pull the plain string out of an NSAttributedString typedstream blob."""
    if not blob:
        return None
    i = blob.find(b"NSString")
    if i < 0:
        return None
    j = blob.find(b"+", i)
    if j < 0:
        return None
    j += 1
    n = blob[j]
    if n == 0x81:
        n, j = int.from_bytes(blob[j + 1:j + 3], "little"), j + 3
    elif n == 0x82:
        n, j = int.from_bytes(blob[j + 1:j + 5], "little"), j + 5
    else:
        j += 1
    return blob[j:j + n].decode("utf-8", "replace")


def export(query, out, them):
    db, handles, _ = resolve(query)
    if not handles:
        sys.exit("no handles matched")
    ids = tuple(h[0] for h in handles)
    marks = ",".join("?" * len(ids))
    chats = [r[0] for r in db.execute(
        f"""select chat_id from chat_handle_join group by chat_id
            having sum(handle_id in ({marks}))>0 and count(*)=sum(handle_id in ({marks}))""", ids + ids)]
    if not chats:
        sys.exit("no 1:1 chat found for those handles")
    rows = db.execute(
        f"""select distinct m.ROWID, datetime(m.date/1000000000+978307200,'unixepoch','localtime'),
                   m.is_from_me, m.text, m.attributedBody, m.cache_has_attachments
            from message m join chat_message_join c on c.message_id=m.ROWID
            where c.chat_id in ({','.join('?' * len(chats))}) order by m.date""", chats).fetchall()
    kept = 0
    with open(out, "w") as f:
        for _, d, me, text, body, att in rows:
            t = text or decode(body) or ("[attachment]" if att else "")
            t = t.replace("￼", "[attachment]").replace("\n", " ⏎ ").replace("\t", " ")
            if REACTION.match(t):
                continue
            f.write(f"{d}\t{'me' if me else them}\t{t}\n")
            kept += 1
    first = rows[0][1] if rows else "-"
    last = rows[-1][1] if rows else "-"
    print(f"handles={[h[1] + '/' + h[2] for h in handles]} chats={chats} messages={len(rows)} kept={kept} span={first}..{last}")


def context(tsv, specs):
    lines = open(tsv).read().splitlines()
    for spec in specs:
        n, b, a = (list(map(int, spec.split(":"))) + [8, 4])[:3] if ":" in spec else (int(spec), 8, 4)
        print(f"=== line {n} · {lines[n - 1].split(chr(9))[0][:10]}")
        prev_day = None
        for k in range(max(1, n - b), min(len(lines), n + a) + 1):
            d, who, t = (lines[k - 1].split("\t") + ["", ""])[:3]
            day = d[:10]
            stamp = d[11:16] if day == prev_day else d[:16]
            prev_day = day
            if t.startswith("http"):
                t = "[link]"
            print(f"{'▶' if k == n else ' '} {stamp} {who}: {t[:200]}")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    cmd = sys.argv[1]
    if cmd == "handles":
        _, handles, cards = resolve(sys.argv[2])
        for c in cards:
            print("card:", c)
        for h in handles:
            print("handle:", h)
    elif cmd == "export":
        export(sys.argv[2], sys.argv[3], sys.argv[4] if len(sys.argv) > 4 else "them")
    elif cmd == "context":
        context(sys.argv[2], sys.argv[3:])
    else:
        sys.exit(__doc__)
