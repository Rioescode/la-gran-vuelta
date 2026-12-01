"""La Gran Vuelta: lee los comentarios de Instagram y actualiza el globo.

Cuenta TODOS los comentarios (y respuestas) de cada @ en los videos de la cuenta
desde IG_SINCE. Regla de la serie: 1 comentario = 1 hora corriendo = 40 km.

Uso:
  python ig_sync.py                          # lee Instagram y escribe data.js + standings_live.json
  python ig_sync.py --compare ../ep04/standings.json   # además compara con tu conteo a mano
  python ig_sync.py --fixture prueba.json    # sin internet, con datos de prueba

Configuración en juego-web/.env (no se comparte nunca, ni se sube a internet):
  IG_TOKEN=...            token de larga duración (Instagram API con inicio de sesión de Instagram)
  IG_SINCE=2026-11-29     solo cuentan los posts desde esta fecha
  IG_EXCLUDE=lagranvuelta_   cuentas que no corren (separadas por coma)
  IG_GRAPH=v23.0          versión de la API (opcional)
"""
import json, os, sys, time, pathlib, datetime, urllib.request, urllib.parse, urllib.error
from collections import defaultdict

HERE = pathlib.Path(__file__).parent
sys.path.insert(0, str(HERE))
from make_data import build, ACCOUNT, km_at, RUN_KMH  # noqa: E402

HOUR = 3600  # cada comentario = 1 hora en el tanque


def epoch(ts):
    return int(datetime.datetime.strptime(ts, "%Y-%m-%dT%H:%M:%S%z").timestamp())


def fill_tank(segs, stamps):
    """Mete 1 hora por comentario, en orden de llegada. Si el corredor ya va corriendo, la hora se
    suma al final de su tramo; si iba caminando, empieza un tramo nuevo desde ese comentario."""
    for t in sorted(stamps):
        if segs and t <= segs[-1][1]:
            segs[-1][1] += HOUR
        else:
            segs.append([t, t + HOUR])
    return segs


def load_env():
    env = {}
    f = HERE / ".env"
    if f.exists():
        for line in f.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip()
    env.update({k: v for k, v in os.environ.items() if k.startswith("IG_")})
    return env


