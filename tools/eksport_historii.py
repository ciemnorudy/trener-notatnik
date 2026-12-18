"""Jednorazowy eksport historii ze starego silnika (data/trener.db) do pliku importu notatnika.

Uruchom z katalogu trener-robot:  py app/tools/eksport_historii.py
Wynik: app/tools/historia.json (poza gitem — to Twoje dane). Wczytaj go w aplikacji: Ustawienia → Wczytaj plik.

Zasady:
- identyfikatory deterministyczne (uuid5 z klucza sesji), więc ponowny import scala zamiast dublować,
- daty uczciwie: dokładna tylko tam, gdzie była w arkuszu; reszta jako opis („najpóźniej 08.10.2026”, „bez daty”),
- wariant ćwiczenia liczony starą regułą ciągłości (dopisek obowiązuje do zmiany),
- komórki nieodczytane przez parser trafiają do notatki jako surowy tekst, nic nie ginie.
"""

from __future__ import annotations

import json
import re
import sys
import uuid
from datetime import date, datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from trener import catalog, config, db, metrics  # noqa: E402

NS = uuid.UUID("5f0c7a52-2f4e-4c1e-9d0a-7a1f3c9b2e11")
OUT = Path(__file__).resolve().parent / "historia.json"


def uid(*parts: str) -> str:
    return str(uuid.uuid5(NS, "|".join(parts)))


def ladder_to_plan(ladder: list[str]) -> tuple[int | None, str | None]:
    rungs = [re.match(r"(\d+)x(\d+)", str(s)) for s in ladder or []]
    rungs = [m for m in rungs if m]
    if not rungs:
        return None, None
    return int(rungs[0].group(1)), f"{rungs[0].group(2)}–{rungs[-1].group(2)}"


def main() -> None:
    conn = db.connect()
    stamp = datetime.now(timezone.utc).isoformat()
    exs = catalog.exercises(conn)
    prog = config.program()

    used = {r["exercise_id"] for r in conn.execute("SELECT exercise_id FROM cell UNION SELECT exercise_id FROM set_entry")}
    used |= {it["exercise"] for items in prog["days"].values() for it in items}
    exercises = [{"id": i, "name": exs[i].name if i in exs else i, "createdAt": stamp, "updatedAt": stamp} for i in sorted(used)]

    day_ids = {d: uid("day", prog["id"], d) for d in prog["days"]}
    plan = {
        "id": uid("plan", prog["id"]),
        "name": prog.get("name", prog["id"]),
        "version": 1,
        "days": [
            {"id": day_ids[d], "name": f"Dzień {d}",
             "items": [dict(zip(("sets", "reps"), ladder_to_plan(it.get("ladder"))), exerciseId=it["exercise"]) for it in items]}
            for d, items in prog["days"].items()
        ],
        "createdAt": stamp,
        "supersededAt": None,
        "reason": "import z arkusza FBW",
    }

    variants: dict[tuple[str, str], str | None] = {}
    for ex_id in used:
        if ex_id not in exs:
            continue
        ex = exs[ex_id]
        for key, v in metrics.session_variants(conn, ex).items():
            var = ex.variant(v)
            variants[(key, ex_id)] = var.name if var else v

    sessions, entries = [], []
    for s in conn.execute("SELECT * FROM session ORDER BY seq"):
        started, note = None, "bez daty"
        if s["date"] and s["date_precision"] == "exact":
            started = f"{s['date']}T12:00:00.000Z"
        elif s["date"] and s["date_precision"] == "ingest":
            note = "najpóźniej " + date.fromisoformat(s["date"]).strftime("%d.%m.%Y")
        sid = uid("session", s["key"])
        sessions.append({
            "id": sid, "planId": plan["id"], "dayId": day_ids.get(s["day"]), "dayName": f"Dzień {s['day']}",
            "startedAt": started, "endedAt": started, "sortKey": s["seq"], "source": "import",
            "dateNote": None if started else f"{note} · sesja {s['seq'] + 1}", "updatedAt": stamp,
            # kontrakt K3: data z arkusza = znany dzień (godzina umowna); brak = unknown
            "datePrecision": "day" if started else "unknown", "rev": 1,
        })
        cells = {c["exercise_id"]: c for c in conn.execute("SELECT exercise_id, raw, state FROM cell WHERE session_key=?", (s["key"],))}
        ids = set(cells) | {r["exercise_id"] for r in conn.execute("SELECT DISTINCT exercise_id FROM set_entry WHERE session_key=?", (s["key"],))}
        rank = {it["exercise"]: i for i, it in enumerate(prog["days"].get(s["day"], []))}
        for order, ex_id in enumerate(sorted(ids, key=lambda i: (rank.get(i, 99), i))):
            c = cells.get(ex_id) or {"exercise_id": ex_id, "raw": "", "state": "parsed"}
            sets = [{"reps": r["reps"], "kg": r["kg"], "flag": None} for r in conn.execute(
                "SELECT reps, kg FROM set_entry WHERE session_key=? AND exercise_id=? ORDER BY set_no", (s["key"], c["exercise_id"]))]
            notes = [r["note"] for r in conn.execute(
                "SELECT note FROM cell_note WHERE session_key=? AND exercise_id=?", (s["key"], c["exercise_id"]))]
            raw = (c["raw"] or "").strip()
            # kontrakt K8/K9: surowy zapis zostaje zawsze; nieodczytany bez serii = zapis tekstem
            text_mode = c["state"] == "quarantine" and not sets and bool(raw)
            events = ["Skip"] if any(n.lower().startswith("skip") for n in notes) else []
            entries.append({
                "id": uid("entry", s["key"], c["exercise_id"]), "sessionId": sid, "exerciseId": c["exercise_id"],
                "order": order, "sortKey": s["seq"], "variant": variants.get((s["key"], c["exercise_id"])),
                "events": events, "note": " · ".join(notes), "sets": sets, "updatedAt": stamp,
                "text": raw or None, "mode": "text" if text_mode else "sets",
            })

    dump = {"format": "trener-notatnik", "version": 1, "exportedAt": stamp,
            "data": {"exercises": exercises, "plans": [plan], "sessions": sessions, "entries": entries, "changes": []}}
    OUT.write_text(json.dumps(dump, ensure_ascii=False, indent=1), encoding="utf-8")
    n_sets = sum(len(e["sets"]) for e in entries)
    print(f"Zapisano {OUT}: {len(sessions)} sesji, {len(entries)} ćwiczeń, {n_sets} serii, {len(exercises)} ćwiczeń w słowniku, plan {plan['name']}")


if __name__ == "__main__":
    main()
