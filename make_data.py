"""Genera data.js para el globo a partir de una clasificación de la serie.
Uso a mano:      python make_data.py ../ep04/standings.json
Uso automático:  ig_sync.py llama a build() con la clasificación que sale de Instagram.

Reglas de tiempo real (desde el 30/11/2026):
- Cada comentario mete 1 hora en el "tanque" del corredor. Mientras le queden horas corre a 40 km/h,
  en tiempo real. Cuando se le acaban camina a 10 km/h, y nunca se detiene.
- Un corredor existe desde su primer comentario.
"segs" = los tramos en que corre, en segundos epoch: [[inicio, fin], ...]. Entre tramos y después, camina.
"""
import json, sys, time, pathlib

HERE = pathlib.Path(__file__).parent
ACCOUNT = "lagranvuelta_"
RUN_KMH, WALK_KMH = 40, 10
# Mismos km que PLACES en index.html.
MEDAL_PLACES = [(314, "VERACRUZ"), (994, "MÉRIDA"), (1750, "LA HABANA"), (2803, "HAITÍ"), (3452, "PUERTO RICO"), (7908, "CABO VERDE"), (8700, "MAURITANIA"),
                (10050, "TOMBUCTÚ"), (13770, "JARTUM"), (14260, "MAR ROJO"), (14530, "ARABIA"),
                (16412, "OMÁN"), (17991, "MUMBAI"), (20146, "MYANMAR"), (21035, "LAOS"), (23303, "FILIPINAS"), (26251, "ISLAS MARIANAS"), (28745, "ISLA WAKE"), (31598, "ATOLÓN JOHNSTON"), (33269, "HAWÁI"), (38586, "REVILLAGIGEDO"), (39260, "PUERTO VALLARTA")]


# ❤️ TURBO: ventanas (inicio, fin) en segundos epoch en las que todo el que corre va al doble (80 km/h).
# ig_sync.py las llena desde boosts.json antes de calcular; vacías = sin turbo.
TURBOS = []
# 🏛️ temporada actual (ig_sync.py la llena desde seasons.json): {"n": 1, "t0": inicio en segundos o None, "hall": [...]}
SEASON = {}
# 👻 La Noche del Fantasma (ig_sync.py la llena): {"s", "e", "kmh", "g0", "freeze", "caught": [[@, t], ...]} en segundos
NOCHE = {}


def run_pieces(a, b):
    """Un tramo corriendo, partido donde empiezan y terminan los turbos (dentro de ellos va al doble)."""
    if b <= a:
        return []
    cuts = sorted({a, b, *[x for w in TURBOS for x in w if a < x < b]})
    return [(p, q, RUN_KMH * (2 if any(s <= p and q <= e for s, e in TURBOS) else 1)) for p, q in zip(cuts, cuts[1:])]


def pieces(segs):
    """El recorrido en trozos (desde, hasta, km/h): corre en cada tramo, camina entre tramos y al final.
    Un tramo [inicio, fin, x] va x veces más rápido: 3 = 🚀 SPRINT (120 km/h), 1.5 = ⚡ energizado (60 km/h).
    Con el 🔥 TURBO de likes encima gana la velocidad más alta (nunca se suman)."""
    out, t = [], segs[0][0]
    for g in segs:
        s, e = g[0], g[1]
        if s > t:
            out.append((t, s, WALK_KMH))
        if len(g) > 2 and g[2] == 0:   # 👻 frozen by the Fantasma: 0 km/h
            if e > max(s, t):
                out.append((max(s, t), e, 0))
        elif len(g) > 2:
            out.extend((p, q, max(v, RUN_KMH * g[2])) for p, q, v in run_pieces(max(s, t), e))
        else:
            out.extend(run_pieces(max(s, t), e))
        t = max(t, e)
    out.append((t, float("inf"), WALK_KMH))
    return out


def km_at(segs, t):
    """km recorridos en el instante t (segundos epoch)."""
    if not segs or t <= segs[0][0]:
        return 0.0
    km = 0.0
    for a, b, v in pieces(segs):
        if t <= a:
            break
        km += v * (min(t, b) - a) / 3600
    return km


def reached_at(segs, k):
    """Instante (segundos epoch) en que llegó al km k."""
    km = 0.0
    for a, b, v in pieces(segs):
        if not v:
            continue
        step = v * (b - a) / 3600
        if km + step >= k:
            return a + (k - km) / v * 3600
        km += step