class Api:
    """Works with both kinds of token Meta hands out:
    - Instagram Login (token starts with "IG"): graph.instagram.com, the account is "me".
    - Facebook / unified login or system user (token starts with "EAA"): graph.facebook.com,
      the Instagram account is found through the Facebook pages (or IG_USER_ID)."""
    def __init__(self, token, version, ig_user_id=None):
        self.token = token
        self.fb = not token.startswith("IG")
        self.base = f"https://graph.{'facebook' if self.fb else 'instagram'}.com/{version}"
        self.ig = ig_user_id or "me"

    def get(self, url, params=None):
        if not url.startswith("http"):
            url = f"{self.base}/{url}"
        if params is not None:
            url += ("&" if "?" in url else "?") + urllib.parse.urlencode({**params, "access_token": self.token})
        for attempt in range(4):
            try:
                with urllib.request.urlopen(url, timeout=30) as r:
                    return json.load(r)
            except urllib.error.HTTPError as e:
                body = e.read().decode("utf-8", "replace")
                try:
                    msg = json.loads(body)["error"]["message"]
                except Exception:
                    msg = body[:200]
                if e.code in (429, 500, 502, 503) and attempt < 3:
                    time.sleep(5 * (attempt + 1)); continue
                raise SystemExit(f"Instagram respondió {e.code}: {msg}")  # el token nunca se imprime
            except urllib.error.URLError as e:
                if attempt < 3:
                    time.sleep(5); continue
                raise SystemExit(f"Sin conexión con Instagram: {e.reason}")

    def pages(self, path, params):
        data = self.get(path, params)
        while True:
            yield from data.get("data", [])
            nxt = data.get("paging", {}).get("next")
            if not nxt:
                return
            data = self.get(nxt)  # el enlace "next" ya trae el token

    # ---- lo que necesitamos de Instagram
    def me(self):
        if not self.fb:
            return self.get("me", {"fields": "user_id,username"})
        if self.ig != "me":
            a = self.get(self.ig, {"fields": "id,username"})
            return {"user_id": a["id"], "username": a.get("username")}
        for p in self.pages("me/accounts", {"fields": "name,instagram_business_account{id,username}", "limit": 50}):
            a = p.get("instagram_business_account")
            if a:
                self.ig = a["id"]
                return {"user_id": a["id"], "username": a.get("username")}
        raise SystemExit("El token no ve ninguna cuenta de Instagram. Revisa que @lagranvuelta_ esté conectada a tu página "
                         "de Facebook y que el token tenga instagram_basic, instagram_manage_comments y pages_show_list "
                         "(o pon IG_USER_ID en .env).")

    def media(self):
        return list(self.pages(f"{self.ig}/media", {"fields": "id,caption,timestamp,permalink,media_type,comments_count", "limit": 50}))

    def comments(self, media_id, stop_before=None):
        """All comments + replies of a post, newest first. With stop_before (a timestamp) it stops
        as soon as it reaches older comments: that is the quick incremental read."""
        F = "id,username,timestamp,text"
        out, shown = [], 0
        for c in self.pages(f"{media_id}/comments", {"fields": f"{F},replies.limit(50){{{F}}}", "limit": 100}):
            if stop_before and c["timestamp"] < stop_before:
                break
            reps = c.pop("replies", None) or {}
            out.append(c)
            out.extend(reps.get("data", []))
            nxt = reps.get("paging", {}).get("next")
            while nxt:
                more = self.get(nxt); out.extend(more.get("data", [])); nxt = more.get("paging", {}).get("next")
            if len(out) // 1000 > shown:
                shown = len(out) // 1000; print(f"    {shown * 1000} comentarios leídos…", flush=True)
        return out

    def refresh_token(self):
        # los tokens de larga duración duran 60 días; renovarlo cada semana lo mantiene vivo
        url = "https://graph.instagram.com/refresh_access_token?" + urllib.parse.urlencode(
            {"grant_type": "ig_refresh_token", "access_token": self.token})
        return self.get(url)


class Fixture:
    """Datos de prueba con la misma forma que la API, para probar sin internet."""
    def __init__(self, path):
        self.d = json.load(open(path, encoding="utf-8"))

    def me(self): return self.d["me"]
    def media(self): return self.d["media"]
    def comments(self, media_id, stop_before=None): return self.d["comments"].get(media_id, [])


def maybe_refresh(api, env):
    state_f = HERE / ".ig_state.json"
    state = json.load(open(state_f)) if state_f.exists() else {}
    if time.time() - state.get("refreshed", 0) < 7 * 86400:
        return
    try:
        new = api.refresh_token()
    except SystemExit as e:
        print("Aviso: no se pudo renovar el token:", e); return
    if new.get("access_token") and new["access_token"] != api.token:
        api.token = new["access_token"]
        envf = HERE / ".env"
        if envf.exists():
            lines = [f"IG_TOKEN={api.token}" if l.startswith("IG_TOKEN=") else l for l in envf.read_text(encoding="utf-8").splitlines()]
            envf.write_text("\n".join(lines) + "\n", encoding="utf-8")
    state["refreshed"] = time.time()
    state["expires_in_days"] = round(new.get("expires_in", 0) / 86400)
    state_f.write_text(json.dumps(state), encoding="utf-8")
    print(f"Token renovado (dura {state['expires_in_days']} días más).")


TS = "%Y-%m-%dT%H:%M:%S%z"
OVERLAP = 600  # re-read the last 10 minutes each time, so a comment that arrives late is not lost


def minus(ts, secs):
    t = datetime.datetime.strptime(ts, TS) - datetime.timedelta(seconds=secs)
    return t.strftime("%Y-%m-%dT%H:%M:%S+0000")


