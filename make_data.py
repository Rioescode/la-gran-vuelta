"""Genera data.js para el globo a partir de una clasificación de la serie.
Uso a mano:      python make_data.py ../ep04/standings.json
Uso automático:  ig_sync.py llama a build() con la clasificación que sale de Instagram.

"Antes" = la clasificación sin los comentarios del último video (campo "last"),
así el globo muestra quién subió o bajó con ese video.
"""
import json, sys, pathlib

HERE = pathlib.Path(__file__).parent
ACCOUNT = "lagranvuelta_"
# Mismos km que PLACES en index.html (y ep04/shots/race.mjs).
MEDAL_PLACES = [(314, "VERACRUZ"), (994, "MÉRIDA"), (1750, "LA HABANA"), (8700, "MAURITANIA"),
                (10050, "TOMBUCTÚ"), (13770, "JARTUM"), (14260, "MAR ROJO"), (14530, "ARABIA"),
                (16412, "OMÁN"), (17991, "MUMBAI"), (20146, "MYANMAR"), (21035, "LAOS"), (23303, "FILIPINAS"), (33269, "HAWÁI"), (39260, "PUERTO VALLARTA")]


def build(rows, source, updated=None, latest=None):
    """rows: lista ordenada de dicts con pos, user, comments, km y last (comentarios en el video más reciente)."""
    runners = [{"pos": r["pos"], "user": r["user"], "comments": r["comments"], "km": r["km"],
                "last": r.get("last", r.get("v2", r["comments"]))} for r in rows]
    for r, src in zip(runners, rows):
        if src.get("since"):  # cuándo entró: el globo calcula en vivo lo que lleva caminando
            r["since"] = src["since"]
    # posición antes del último video (los que tenían 0 comentarios entran como NUEVO)
    before = sorted((r for r in runners if r["comments"] - r["last"] > 0),
                    key=lambda r: (-(r["comments"] - r["last"]), r["pos"]))
    prev = {r["user"]: i + 1 for i, r in enumerate(before)}
    for r in runners:
        r["prev"] = prev.get(r["user"])  # None = nuevo en la clasificación

    # medallas: los 3 primeros en llegar a cada lugar. Se guardan en medals.json y nunca se quitan.
    mfile = HERE / "medals.json"
    medals = json.load(open(mfile, encoding="utf-8")) if mfile.exists() else {}
    # orden en que pasó el tiempo: antes del último video, y ahora; dentro de cada foto, gana quien llevaba más km
    snapshots = [{r["user"]: (r["comments"] - r["last"]) * 10 for r in runners}, {r["user"]: r["km"] for r in runners}]  # incluye lo caminado
    for km, place in MEDAL_PLACES:
        got = medals.setdefault(place, [])
        for snap in snapshots:
            for user, k in sorted(snap.items(), key=lambda kv: -kv[1]):
                if len(got) < 3 and k >= km and user not in got:
                    got.append(user)
    mfile.write_text(json.dumps(medals, ensure_ascii=False, indent=1), encoding="utf-8")

    out = {"runners": runners, "medals": medals, "source": source, "account": ACCOUNT}
    if latest:  # link al video más reciente (ahí se comenta el código para verificarse)
        out["latest"] = latest
    if updated:  # solo los datos de Instagram dicen "actualizado hace…"; los conteos a mano no
        out["updated"] = updated
    p = HERE / "data.js"
    p.write_text("window.LGV = " + json.dumps(out, ensure_ascii=False) + ";\n", encoding="utf-8")
    return out


if __name__ == "__main__":
    src = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "../ep04/standings.json")
    d = json.load(open(src, encoding="utf-8"))
    out = build(d["standings"], src.parent.name)
    up = sorted((r for r in out["runners"] if r["prev"]), key=lambda r: r["pos"] - r["prev"])[:3]
    print(f"{len(out['runners'])} corredores -> data.js")
    print("mas subieron:", [(r["user"], r["prev"], "->", r["pos"]) for r in up])
    print("medallas:", {p: u for p, u in out["medals"].items() if u})