def build(rows, source, updated=None, latest=None, latest_time=None, boosts=None, kings=None):
    """rows: lista ordenada con pos, user, comments, km, last y (si viene de Instagram) segs."""
    now = time.time()
    runners = []
    for r in rows:
        x = {"pos": r["pos"], "user": r["user"], "comments": r["comments"], "km": r["km"],
             "last": r.get("last", r.get("v2", r["comments"]))}
        if r.get("segs"):  # en minutos para que pese menos; el globo los corre en vivo
            x["segs"] = [[int(g[0] // 60), int(g[1] // 60), *g[2:]] for g in r["segs"]]   # [inicio, fin] o [inicio, fin, 3] = 🚀 sprint
            for i, g in enumerate(r["segs"]):   # 👻 the Fantasma's freeze (and what follows it) to the second, so the ice is exactly where it reached them
                fz = lambda j: 0 <= j < len(r["segs"]) and len(r["segs"][j]) > 2 and r["segs"][j][2] == 0
                if fz(i) or fz(i - 1) or fz(i + 1):
                    x["segs"][i][:2] = [round(g[0] / 60, 3), round(g[1] / 60, 3)]
        if r.get("bonus_h"):  # hours of energy earned on the website
            x["bonus"] = r["bonus_h"]
        runners.append(x)

    # posición antes del último video: quién iba dónde cuando se publicó
    t0 = SEASON.get("t0") or 0
    skm = lambda sg, t: km_at(sg, t) - (km_at(sg, t0) if t0 and t > t0 else 0)   # km of this season
    if latest_time and rows and rows[0].get("segs"):
        segs = {r["user"]: r["segs"] for r in rows}
        before = sorted((r for r in runners if segs[r["user"]][0][0] < latest_time),
                        key=lambda r: -skm(segs[r["user"]], latest_time))
    else:
        before = sorted((r for r in runners if r["comments"] - r["last"] > 0),
                        key=lambda r: (-(r["comments"] - r["last"]), r["pos"]))
    prev = {r["user"]: i + 1 for i, r in enumerate(before)}
    for r in runners:
        r["prev"] = prev.get(r["user"])  # None = nuevo en la clasificación

    # medallas: los 3 primeros en llegar a cada lugar. Se guardan en medals.json y nunca se quitan.
    mfile = HERE / "medals.json"
    medals = json.load(open(mfile, encoding="utf-8")) if mfile.exists() else {}
    n = SEASON.get("n", 1)
    for km, place in MEDAL_PLACES:
        got = medals.setdefault(place if n == 1 else f"{place} T{n}", [])   # 🏛️ every season has its own medals
        if rows and rows[0].get("segs"):  # tiempo real: quién llegó primero de verdad
            arrivals = sorted((t, r["user"]) for r in rows
                              for t in [reached_at(r["segs"], km + (km_at(r["segs"], t0) if t0 else 0))] if t is not None and t <= now)
            for _, user in arrivals:
                if len(got) < 3 and user not in got:
                    got.append(user)
        else:
            for user, k in sorted(((r["user"], r["km"]) for r in runners), key=lambda kv: -kv[1]):
                if len(got) < 3 and k >= km and user not in got:
                    got.append(user)
    mfile.write_text(json.dumps(medals, ensure_ascii=False, indent=1), encoding="utf-8")

    out = {"runners": runners, "medals": medals, "source": source, "account": ACCOUNT}
    if SEASON:  # 🏛️ temporada y salón de la fama (en minutos, como los segs)
        out["season"] = {"n": SEASON.get("n", 1), "t0": int(SEASON["t0"] // 60) if SEASON.get("t0") else None}
        out["hall"] = [{"n": h["n"], "end": int(h["end"] // 60), "top": h["top"]} for h in SEASON.get("hall", [])]
    if NOCHE:  # 👻 la noche del fantasma: dónde salió y a quién atrapó (en minutos, como los segs)
        out["noche"] = {"s": NOCHE["s"] // 60, "e": NOCHE["e"] // 60, "kmh": NOCHE["kmh"], "plus": NOCHE["plus"], "max": NOCHE["max"], "g0": NOCHE["g0"], "g0s": NOCHE.get("g0s"), "spread": NOCHE.get("spread"), "jump": NOCHE.get("jump"),
                        "freeze": NOCHE["freeze"] // 60, "caught": [[u, t // 60] for u, t in NOCHE["caught"]]}
    if latest:  # link al video más reciente (ahí se comenta el código para verificarse)
        out["latest"] = latest
    if updated:  # solo los datos de Instagram dicen "actualizado hace…"; los conteos a mano no
        out["updated"] = updated
    if kings:  # 👑 rey del día: [fecha, @, km] de los últimos 60 días
        out["kings"] = [[d, u, k] for d, (u, k) in sorted(kings.items())[-60:]]
    if boosts:  # ❤️ likes / 📤 compartidos de la comunidad: turbos y horas para todos (en minutos, como los segs)
        out["boosts"] = {k: boosts[k] for k in ("likes", "likes_new", "likes_step", "shares", "shares_new", "shares_step", "saves", "saves_new", "saves_step") if k in boosts}
        out["boosts"]["turbos"] = [[int(s // 60), int(e // 60)] for s, e in TURBOS]
        out["boosts"]["share_hours"] = sorted(int(t // 60) for t in boosts.get("share_hours", []) + boosts.get("save_hours", []))   # 🔖 saves give hours the same way
        out["boosts"]["gifts"] = [[int(t // 60), h, r] for t, h, r in boosts.get("gifts", [])]   # 🎁 like goals reached
        if boosts.get("goals"):
            out["boosts"]["goals"] = boosts["goals"]
        out["boosts"]["events"] = [[int(e[0] // 60), int((e[0] + 3600) // 60), e[1]] for e in boosts.get("events", [])]   # 🏙️ atajos
    p = HERE / "data.js"
    p.write_text("window.LGV = " + json.dumps(out, ensure_ascii=False, separators=(",", ":")) + ";\n", encoding="utf-8")
    return out


if __name__ == "__main__":
    src = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else "../ep04/standings.json")
    d = json.load(open(src, encoding="utf-8"))
    out = build(d["standings"], src.parent.name)
    print(f"{len(out['runners'])} corredores -> data.js")
    print("medallas:", {p: u for p, u in out["medals"].items() if u})