def standings(src, since, exclude, state, full):
    """state["posts"][id] keeps, per post, how many comments each @ has, so an incremental run
    only adds the new ones. A full run (every few hours) recounts everything and fixes replies
    to old comments and deleted comments, which the incremental read cannot see."""
    me = src.me()
    exclude = {u.lower() for u in exclude} | {me.get("username", "").lower()}
    posts = sorted((m for m in src.media() if m["timestamp"][:10] >= since), key=lambda m: m["timestamp"])
    if not posts:
        raise SystemExit(f"No hay posts desde {since}.")
    old = {} if full else state.get("posts", {})
    runs = {} if full else state.get("runs", {})   # tramos corriendo de cada @ (su tanque)
    stamps = defaultdict(list)                      # horas de los comentarios nuevos de esta vez
    state["posts"] = {}
    per = defaultdict(lambda: [0] * len(posts))   # comentarios de cada @ en cada video
    first = {}                                     # su primer comentario (desempata: quien llegó antes)
    for i, m in enumerate(posts):
        ps = old.get(m["id"]) or {"counts": {}, "first": {}, "newest": "", "seen": []}
        stop = minus(ps["newest"], OVERLAP) if ps["newest"] else None
        seen = set(ps["seen"])
        expected = m.get("comments_count") or 0
        cs = src.comments(m["id"], stop)
        if not stop:  # full read: Instagram sometimes stops sending pages early on big posts; retry and keep the best read
            for _ in range(2):
                if len({c["id"] for c in cs}) >= expected * 0.97:
                    break
                print(f"    Instagram cortó la lectura ({len(cs)} de {expected}); leyendo otra vez…", flush=True)
                again = src.comments(m["id"], None)
                if len(again) > len(cs):
                    cs = again
        uniq = {}
        for c in cs:  # Instagram can repeat a comment between pages while new ones arrive
            uniq.setdefault(c["id"], c)
        cs = list(uniq.values())
        added = 0
        for c in cs:
            if c["id"] in seen or (stop and c["timestamp"] < stop):
                continue  # already counted last time
            u = (c.get("username") or "").strip()
            if not u or u.lower() in exclude:
                continue
            ps["counts"][u] = ps["counts"].get(u, 0) + 1
            ps["first"][u] = min(ps["first"].get(u, c["timestamp"]), c["timestamp"])
            stamps[u].append(epoch(c["timestamp"]))
            added += 1
        newest = max([ps["newest"]] + [c["timestamp"] for c in cs])
        ps["newest"] = newest
        ps["seen"] = sorted(c["id"] for c in cs if newest and c["timestamp"] >= minus(newest, OVERLAP))
        state["posts"][m["id"]] = ps
        if expected and sum(ps["counts"].values()) < expected * 0.93:
            state.setdefault("_short", []).append(m["id"])
        print(f"  post {i + 1}/{len(posts)} ({m['timestamp'][:10]}): {'completo' if not stop else 'nuevos'} +{added}"
              f" (Instagram dice {m.get('comments_count', '?')} en total)", flush=True)
        for u, n in ps["counts"].items():
            per[u][i] = n
            first[u] = min(first.get(u, ps["first"][u]), ps["first"][u])
    for u, ts in stamps.items():
        runs[u] = fill_tank(runs.get(u, []), ts)
    state["runs"] = {u: runs[u] for u in per if u in runs}
    now = time.time()
    out = []
    for u, vs in per.items():
        n, segs = sum(vs), state["runs"][u]
        km = km_at(segs, now)
        ran = sum(max(0, min(e, now) - s) for s, e in segs) / HOUR
        row = {"user": u, "comments": n, "hours": n, "km": int(km), "run_km": int(ran * RUN_KMH),
               "walk_km": int(km - ran * RUN_KMH), "tank_h": round(max(0, segs[-1][1] - now) / HOUR, 1),
               "since": first[u], "last": vs[-1], "segs": segs}
        row.update({f"v{i + 1}": v for i, v in enumerate(vs)})
        out.append(row)
    out.sort(key=lambda r: (-r["km"], r["since"]))  # empate: quien entró antes
    out = [{"pos": i, **r} for i, r in enumerate(out, 1)]
    return me, posts, out


