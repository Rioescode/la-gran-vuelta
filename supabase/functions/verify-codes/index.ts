// La Gran Vuelta: busca los códigos de verificación en los comentarios más nuevos de Instagram.
// Lo llama pg_cron cada minuto (solo si hay códigos esperando). Secretos de la función: IG_TOKEN, IG_USER_ID.
// El secreto del cron vive en la base de datos (private.config) y se comprueba con check_cron_secret().
import { createClient } from "jsr:@supabase/supabase-js@2";

const G = "https://graph.facebook.com/v23.0";
const env = (k: string) => Deno.env.get(k) ?? "";
const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
const norm = (s: string) => (s || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); // "gv ety8" == "GV-ETY8"

async function ig(url: string) {
  const r = await fetch(url);
  const j = await r.json();
  if (j.error) throw new Error(`Instagram: ${j.error.message}`); // the token is never logged
  return j;
}

Deno.serve(async (req) => {
  const { data: ok } = await sb.rpc("check_cron_secret", { s: req.headers.get("x-cron-secret") ?? "" });
  if (ok !== true) return new Response("no autorizado", { status: 401 });
  if (!env("IG_TOKEN") || !env("IG_USER_ID")) return Response.json({ error: "faltan IG_TOKEN / IG_USER_ID" }, { status: 500 });
  const since = new Date(Date.now() - 2 * 3600e3).toISOString();
  const { data: pending, error } = await sb.from("claims").select("id,username,code,created_at")
    .eq("status", "pending").gt("created_at", since);
  if (error) return Response.json({ error: error.message }, { status: 500 });
  if (!pending?.length) return Response.json({ pending: 0 });

  const want = new Map(pending.map((p) => [`${p.username}|${norm(p.code)}`, p]));
  const oldest = Math.min(...pending.map((p) => Date.parse(p.created_at))) - 120e3;
  const tok = encodeURIComponent(env("IG_TOKEN"));
  const media = await ig(`${G}/${env("IG_USER_ID")}/media?fields=id&limit=2&access_token=${tok}`);
  const found: { id: string; username: string; comment: string }[] = [];

  for (const m of media.data ?? []) {
    // comments come newest first: read until we pass the oldest pending code (at most 5 pages)
    let url: string | undefined = `${G}/${m.id}/comments?fields=id,username,text,timestamp&limit=100&access_token=${tok}`;
    for (let page = 0; url && page < 5; page++) {
      const r = await ig(url);
      for (const c of r.data ?? []) {
        const user = (c.username || "").toLowerCase(), text = norm(c.text);
        for (const [key, p] of want) {
          if (key.startsWith(user + "|") && text.includes(norm(p.code))) {
            found.push({ id: p.id, username: p.username, comment: c.id }); want.delete(key);
          }
        }
      }
      const last = r.data?.at(-1);
      if (!last || Date.parse(last.timestamp) < oldest || !want.size) break;
      url = r.paging?.next;
    }
  }

  const now = new Date().toISOString();
  for (const f of found) {
    await sb.from("claims").update({ status: "verified", verified_at: now, comment_id: f.comment }).eq("id", f.id);
    await sb.from("players").upsert({ username: f.username, verified_at: now });
  }
  return Response.json({ pending: pending.length, verified: found.map((f) => f.username) });
});
