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
  LGV_INGEST_SECRET=...   clave para guardar cada comentario en Supabase (tabla ig_comments)
"""
import json, os, re, sys, time, pathlib, datetime, urllib.request, urllib.parse, urllib.error, gzip
from collections import defaultdict

HERE = pathlib.Path(__file__).parent
sys.path.insert(0, str(HERE))
from make_data import build, ACCOUNT, km_at, reached_at, RUN_KMH, MEDAL_PLACES  # noqa: E402
import make_data  # noqa: E402  (make_data.TURBOS: the ❤️ turbo windows)

HOUR = 3600  # cada comentario = 1 hora en el tanque


def epoch(ts):
    return int(datetime.datetime.strptime(ts, "%Y-%m-%dT%H:%M:%S%z").timestamp())


# 🚀 SPRINT: quema 50 horas del tanque (la hora del sprint incluida) y corre 1 hora al triple. 1 al día (lo cuida Supabase).
SPRINT_COST, SPRINT_S, SPRINT_X = 50 * HOUR, HOUR, 3


def fill_tank(segs, stamps, sprints=()):
    """Mete 1 hora por comentario, en orden de llegada. Si el corredor ya va corriendo, la hora se
    suma al final de su tramo; si iba caminando, empieza un tramo nuevo desde ese comentario.
    sprints: instantes en que pidió un 🚀 sprint. Si en ese momento le quedan 50 h o más, se le quitan 49 h del
    final del tanque y la hora siguiente queda marcada [inicio, fin, 3]. Si no le alcanzaba, no pasa nada."""
    ev = [(x if isinstance(x, tuple) else (x, HOUR)) for x in stamps] + [(int(t), None) for t in sprints]
    used = []
    for t, dur in sorted(ev, key=lambda x: (x[0], x[1] is None)):   # a stamp: time, or (time, seconds)
        if dur is None:
            cost = SPRINT_COST // 2 if noche_on(t) else SPRINT_COST   # 👻 la noche del fantasma: sprint a mitad (25 h)
            if segs and segs[-1][0] <= t and segs[-1][1] - t >= cost and all(t >= u + SPRINT_S for u in used):
                segs[-1][1] -= cost - SPRINT_S
                used.append(t)
            continue
        if segs and t <= segs[-1][1]:
            segs[-1][1] += dur
        else:
            segs.append([t, t + dur])
    for t in used:   # cut the sprint hour out of the stretch it falls in
        i = next(k for k, g in enumerate(segs) if len(g) == 2 and g[0] <= t and t + SPRINT_S <= g[1])
        a, e = segs[i]
        segs[i:i + 1] = ([[a, t]] if t > a else []) + [[t, t + SPRINT_S, SPRINT_X]] + ([[t + SPRINT_S, e]] if e > t + SPRINT_S else [])
    return segs


ENERGY_X = 1.5   # ⚡ energized (can or turbo stretch): 60 km/h instead of 40, without using hours
REBASE_X = 45 / 40   # 🏁 bonus for passing someone: 10 min at 45 km/h (+5)
REBASE_DAY = 6       # at most 6 of those bonuses a day per runner (= 1 hour; paquete18_ideas.sql, creator 2026-12-09)
HORA_TURBO = 20      # 🔥 hora turbo: comments made from 8 to 9 pm (Mexico City) are worth 2 hours
HORA_TURBO_FROM = 1796349600   # 2026-12-04 02:00 UTC = Dec 3, 8 pm in Mexico City (comments before it are not touched)


def hora_turbo(t):
    return t >= HORA_TURBO_FROM and datetime.datetime.fromtimestamp(t, datetime.timezone(datetime.timedelta(hours=-6))).hour == HORA_TURBO


FLASH_FROM = 1797130800   # ⚡ relámpago: first prized Saturday = Dec 12 2026, 9 pm Mexico City (2026-12-13 03:00 UTC)
FLASH_TOP, FLASH_X = 10, 2.0   # the 10 with most km in that hour win 1 hour of TURBO (80 km/h) right when it ends


def flash_prize(allsegs, stamps, sprints, energy, now):
    """⚡ Carrera relámpago (every Saturday 9 to 10 pm Mexico City): the top 10 by km of that hour get [end, end + 1 h] at x2.
    Worked out again on every run from the km themselves (no state): the prize starts when the hour ends, so it never
    changes who won. Ideas del buzón, @fer.riv.roj4s, 2026-12-09."""
    a, won = FLASH_FROM, []
    while a + HOUR <= now:
        b = a + HOUR
        rank = sorted(((km_at(sg, b) - km_at(sg, a), u) for u, sg in allsegs.items()), reverse=True)
        top = [u for k, u in rank[:FLASH_TOP] if k > 0.05]
        for u in top:
            energy[u.lower()].append((b, b + HOUR, FLASH_X))
            allsegs[u] = energize(fill_tank([], stamps[u], sprints.get(u.lower(), ())), energy.get(u.lower(), ()))
        won.append((a, top)); a += 7 * 86400
    if won:
        print(f"⚡ Relámpago: {len(won)} sábados con premio · último top: {', '.join('@' + u for u in won[-1][1][:3])}…")
    return allsegs


def energize(segs, windows):
    """⚡ Marks the running stretches inside each (start, end) window as [s, e, 1.5]. Walking time is not touched
    (energy only works with hours in the tank) and a sprint keeps its 3 (the higher speed wins)."""
    for w in windows:
        a, b, wx = w[0], w[1], (w[2] if len(w) > 2 else ENERGY_X)
        out = []
        for g in segs:
            s, e, x = g[0], g[1], (g[2] if len(g) > 2 else 1)
            lo, hi = max(s, a), min(e, b)
            if lo >= hi:
                out.append(g); continue
            keep = lambda p, q: [p, q] if x == 1 else [p, q, x]
            out += ([keep(s, lo)] if lo > s else []) + [[lo, hi, max(x, wx)]] + ([keep(hi, e)] if e > hi else [])
        segs = out
    return segs


# 👻 LA NOCHE DEL FANTASMA (creator, 2026-12-03): Saturday 5 Dec 2026, countdown at 8 pm, runs 8:30 to 10:30 pm Mexico City. The Fantasma appears just
# behind the last runner and runs at 50 km/h. Whoever it reaches (walking OR running) is frozen 24 h (0 km/h) and then
# carries on; the hours they had or earn meanwhile wait until then. The only way out is to stay ahead (sprint, cans, tramo turbo). Runners who
# joined in the 24 h before it are immune. Every runner it catches makes it 8 km/h faster (up to 110 km/h, balanced 2026-12-05 so a boost streak can escape it). Stateless: recomputed from the comments on every run (the page does the same live).
NOCHE = {"s": 1796524200, "h": 2, "kmh": 50, "plus": 3, "max": 110, "back": 2, "spread": 500, "ghosts": 14, "jump": 5, "freeze": 24 * HOUR, "immune": 24 * HOUR}


NOCHE_X = {"tramo": 2.99, "lata": 2.5, "nb1": 1.75, "nb2": 2.0, "nb3": 2.25, "nb4": 2.5, "nb5": 2.99}   # 👻 that night: tramo turbo ≈120 km/h, a can 100 km/h, the track boosts 70-120 km/h for 20 s (2.99 so it never counts as a sprint)


# 🚌 EL PELOTÓN (creator, 2026-12-04): running within 2 km of other RUNNING players makes the whole group faster:
# +5 km/h for every other runner in the group, up to +20 (60 km/h). Walking runners don't count and don't get it.
# Every bot run looks at who is together right now and gives them a window until the next run; windows are kept in
# convoy.json forever (the km are recomputed from them on every run, like everything else). A can (60) or a sprint (120)
# is not added on top: the higher speed wins. x carries a +0.0001 tag so the page can tell a convoy from a pass bonus.
# 2026-12-09 the creator turned it off: no new windows; the ones already given stay so nobody's km jump back.
CONVOY_ON = False
CONVOY = {"gap": 2.0, "plus": 5, "max": 20, "win": 15 * 60}


def convoy_x(n):
    return round((RUN_KMH + min(CONVOY["max"], CONVOY["plus"] * n)) / RUN_KMH, 4) + 0.0001


def convoy_update(allsegs, now, save=True):
    f = HERE / "convoy.json"
    data = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {"w": {}}
    W = data.setdefault("w", {})
    segs = {u: energize(s, [tuple(w) for w in W.get(u.lower(), [])]) for u, s in allsegs.items()}
    run = sorted((km_at(s, now), u) for u, s in segs.items() if running_at(s, now)) if CONVOY_ON else []
    groups, cur = [], []
    for k, u in run:   # cut the line of runners wherever the gap is over 2 km
        if cur and k - cur[-1][0] > CONVOY["gap"]:
            groups.append(cur); cur = []
        cur.append((k, u))
    if cur:
        groups.append(cur)
    n_in = 0
    for g in groups:
        if len(g) < 2:
            continue
        x = convoy_x(len(g) - 1)
        for _, u in g:
            n_in += 1
            L = W.setdefault(u.lower(), [])
            if L and L[-1][1] >= now - 60 and abs(L[-1][2] - x) < 1e-6:
                L[-1][1] = int(now + CONVOY["win"])        # same group size: stretch the window
            else:
                if L and L[-1][1] > now:
                    L[-1][1] = int(now)                    # the group changed: the old window ends now
                L.append([int(now), int(now + CONVOY["win"]), x])
    for u, L in W.items():   # whoever left their group: their window ends now
        if L and L[-1][1] > now and not any(u == v.lower() for g in groups if len(g) > 1 for _, v in g):
            L[-1][1] = int(now)
    data["t"] = int(now)
    data["groups"] = [[v for _, v in g] for g in groups if len(g) > 1]
    if save:
        f.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    print(f"🚌 Pelotón: {n_in} corredores en {len(data['groups'])} grupos")
    return {u: energize(s, [tuple(w) for w in W.get(u.lower(), [])]) for u, s in allsegs.items()}


def noche_on(t):   # escape powers from 7:40 pm CDMX (the countdown) to the end
    return NOCHE["s"] - 50 * 60 <= t < NOCHE["s"] + NOCHE["h"] * HOUR


def running_at(segs, t):
    return any(g[0] <= t < g[1] and not (len(g) > 2 and g[2] == 0) for g in segs)


def freeze(segs, f0, f1):
    """Stops a runner from f0 to f1 (a [f0, f1, 0] stretch = 0 km/h). Running stretches that fell inside move after f1."""
    out, cur, put = [], f1, False
    for g in segs:
        s, e, rest = g[0], g[1], list(g[2:])
        if e <= f0:
            out.append(g); continue
        if s < f0:
            out.append([s, f0, *rest]); s = f0
        if not put:
            out.append([f0, f1, 0]); put = True
        st = max(s, cur)
        out.append([st, st + (e - s), *rest]); cur = st + (e - s)
    if not put:
        out.append([f0, f1, 0])
    return out


def noche_fantasma(allsegs, now, t0):
    """👻👻 LA NOCHE DE LOS FANTASMAS (creator, 2026-12-05): one Fantasma every SPREAD km along the race (2 km behind the
    first runner past each mark). Each one goes faster with every runner IT catches (+plus, up to max). When nobody is within
    JUMP km ahead of it, it teleports to 2 km behind the next free runner ahead (one nobody else is chasing). Minute by minute,
    the page runs the very same simulation (nocheSim in src/game.js). Returns what happened."""
    N = NOCHE; S = N["s"]
    if now < S:
        return {}
    k = lambda u, t: km_at(allsegs[u], t) - (km_at(allsegs[u], t0) if t0 else 0.0)
    elig = sorted(u for u, sg in allsegs.items() if sg and sg[0][0] <= S - N["immune"])
    if not elig:
        return {}
    at_s = {u: k(u, S) for u in elig}
    order = sorted(elig, key=lambda u: (at_s[u], u))
    G, mark = [], None
    for u in order:                       # where each one comes out
        if mark is None or at_s[u] >= mark:
            G.append(max(0.0, at_s[u] - N["back"])); mark = at_s[u] + N["spread"]
            if len(G) >= N["ghosts"]:
                break
    n = [0] * len(G)
    caught, at, free = [], {}, set(elig)
    kp = dict(at_s)
    track = [[round(g, 3) for g in G]]
    for i in range(1, N["h"] * 60 + 1):
        t = S + 60 * i
        if t > now:
            break
        kn = {u: k(u, t) for u in free}
        for j in range(len(G)):
            gp = G[j]
            G[j] = gp + min(N["max"], N["kmh"] + N["plus"] * n[j]) / 60   # faster with every runner it caught
            for u in sorted(free):
                if u in at or kp[u] <= gp or G[j] < kn[u]:
                    continue
                caught.append([u, t]); n[j] += 1
                d = (G[j] - gp) - (kn[u] - kp[u])   # 🧊 frozen at the second it reached them
                at[u] = t - 60 + 60 * min(1.0, max(0.0, (kp[u] - gp) / d)) if d > 0 else t
            free -= set(at)
            ahead = [kn[u] for u in free if kn[u] > G[j]]
            if ahead and min(ahead) - G[j] > N["jump"]:   # nobody near: it teleports behind the next free runner
                others = [G[x] for x in range(len(G)) if x != j]
                for kk in sorted(ahead):
                    if not any(kk - N["jump"] <= o < kk for o in others):
                        G[j] = kk - N["back"]; break
        kp.update(kn)
        track.append([round(g, 3) for g in G])
    for u, t in caught:
        allsegs[u] = freeze(allsegs[u], at.get(u, t), at.get(u, t) + N["freeze"])
    return {"s": S, "e": S + N["h"] * HOUR, "kmh": N["kmh"], "plus": N["plus"], "max": N["max"], "g0": track[0][0], "g0s": track[0],
            "spread": N["spread"], "jump": N["jump"], "freeze": N["freeze"], "caught": caught}


def load_env():
    env = {}
    f = HERE / ".env"
    if f.exists():
        for line in f.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip()
    env.update({k: v for k, v in os.environ.items() if k.startswith(("IG_", "LGV_"))})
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
        return list(self.pages(f"{self.ig}/media", {"fields": "id,caption,timestamp,permalink,media_type,comments_count,like_count", "limit": 50}))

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

    def post(self, path, body, token=None):
        """POST with a JSON body. Returns (ok, message); never raises and never prints the token."""
        url = f"{self.base}/{path}?" + urllib.parse.urlencode({"access_token": token or self.token})
        req = urllib.request.Request(url, data=json.dumps(body).encode(), headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return True, json.load(r)
        except urllib.error.HTTPError as e:
            try:
                return False, json.loads(e.read().decode("utf-8", "replace"))["error"]["message"]
            except Exception:
                return False, f"HTTP {e.code}"
        except urllib.error.URLError as e:
            return False, str(e.reason)

    def page(self):
        """The Facebook page linked to the Instagram account, with its own token (private replies go through it)."""
        if not self.fb:
            return None
        try:
            for pg in self.pages("me/accounts", {"fields": "id,access_token,instagram_business_account{id}", "limit": 50}):
                if (pg.get("instagram_business_account") or {}).get("id") == self.ig or self.ig == "me":
                    return pg.get("id"), pg.get("access_token")
        except SystemExit:
            pass
        return None

    def private_reply(self, page, comment_id, text):
        """💬 1 private message to whoever wrote that comment (Instagram allows 1 per comment, within 7 days)."""
        body = {"recipient": {"comment_id": comment_id}, "message": {"text": text}}
        if page:
            ok, r = self.post(f"{page[0]}/messages", body, page[1])
            if ok:
                return True, r
        return self.post(f"{self.ig}/messages", body)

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


def iso(t):
    return datetime.datetime.fromtimestamp(t, datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S+0000")


class Store:
    """Every comment lives in Supabase (table ig_comments, one row per comment id), so each run only
    reads what is new from Instagram, and nothing is lost if a read is cut short."""
    def __init__(self, secret):
        cfg = (HERE / "config.js").read_text(encoding="utf-8")
        self.url = re.search(r'supabaseUrl:\s*"([^"]+)"', cfg).group(1)
        self.key = re.search(r'supabaseKey:\s*"([^"]+)"', cfg).group(1)
        self.secret = secret

    def rpc(self, name, missing_ok=False, **args):
        # 📉 gzip: Supabase counts every byte it sends (egress); these lists shrink ~6x compressed
        req = urllib.request.Request(f"{self.url}/rest/v1/rpc/{name}", data=json.dumps({"s": self.secret, **args}).encode(),
                                     headers={"apikey": self.key, "Authorization": f"Bearer {self.key}", "Content-Type": "application/json",
                                              "Accept-Encoding": "gzip"})
        for attempt in range(4):
            try:
                with urllib.request.urlopen(req, timeout=120) as r:
                    body = r.read()
                    if r.headers.get("Content-Encoding") == "gzip":
                        body = gzip.decompress(body)
                    return json.loads(body) if body.strip() else None   # (functions that return nothing)
            except urllib.error.HTTPError as e:
                if e.code == 404 and missing_ok:
                    return MISSING
                if e.code >= 500 and attempt < 3:
                    time.sleep(5 * (attempt + 1)); continue
                raise SystemExit(f"Supabase respondió {e.code}: {e.read().decode('utf-8', 'replace')[:200]}")
            except urllib.error.URLError as e:
                if attempt < 3:
                    time.sleep(5); continue
                raise SystemExit(f"Sin conexión con Supabase: {e.reason}")

    def save(self, post_id, cs):
        rows = [{"id": c["id"], "post": post_id, "user": (c.get("username") or "").strip(), "ts": c["timestamp"]} for c in cs]
        return sum(self.rpc("lgv_ingest", rows=rows[i:i + 1000]) for i in range(0, len(rows), 1000))

    def prune(self, post_id, ids):
        return self.rpc("lgv_prune", p_post=post_id, keep=sorted(ids))

    # 📉 the comments are kept in a cache between runs (.cache/comments.json.gz, GitHub Actions cache);
    # each run only downloads what was saved since the last one (lgv_export_delta, supabase/paquete10_egress.sql)
    CACHE = HERE / ".cache" / "comments.json.gz"

    def export(self):
        if getattr(self, "no_delta", False):
            return self.rpc("lgv_export")
        try:
            c = json.loads(gzip.decompress(self.CACHE.read_bytes()))
            rows, upto = {r[0]: r[1:] for r in c["rows"]}, c.get("upto")
        except Exception:
            rows, upto = {}, None
        after = None
        if upto and rows:   # 15 min of overlap: a row saved in a transaction that was still open last time is not missed
            after = (datetime.datetime.fromisoformat(upto.replace("Z", "+00:00")) - datetime.timedelta(minutes=15)).isoformat()
        d = self.rpc("lgv_export_delta", missing_ok=True, p_after=after)
        if d is MISSING:   # paquete10_egress.sql not run yet: the old full export (still gzipped)
            self.no_delta = True
            print("  📉 (falta correr supabase/paquete10_egress.sql: se baja todo, comprimido)", flush=True)
            return self.rpc("lgv_export")
        got = len(d["rows"])
        for i, u, pid, t in d["rows"]:
            rows[i] = [u, pid, t]
        counts = d.get("counts") or {}
        have = defaultdict(int)
        for u, pid, t in rows.values():
            have[pid] += 1
        for pid in set(have) | set(counts):   # a post with deleted (or missed) comments: download that post again, whole
            if have[pid] != counts.get(pid, 0):
                rows = {k: v for k, v in rows.items() if v[1] != pid}
                if counts.get(pid):
                    p = self.rpc("lgv_export_delta", p_post=pid)
                    for i, u, q, t in p["rows"]:
                        rows[i] = [u, q, t]
                    got += len(p["rows"])
        print(f"  📉 comentarios: {len(rows)} en caché, {got} bajados", flush=True)
        try:
            self.CACHE.parent.mkdir(exist_ok=True)
            self.CACHE.write_bytes(gzip.compress(json.dumps({"upto": d.get("upto"), "rows": [[k, *v] for k, v in rows.items()]}).encode()))
        except Exception as e:
            print(f"  (caché sin guardar: {e})", flush=True)
        out = {k: v for k, v in d.items() if k not in ("rows", "counts", "upto")}
        out["rows"] = list(rows.values())
        return out


MISSING = object()


class MemoryStore(Store):
    """Same thing in memory, for --fixture tests."""
    def __init__(self):
        self.d = {}

    def save(self, post_id, cs):
        n = 0
        for c in cs:
            if c["id"] not in self.d:
                self.d[c["id"]] = ((c.get("username") or "").strip(), post_id, epoch(c["timestamp"])); n += 1
        return n

    def prune(self, post_id, ids):
        gone = [k for k, v in self.d.items() if v[1] == post_id and k not in ids]
        for k in gone:
            del self.d[k]
        return len(gone)

    def export(self):
        newest = {}
        for u, pid, t in self.d.values():
            newest[pid] = max(newest.get(pid, 0), t)
        return {"rows": [list(v) for v in self.d.values()], "newest": {k: iso(v) for k, v in newest.items()}}


# ---------------------------------------------------------------- ❤️ likes and 📤 shares of the community
# Every 500 new likes  -> TURBO x2 for 1 hour for everyone who has hours in the tank (80 km/h instead of 40).
# Every 100 new shares -> +1 hour in the tank of every runner.
# "New" = since the rule started (the counts of the first run are the base). Each event is stored with the time
# it happened in boosts.json, so km already run never change; turbos in a row follow one another.
BOOSTS_F = HERE / "boosts.json"
LIKES_STEP, SHARES_STEP, TURBO_S = 500, 100, HOUR
LAST_BOOSTS = {}
# 🎁 like goals of one video (creator, 2026-12-04, esp10 "Mil likes = 50 horas"): the post whose caption has the tag
# gets this many likes -> every runner who already exists gets the hours once (stamped at that moment, like share_hours).
LIKE_GOALS = [{"ref": "esp10", "tag": "#50horas", "likes": 1000, "hours": 50}]
LAP = 40000                                   # km de una vuelta = una temporada
SEASON_F = HERE / "seasons.json"
SEASON = {}
ATAJO_SKIP = {"MAR ROJO"}                     # 🏙️ places that are not a city (no shortcut there)


def season_update(allsegs, now, save=True):
    """🏛️ Seasons: when the leader completes the lap (40,000 km of this season), the season closes at that exact moment:
    the top 3 at that moment go to the hall of fame (seasons.json) and the next season starts from 0 for everyone."""
    st = json.load(open(SEASON_F, encoding="utf-8")) if SEASON_F.exists() else {"n": 1, "t0": None, "hall": []}
    while True:
        t0 = st.get("t0")
        k0 = {u: (km_at(sg, t0) if t0 else 0.0) for u, sg in allsegs.items()}
        lead = max(allsegs, key=lambda u: km_at(allsegs[u], now) - k0[u], default=None)
        if not lead or km_at(allsegs[lead], now) - k0[lead] < LAP:
            break
        t_end = reached_at(allsegs[lead], k0[lead] + LAP)          # the moment the leader completed the lap
        top = sorted(allsegs, key=lambda u: -(km_at(allsegs[u], t_end) - k0[u]))[:3]
        st.setdefault("hall", []).append({"n": st["n"], "end": int(t_end), "top": [[u, int(km_at(allsegs[u], t_end) - k0[u])] for u in top]})
        print(f"🏛️ ¡Terminó la temporada {st['n']}! Campeón: @{top[0]} · podio: {', '.join('@' + u for u in top)}")
        st["n"] += 1
        st["t0"] = int(t_end)
        if save:
            SEASON_F.write_text(json.dumps(st, ensure_ascii=False, indent=1), encoding="utf-8")
    make_data.SEASON.clear(); make_data.SEASON.update(st)
    SEASON.clear(); SEASON.update(st)
    return st


def city_shortcut(old_rows, rows, now, save=True):
    """🏙️ Route events: when the leader reaches a new city, a shortcut opens: 1 hour of TURBO for everyone (at most one a
    Mexico City day). Saved in boosts.json "events" ([start, place]); the next run adds them to the turbo windows."""
    if not rows or not old_rows:
        return None
    st = json.load(open(BOOSTS_F, encoding="utf-8")) if BOOSTS_F.exists() else {}
    ev = st.setdefault("events", [])
    today = datetime.datetime.fromtimestamp(now, CDMX).date()
    if any(datetime.datetime.fromtimestamp(e[0], CDMX).date() == today for e in ev):
        return None
    a, b = max(r["km"] for r in old_rows), rows[0]["km"]
    hit = [p for k, p in MEDAL_PLACES if a < k <= b and p not in ATAJO_SKIP]
    if not hit:
        return None
    busy = [w for w in make_data.TURBOS if w[1] > now]                  # never on top of another turbo (they would not add up)
    start = int(max([now] + [w[1] for w in busy]))
    ev.append([start, hit[-1]])
    if save:
        BOOSTS_F.write_text(json.dumps(st, ensure_ascii=False, indent=1), encoding="utf-8")
    LAST_BOOSTS["events"] = ev
    print(f"🏙️ ¡Atajo en {hit[-1]}! TURBO para todos 1 hora desde {iso(start)}")
    return ev[-1]


def shares_of(src, posts):
    """Total shares of the posts: the post's own shares_count (no extra permission needed); if a post doesn't give it,
    its insights (those need instagram_manage_insights). None when neither can be read."""
    if not hasattr(src, "get"):
        return None
    total = 0
    for m in posts:
        try:
            n = src.get(m["id"], {"fields": "shares_count"}).get("shares_count")
        except SystemExit:
            n = None
        if n is None:
            try:
                r = src.get(f"{m['id']}/insights", {"metric": "shares"})
            except SystemExit:
                return None
            n = sum(((d.get("values") or [{}])[0].get("value") or 0) for d in r.get("data", []))
        total += n
    return total


SAVES_STEP = 100   # 🔖 every 100 new saves -> +1 hour in the tank of every runner (like the shares; idea de @dilan798444)


def saves_of(src, posts):
    """Total saves of the posts. Instagram only gives them through insights (permission instagram_manage_insights);
    without it -> None and the rule just waits. Only tried when LGV_SAVES=1 is in the env (so a missing permission
    costs no calls)."""
    if not hasattr(src, "get") or load_env().get("LGV_SAVES") != "1":
        return None
    total = 0
    for m in posts:
        try:
            r = src.get(f"{m['id']}/insights", {"metric": "saved"})
        except SystemExit:
            return None
        total += sum(((d.get("values") or [{}])[0].get("value") or 0) for d in r.get("data", []))
    return total


def update_boosts(src, posts, now, save=True):
    st = json.load(open(BOOSTS_F, encoding="utf-8")) if BOOSTS_F.exists() else {}
    likes = sum(int(m.get("like_count") or 0) for m in posts)
    shares = shares_of(src, posts)
    saves = saves_of(src, posts)
    base = st.setdefault("base", {})
    if "likes" not in base:
        base["likes"], base["likes_since"] = likes, iso(now)
    if shares is not None and "shares" not in base:
        base["shares"], base["shares_since"] = shares, iso(now)
    turbos = st.setdefault("turbos", [])
    while len(turbos) < max(0, likes - base["likes"]) // LIKES_STEP:   # never taken back if likes go down
        turbos.append(int(max(now, turbos[-1] + TURBO_S) if turbos else now))
    gifts = st.setdefault("gifts", [])                     # 🎁 one post's like goal -> hours for every runner (once)
    for g in LIKE_GOALS:
        if any(x[2] == g["ref"] for x in gifts):
            continue
        for m in posts:
            if g["tag"] in (m.get("caption") or "").lower() and int(m.get("like_count") or 0) >= g["likes"]:
                gifts.append([int(now), g["hours"], g["ref"]])
                print(f"🎁 ¡Meta {g['ref']}: {g['likes']} likes! +{g['hours']} h para todos")
                break
    st["goals"] = [{"ref": g["ref"], "likes": g["likes"], "hours": g["hours"], "now": max([int(m.get("like_count") or 0) for m in posts if g["tag"] in (m.get("caption") or "").lower()] or [0]),
                    "done": any(x[2] == g["ref"] for x in gifts)} for g in LIKE_GOALS]
    if saves is not None and "saves" not in base:
        base["saves"], base["saves_since"] = saves, iso(now)
    svh = st.setdefault("save_hours", [])
    if saves is not None:
        while len(svh) < max(0, saves - base["saves"]) // SAVES_STEP:
            svh.append(int(now))
    if saves is not None:
        st.update(saves=saves, saves_new=max(0, saves - base["saves"]), saves_step=SAVES_STEP)
    sh = st.setdefault("share_hours", [])
    if shares is not None:
        while len(sh) < max(0, shares - base["shares"]) // SHARES_STEP:
            sh.append(int(now))
    st.update(likes=likes, shares=shares, likes_new=max(0, likes - base["likes"]), likes_step=LIKES_STEP, shares_step=SHARES_STEP,
              shares_new=None if shares is None else max(0, shares - base["shares"]))
    if save:
        BOOSTS_F.write_text(json.dumps(st, ensure_ascii=False, indent=1), encoding="utf-8")
    return st


def standings(src, since, exclude, store, full=False):
    """1) For each post, read from Instagram only the comments newer than the newest one saved
    (minus 10 min) and save them. If the saved total doesn't match Instagram's own total for that post
    (replies to old comments, deleted comments, a read cut short), that post is read completely again.
    2) Count everything from Supabase: comments per @ per post, and each @'s tank rebuilt from scratch."""
    me = src.me()
    exclude = {u.lower() for u in exclude} | {me.get("username", "").lower()}
    posts = sorted((m for m in src.media() if m["timestamp"][:10] >= since), key=lambda m: m["timestamp"])
    if not posts:
        raise SystemExit(f"No hay posts desde {since}.")
    ex = store.export()
    changed = 0
    have = defaultdict(int)
    for _, pid, _ in ex["rows"]:
        have[pid] += 1
    for i, m in enumerate(posts):
        pid, expected = m["id"], m.get("comments_count") or 0
        # fewer saved than Instagram says = something was missed (e.g. replies to old comments): read it all again.
        # More saved is normal (Instagram's total leaves out some comments it still serves).
        off = expected - have[pid] >= max(5, expected * 0.003)
        last = ex["newest"].get(pid)
        stop = None
        if not (full or off or not last):
            t = datetime.datetime.fromisoformat(last.replace("Z", "+00:00")).timestamp()
            stop = iso(t - OVERLAP)
        cs = src.comments(pid, stop)
        if not stop:  # full read: Instagram sometimes stops sending pages early on big posts; retry and keep the best read
            for _ in range(2):
                if len({c["id"] for c in cs}) >= expected * 0.97:
                    break
                print(f"    Instagram cortó la lectura ({len(cs)} de {expected}); leyendo otra vez…", flush=True)
                again = src.comments(pid, None)
                if len(again) > len(cs):
                    cs = again
        cs = list({c["id"]: c for c in cs}.values())  # Instagram can repeat a comment between pages
        for c in cs:   # 💬 who wrote CORRO (in the last 7 days): they get a welcome DM
            u = (c.get("username") or "").strip().lower()
            if u and u not in exclude and CORRO.search(c.get("text") or "") and epoch(c["timestamp"]) > time.time() - 7 * 86400:
                CORRO_NEW.setdefault(u, c["id"])
            if u and u not in exclude and ESCAPO.search(c.get("text") or "") and epoch(c["timestamp"]) < NOCHE_S:
                ESCAPO_U.add(u)   # 🎁 commented ESCAPO before the ghost comes out: +3 h at 8 pm Saturday
        added = store.save(pid, cs)
        changed += added
        pruned = 0
        if not stop and len(cs) >= expected * 0.99 and len(cs) >= have[pid] * 0.97:
            pruned = store.prune(pid, {c["id"] for c in cs})  # complete read: drop comments deleted on Instagram
            changed += pruned or 0
        print(f"  post {i + 1}/{len(posts)} ({m['timestamp'][:10]}): {'completo' if not stop else 'nuevos'} +{added}"
              + (f" -{pruned} borrados" if pruned else "") + f" (guardados {have[pid] + added - pruned}, Instagram dice {expected})", flush=True)
    if ESCAPO_U and not isinstance(store, MemoryStore):
        try:
            got = store.rpc("lgv_escapo", p_users=sorted(ESCAPO_U))
            print(f"  🎁 ESCAPO: {len(ESCAPO_U)} lo comentaron, {got} nuevos con +3 h", flush=True)
        except SystemExit as e:
            print(f"  🎁 ESCAPO sin guardar: {e}", flush=True)
    # ---- the count, straight from what is saved
    idx = {m["id"]: i for i, m in enumerate(posts)}
    per = defaultdict(lambda: [0] * len(posts))   # comentarios de cada @ en cada video
    stamps = defaultdict(list)
    ht_h = defaultdict(int)       # 🔥 extra hours from the hora turbo
    ex2 = ex if (not changed and not ESCAPO_U and getattr(store, "no_delta", False)) else store.export()   # 📉 nothing new: no second download
    for u, pid, t in ex2["rows"]:
        if pid not in idx or not u or u.lower() in exclude:
            continue
        per[u][idx[pid]] += 1
        if hora_turbo(int(t)):
            stamps[u].append((int(t), 2 * HOUR)); ht_h[u] += 1
        else:
            stamps[u].append(t)
    # energy earned on the website (daily check-in, invites, votes): extra hours in the tank from that moment
    bonus_h = defaultdict(float)
    for u, t, h in ex2.get("bonus", []):
        u = next((k for k in per if k.lower() == u.lower()), u)
        if u.lower() in exclude:
            continue
        per[u]  # a verified player with energy but no comments yet also runs
        stamps[u].append((int(t), int(float(h) * HOUR)))
        bonus_h[u] += float(h)
    # 🎁 gifts from the creator (gifts.json): {"u": "@", "a": epoch, "h": hours} = hours in the tank from that moment;
    # {"u", "a", "b", "x"} = a speed window (x 3 = a free 🚀 sprint)
    gifts = json.loads((HERE / "gifts.json").read_text(encoding="utf-8")) if (HERE / "gifts.json").exists() else []
    for gf in gifts:
        if "h" in gf:
            u = next((k for k in per if k.lower() == gf["u"].lower()), gf["u"])
            stamps[u].append((int(gf["a"]), int(float(gf["h"]) * HOUR))); bonus_h[u] += float(gf["h"])
    sprints = defaultdict(list)   # 🚀 sprints asked for on the website
    if not isinstance(store, MemoryStore):
        try:
            for u, t in store.rpc("lgv_sprints"):
                sprints[u.lower()].append(int(t))
        except SystemExit as e:   # sprint.sql not run yet: the race goes on without sprints
            print(f"Sprints: no se pudieron leer ({e})")
    energy = defaultdict(list)    # ⚡ energized windows (cans and turbo stretches from the website)
    if not isinstance(store, MemoryStore):
        try:
            for row in store.rpc("lgv_energy_export"):
                u, a, b = row[:3]
                kind = row[3] if len(row) > 3 else ""
                x = REBASE_X if kind == "rebase" else NOCHE_X.get(kind, ENERGY_X) if noche_on(int(a)) else ENERGY_X   # 👻 escape speeds that night
                energy[u.lower()].append((int(a), int(b), x))
        except SystemExit as e:   # energizantes.sql not run yet
            print(f"Energizantes: no se pudieron leer ({e})")
    for gf in gifts:
        if "x" in gf:
            energy[gf["u"].lower()].append((int(gf["a"]), int(gf["b"]), float(gf["x"])))
    now = time.time()
    # ❤️ / 📤 community boosts: turbo windows for the km, and +1 hour for every runner already in the race
    boosts = update_boosts(src, posts, now, save=not isinstance(store, MemoryStore))
    LAST_BOOSTS.clear(); LAST_BOOSTS.update(boosts)
    make_data.TURBOS[:] = [(t, t + TURBO_S) for t in boosts.get("turbos", [])] + [(int(e[0]), int(e[0]) + HOUR) for e in boosts.get("events", [])]
    if not isinstance(store, MemoryStore):   # 🥫 community goal reached: TURBO for everyone on Sunday 6 to 8 pm (Mexico City)
        try:
            gl = store.rpc("lgv_goal")
            if gl and gl.get("count", 0) >= gl.get("goal", 10 ** 9):
                wk = datetime.date.fromisoformat(gl["week"])
                sun = datetime.datetime.combine(wk + datetime.timedelta(days=6), datetime.time(18), CDMX).timestamp()
                make_data.TURBOS.append((int(sun), int(sun + 2 * HOUR)))
        except SystemExit as e:
            print(f"Meta de la semana: aún no se puede ({e})")
    share_h = defaultdict(float)
    for t in boosts.get("share_hours", []) + boosts.get("save_hours", []):
        for u in per:
            first = min((x if isinstance(x, int) else x[0]) for x in stamps[u]) if stamps[u] else None
            if first is not None and first <= t:
                stamps[u].append((int(t), HOUR)); share_h[u] += 1
    for t, h, _ref in boosts.get("gifts", []):
        for u in per:
            first = min((x if isinstance(x, int) else x[0]) for x in stamps[u]) if stamps[u] else None
            if first is not None and first <= t:
                stamps[u].append((int(t), int(h * HOUR))); share_h[u] += h
    allsegs = {u: energize(fill_tank([], stamps[u], sprints.get(u.lower(), ())), energy.get(u.lower(), ())) for u in per}
    try:   # ⚡ relámpago del sábado: the top 10 win 1 hour of TURBO when it ends
        allsegs = flash_prize(allsegs, stamps, sprints, energy, now)
    except Exception as e:   # never let it stop the race
        print(f"Relámpago: falló ({type(e).__name__}: {str(e)[:120]})")
    try:   # 🚌 el pelotón: correr cerca de otros te hace más rápido
        allsegs = convoy_update(allsegs, now, save=not isinstance(store, MemoryStore))
    except Exception as e:   # never let it stop the race
        print(f"Pelotón: falló ({e})")
    season = season_update(allsegs, now, save=not isinstance(store, MemoryStore))   # 🏛️ may close the season (hall of fame)
    t0 = season.get("t0") or 0
    try:   # 👻 la noche del fantasma
        make_data.NOCHE.clear(); make_data.NOCHE.update(noche_fantasma(allsegs, now, t0))
        if make_data.NOCHE:
            print(f"Noche del Fantasma: salió en el km {make_data.NOCHE['g0']:.1f}, atrapados {len(make_data.NOCHE['caught'])}")
    except Exception as e:   # never let the event stop the race
        print(f"Noche del Fantasma: falló ({e})"); make_data.NOCHE.clear()
    out = []
    for u, vs in per.items():
        n, segs = sum(vs), allsegs[u]
        km = km_at(segs, now) - (km_at(segs, t0) if t0 else 0.0)
        ran = sum(max(0, min(g[1], now) - max(g[0], t0)) for g in segs if not (len(g) > 2 and g[2] == 0)) / HOUR
        row = {"user": u, "comments": n, "hours": n + bonus_h.get(u, 0) + share_h.get(u, 0) + ht_h.get(u, 0), "km": int(km), "run_km": int(ran * RUN_KMH),
               "walk_km": int(km - ran * RUN_KMH), "tank_h": round(sum(max(0, g[1] - max(g[0], now)) for g in segs if not (len(g) > 2 and g[2] == 0)) / HOUR, 1),
               "since": iso(min(x if isinstance(x, int) else x[0] for x in stamps[u])), "last": vs[-1], "segs": segs,
               "bonus_h": bonus_h.get(u, 0), "sprints": sum(len(g) > 2 and g[2] >= SPRINT_X for g in segs),
               "energy_min": int(sum(g[1] - g[0] for g in segs if len(g) > 2 and 0 < g[2] < SPRINT_X) // 60)}
        row.update({f"v{i + 1}": v for i, v in enumerate(vs)})
        out.append(row)
    out.sort(key=lambda r: (-r["km"], r["since"]))  # empate: quien entró antes
    out = [{"pos": i, **r} for i, r in enumerate(out, 1)]
    return me, posts, out


CORRO = re.compile(r"\bcorr[oó]\b", re.I)   # 💬 "CORRO" in a comment = wants in: welcome DM with their personal link
ESCAPO = re.compile(r"\bescap[oó]\b", re.I)        # 🎁 "ESCAPO" in a comment before the ghost = +3 h at 8 pm Saturday
ESCAPO_U = set()
NOCHE_S = 1796524200                                 # Saturday 5 Dec 2026, 8:30 pm CDMX (7:40 pm = 50 min countdown)
CORRO_NEW = {}
DM_MAX = 25                                    # at most this many DMs per run (the rest go next run)


def send_dms(src, store, rows):
    """💬 A private reply to whoever commented CORRO (once per person). The DM only reaches the person who
    commented, so the link inside already signs them in (their own key, like MI LINK PERSONAL)."""
    if not CORRO_NEW or not hasattr(src, "private_reply"):
        return
    try:
        done = {u.lower() for u in store.rpc("lgv_dm_list")}
    except SystemExit as e:
        print(f"DM: aún no se puede ({e})")
        return
    todo = [(u, cid) for u, cid in CORRO_NEW.items() if u not in done][:DM_MAX]
    if not todo:
        return
    page, pos, sent = src.page(), {r["user"].lower(): r["pos"] for r in rows}, 0
    for u, cid in todo:
        try:
            k = store.rpc("lgv_dm_claim", p_user=u, p_comment=cid)
        except SystemExit as e:
            print(f"DM @{u}: {e}"); continue
        link = f"https://lagranvuelta.com/?k={k}&u={urllib.parse.quote(u)}"
        txt = (f"¡Hola @{u}! 🏃 Ya estás en La Gran Vuelta" + (f" y vas #{pos[u]}" if u in pos else "") + ".\n"
               "Cada comentario = 1 hora corriendo a 40 km/h.\n\n"
               "Mira a tu corredor en vivo, juega el ⚡ TRAMO TURBO y gana tu primera lata:\n" + link +
               "\n\nEse link es tuyo: entras ya verificado. No lo compartas 🔑")
        ok, r = src.private_reply(page, cid, txt)
        if ok:
            sent += 1
            try:
                store.rpc("lgv_dm_mark", p_user=u, p_comment=cid)
            except Exception as e:   # never stop the race for this
                print(f"DM @{u}: enviado, pero no se pudo anotar ({type(e).__name__})")
        else:
            print(f"DM @{u}: Instagram dijo «{r}»")
            if "outside of allowed window" in str(r) or "already" in str(r).lower():
                store.rpc("lgv_dm_mark", p_user=u, p_comment=cid)   # can't be sent anymore: don't retry forever
    print(f"💬 DMs de bienvenida: {sent} de {len(todo)}")


def send_pushes(store, env, old_rows, rows):
    """🔔 Notices to players who turned them on: someone passed you, or your tank is almost empty."""
    key = env.get("LGV_VAPID_PRIVATE")
    if not key or not old_rows:
        return
    try:
        from pywebpush import webpush, WebPushException
    except ImportError:
        print("Avisos: falta pywebpush"); return
    try:
        subs = store.rpc("lgv_push_export")
    except SystemExit as e:
        print(f"Avisos: aún no se puede ({e})"); return
    if not subs:
        return
    old = {r["user"].lower(): r for r in old_rows}
    new = {r["user"].lower(): r for r in rows}
    msgs = {}
    for u in {x[0] for x in subs}:
        a, b = old.get(u), new.get(u)
        if not a or not b:
            continue
        if b["pos"] > a["pos"]:
            passers = [r["user"] for r in rows if r["pos"] < b["pos"] and old.get(r["user"].lower(), {}).get("pos", 10 ** 9) > a["pos"]]
            who = f"@{passers[-1]}" if passers else "Alguien"
            more = f" (y {len(passers) - 1} más)" if len(passers) > 1 else ""
            msgs[u] = {"title": "😱 ¡Te rebasaron!", "body": f"{who}{more} te rebasó. Ahora vas #{b['pos']}. ¡Comenta para recuperar tu lugar!", "tag": "rebase"}
        elif a.get("tank_h", 0) >= 2 > b.get("tank_h", 0) > 0:
            msgs[u] = {"title": "⛽ Se te acaba el tanque", "body": f"Te quedan menos de 2 horas corriendo (vas #{b['pos']}). Comenta en el último video para llenarlo.", "tag": "tanque"}
    sent = 0
    for u, sub in subs:
        if u not in msgs:
            continue
        try:
            webpush(subscription_info=sub, data=json.dumps({**msgs[u], "url": "https://lagranvuelta.com/"}, ensure_ascii=False),
                    vapid_private_key=key, vapid_claims={"sub": "https://lagranvuelta.com"}, ttl=3600)
            sent += 1
        except WebPushException as e:
            if e.response is not None and e.response.status_code in (404, 410):   # they turned it off: forget it
                store.rpc("lgv_push_drop", p_endpoint=sub.get("endpoint", ""))
        except Exception as e:
            print(f"Aviso a @{u}: {type(e).__name__}")
    if sent:
        print(f"🔔 Avisos enviados: {sent}")


def tell_champion(src, store, env):
    """🥇 Only the #1 of yesterday's TRAMO TURBO hears about it (nobody else gets someone else's win):
    a private reply on one of their recent comments, and a 🔔 notice if they turned notices on. Once per day."""
    try:
        c = store.rpc("lgv_champ_todo")
    except SystemExit as e:
        print(f"Campeón del tramo: aún no se puede ({e})"); return
    if not c:
        return
    u, mins, cid, how = c["username"], c["minutes"], c.get("comment_id"), []
    txt = (f"🏆 ¡@{u}, fuiste el #1 del ⚡ TRAMO TURBO de ayer con {mins} min!\n"
           "Nadie corrió mejor que tú. Hoy hay pista nueva: defiende tu corona 👑\nhttps://lagranvuelta.com/")
    if cid and hasattr(src, "private_reply"):
        ok, r = src.private_reply(src.page(), cid, txt)
        if ok:
            how.append("dm")
        else:
            print(f"Campeón @{u}: Instagram dijo «{r}»")
    key = env.get("LGV_VAPID_PRIVATE")
    if key:
        try:
            from pywebpush import webpush
            for su, sub in store.rpc("lgv_push_export") or []:
                if su.lower() == u:
                    try:
                        webpush(subscription_info=sub, data=json.dumps({"title": "🏆 ¡Fuiste el #1 del tramo turbo!", "body": f"Ayer nadie te ganó: {mins} min. Defiende tu corona hoy 👑",
                                "tag": "campeon", "url": "https://lagranvuelta.com/"}, ensure_ascii=False),
                                vapid_private_key=key, vapid_claims={"sub": "https://lagranvuelta.com"}, ttl=86400)
                        how.append("push")
                    except Exception as e:
                        print(f"Campeón @{u}: aviso falló ({type(e).__name__})")
        except Exception as e:
            print(f"Campeón: avisos no disponibles ({type(e).__name__})")
    store.rpc("lgv_champ_mark", p_day=c["day"], p_user=u, p_comment=cid if "dm" in how else None, p_how=",".join(how) or "nada")
    print(f"🥇 Campeón del tramo de ayer @{u} ({mins} min): avisado por {', '.join(how) or 'nada (sin comentario reciente ni avisos)'}")


def rebase_bonus(store, env, old_rows, rows):
    """🏁 Whoever moved up in the table passed someone: 10 min at +5 km/h (max 3 a day, the server counts),
    and a 🔔 notice if they turned notices on."""
    if not old_rows:
        return
    old = {r["user"].lower(): r["pos"] for r in old_rows}
    new = {r["user"].lower(): r["pos"] for r in rows}
    by_pos_old = {r["pos"]: r["user"].lower() for r in old_rows}
    pairs = []
    for u, p in new.items():
        q = old.get(u)
        if q is None or p >= q:
            continue
        passed = [by_pos_old[k] for k in range(p, q) if by_pos_old.get(k) and new.get(by_pos_old[k], 0) > p]
        if passed:
            pairs.append([u, passed[0]])
    if not pairs:
        return
    try:
        got = store.rpc("lgv_rebase_bonus", p_rows=pairs[:400]) or []
    except SystemExit as e:
        print(f"Bonus al rebasar: aún no se puede ({e})"); return
    print(f"🏁 Bonus al rebasar: {len(got)} corredores ganaron 10 min a +5 km/h")
    key = env.get("LGV_VAPID_PRIVATE")
    if not key or not got:
        return
    try:
        from pywebpush import webpush
        subs = store.rpc("lgv_push_export") or []
    except Exception:
        return
    who = {u: v for u, v in got}
    for u, sub in subs:
        if u.lower() in who:
            try:
                webpush(subscription_info=sub, data=json.dumps({"title": f"🎉 ¡Rebasaste a @{who[u.lower()]}!", "body": "Premio: 10 min a +5 km/h. ¡Sigue así!",
                        "tag": "rebasaste", "url": "https://lagranvuelta.com/"}, ensure_ascii=False),
                        vapid_private_key=key, vapid_claims={"sub": "https://lagranvuelta.com"}, ttl=3600)
            except Exception:
                pass


CDMX = datetime.timezone(datetime.timedelta(hours=-6))   # Mexico City, no daylight saving since 2022
PREDICT_HOUR = 21                                       # 🔮 each round is decided at 9 pm Mexico City time
PREDICT_WAIT = 20 * 60                                  # wait for comments made before the cutoff to arrive


def leader_at(rows, t):
    """Who was #1 at instant t (same order as the standings: more km, then who joined first)."""
    best = sorted((r for r in rows if r.get("segs") and r["segs"][0][0] <= t), key=lambda r: (-km_at(r["segs"], t), r["since"]))
    return best[0]["user"] if best else None


def resolve_predictions(store, rows):
    """🔮 Rounds of the last 3 days whose 9 pm has passed: tell Supabase who was #1 (it pays the winners once)."""
    now = time.time()
    today = datetime.datetime.now(CDMX).date()
    for d in range(3, -1, -1):
        day = today - datetime.timedelta(days=d)
        cutoff = datetime.datetime(day.year, day.month, day.day, PREDICT_HOUR, tzinfo=CDMX).timestamp()
        if now < cutoff + PREDICT_WAIT:
            continue
        w = leader_at(rows, cutoff)
        if not w:
            continue
        try:
            r = store.rpc("lgv_predict_resolve", p_round=day.isoformat(), p_winner=w)
        except SystemExit as e:   # the prediction must never stop the race from updating
            print(f"Predicción {day}: no se pudo resolver ({e})")
            continue
        if not r.get("already"):
            print(f"🔮 Predicción {day}: #1 a las 9 pm = @{w} · {r.get('winners', 0)} acertaron (+1 h)")


KINGS_F = HERE / "kings.json"


def update_kings(rows, since, save=True):
    """👑 King of the day: who ran the most km each finished day (Mexico City time). Like the medals, a day is
    decided once, the first run after it ends, and is kept in kings.json for good."""
    kings = json.load(open(KINGS_F, encoding="utf-8")) if KINGS_F.exists() else {}
    today, d = datetime.datetime.now(CDMX).date(), datetime.date.fromisoformat(since)
    while d < today:
        key = d.isoformat()
        if key not in kings:
            a = datetime.datetime(d.year, d.month, d.day, tzinfo=CDMX).timestamp(); b = a + 86400
            # a tie (several ran the whole 24 h) goes to whoever is further ahead in the race at the end of the day
            best = max(((round(km_at(r["segs"], b) - km_at(r["segs"], a), 3), km_at(r["segs"], b), r["user"]) for r in rows if r.get("segs")), default=None)
            if best and best[0] > 0:
                best = (best[0], best[2])
                kings[key] = [best[1], round(best[0], 1)]
                print(f"👑 Rey del día {key}: @{best[1]} con {best[0]:,.0f} km")
        d += datetime.timedelta(days=1)
    if save:
        KINGS_F.write_text(json.dumps(kings, ensure_ascii=False, indent=1), encoding="utf-8")
    return kings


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
    if "--fixture" in args:
        store = MemoryStore()
    else:
        if not env.get("LGV_INGEST_SECRET"):
            raise SystemExit("Falta LGV_INGEST_SECRET (la clave para guardar los comentarios en Supabase).")
        store = Store(env["LGV_INGEST_SECRET"])
    now = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
    hour = datetime.datetime.now(datetime.timezone.utc)
    daily = hour.hour == 9 and hour.minute < 10   # once a day a complete read also removes comments deleted on Instagram
    me, posts, rows = standings(src, since, exclude, store, "--full" in args or daily)
    if not isinstance(store, MemoryStore):   # a test run with --fixture never touches Supabase
        resolve_predictions(store, rows)
        if env.get("LGV_DM") == "1":
            try:
                send_dms(src, store, rows)
            except Exception as e:   # 💬 a DM problem never stops the race
                print(f"DM: falló ({type(e).__name__}: {str(e)[:120]})")
            try:
                tell_champion(src, store, env)
            except Exception as e:   # 🥇 nor does this
                print(f"Campeón: falló ({type(e).__name__}: {str(e)[:120]})")
    kings = update_kings(rows, since, save=not isinstance(store, MemoryStore))
    live_f = HERE / "standings_live.json"
    prev = json.load(open(live_f, encoding="utf-8")) if live_f.exists() else {}
    same = lambda rs: sorted((r["user"], r["comments"], r.get("bonus_h", 0), r.get("sprints", 0), r.get("energy_min", 0)) for r in rs)   # (and 🚀 sprints)   # energy from the website also counts as a change
    new_season = prev.get("season", 1) != SEASON.get("n", 1)
    if not new_season:
        try:
            city_shortcut(prev.get("standings", []), rows, time.time(), save=not isinstance(store, MemoryStore))
        except Exception as e:   # 🏙️ a shortcut problem never stops the race
            print(f"Atajo: falló ({type(e).__name__}: {str(e)[:120]})")
    boosts = {k: LAST_BOOSTS.get(k) for k in ("likes", "shares", "saves", "turbos", "share_hours", "save_hours", "events")}
    if same(prev.get("standings", [])) == same(rows) and len(prev.get("posts", [])) == len(posts) and prev.get("boosts") == boosts and prev.get("kings") == kings and not new_season:
        print(f"Sin comentarios nuevos: el globo se queda como estaba ({len(rows)} corredores).")
        return
    live = {"source": f"Instagram @{me.get('username')} ({len(posts)} posts desde {since})", "rule": "1 comentario = 1 hora corriendo a 40 km/h; sin horas camina a 10 km/h",
            "updated": now, "runners": len(rows), "posts": [{"n": i + 1, "id": m["id"], "date": m["timestamp"], "url": m.get("permalink")} for i, m in enumerate(posts)],
            "boosts": boosts, "kings": kings, "season": SEASON.get("n", 1), "standings": rows}
    (HERE / "standings_live.json").write_text(json.dumps(live, ensure_ascii=False, indent=1), encoding="utf-8")
    if not isinstance(store, MemoryStore):
        try:
            send_pushes(store, env, [] if new_season else prev.get("standings", []), rows)
        except Exception as e:   # 🔔 same for the notices
            print(f"Avisos: falló ({type(e).__name__}: {str(e)[:120]})")
        try:
            rebase_bonus(store, env, [] if new_season else prev.get("standings", []), rows)
        except Exception as e:   # 🏁 and for the overtaking bonus
            print(f"Bonus al rebasar: falló ({type(e).__name__}: {str(e)[:120]})")
    build(rows, "instagram", now, posts[-1].get("permalink"), epoch(posts[-1]["timestamp"]), LAST_BOOSTS, kings)
    b = LAST_BOOSTS
    print(f"❤️ {b.get('likes')} likes (+{b.get('likes_new')} nuevos, {len(b.get('turbos', []))} turbos) · "
          f"📤 {'sin permiso para leer compartidos' if b.get('shares') is None else str(b.get('shares')) + ' compartidos'}")
    print(f"@{me.get('username')}: {len(posts)} posts, {len(rows)} corredores, {sum(r['comments'] for r in rows)} comentarios.")
    for r in rows[:5]:
        print(f"  #{r['pos']} @{r['user']}: {r['comments']} {'comentario' if r['comments'] == 1 else 'comentarios'} = {r['km']:,} km")
    if "--compare" in args:
        compare(rows, args[args.index("--compare") + 1])


if __name__ == "__main__":
    main()