def compare(rows, path):
    old = {r["user"]: r["comments"] for r in json.load(open(path, encoding="utf-8"))["standings"]}
    new = {r["user"]: r["comments"] for r in rows}
    diff = [(u, old.get(u, 0), new.get(u, 0)) for u in set(old) | set(new) if old.get(u, 0) != new.get(u, 0)]
    diff.sort(key=lambda d: -abs(d[2] - d[1]))
    print(f"\nComparado con {path}: {len(diff)} cuentas con número distinto (antes -> ahora)")
    for u, a, b in diff[:20]:
        print(f"  @{u}: {a} -> {b}")


def main():
    args = sys.argv[1:]
    env = load_env()
    since = env.get("IG_SINCE", "2026-11-29")
    exclude = [u for u in env.get("IG_EXCLUDE", ACCOUNT).split(",") if u.strip()]
    if "--fixture" in args:
        src = Fixture(args[args.index("--fixture") + 1])
    else:
        if not env.get("IG_TOKEN"):
            raise SystemExit("Falta IG_TOKEN en juego-web/.env (mira CONECTAR_INSTAGRAM.md).")
        src = Api(env["IG_TOKEN"], env.get("IG_GRAPH", "v23.0"), env.get("IG_USER_ID"))
        if not src.fb:  # only Instagram Login tokens expire in 60 days and refresh this way
            maybe_refresh(src, env)
    state_f = HERE / "sync_state.json"
    state = json.load(open(state_f, encoding="utf-8")) if state_f.exists() else {}
    nowdt = datetime.datetime.now(datetime.timezone.utc)
    now = nowdt.isoformat(timespec="seconds")
    last_full = state.get("last_full")
    full = ("--full" in args or "--fixture" in args or not last_full or not state.get("posts")
            or nowdt - datetime.datetime.fromisoformat(last_full) > datetime.timedelta(hours=3))
    print("Conteo completo." if full else f"Conteo rápido (solo comentarios nuevos; el completo fue {last_full}).")
    me, posts, rows = standings(src, since, exclude, state, full)
    if state.pop("_short", None) and not full and "--fixture" not in args:
        # a post doesn't add up against Instagram's own total (a read was cut short before): recount everything now
        print("Algún post no cuadra con el total de Instagram: conteo completo para corregirlo.", flush=True)
        full = True
        me, posts, rows = standings(src, since, exclude, state, full)
    state.pop("_short", None)
    if full:
        state["last_full"] = now
    if "--fixture" not in args:
        state_f.write_text(json.dumps(state, ensure_ascii=False, indent=0, sort_keys=True), encoding="utf-8")
    live_f = HERE / "standings_live.json"
    prev = json.load(open(live_f, encoding="utf-8")) if live_f.exists() else {}
    same = lambda rs: sorted((r["user"], r["comments"]) for r in rs)
    if not full and same(prev.get("standings", [])) == same(rows) and len(prev.get("posts", [])) == len(posts):
        print(f"Sin comentarios nuevos: el globo se queda como estaba ({len(rows)} corredores).")
        return
    live = {"source": f"Instagram @{me.get('username')} ({len(posts)} posts desde {since})", "rule": "1 comentario = 1 hora corriendo; 40 km/h",
            "updated": now, "runners": len(rows), "posts": [{"n": i + 1, "id": m["id"], "date": m["timestamp"], "url": m.get("permalink")} for i, m in enumerate(posts)],
            "standings": rows}
    (HERE / "standings_live.json").write_text(json.dumps(live, ensure_ascii=False, indent=1), encoding="utf-8")
    build(rows, "instagram", now, posts[-1].get("permalink"), epoch(posts[-1]["timestamp"]))
    print(f"@{me.get('username')}: {len(posts)} posts, {len(rows)} corredores, {sum(r['comments'] for r in rows)} comentarios.")
    for r in rows[:5]:
        print(f"  #{r['pos']} @{r['user']}: {r['comments']} {'comentario' if r['comments'] == 1 else 'comentarios'} = {r['km']:,} km")
    if "--compare" in args:
        compare(rows, args[args.index("--compare") + 1])


if __name__ == "__main__":
    main()
