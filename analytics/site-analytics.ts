// Supabase Edge Function: site-analytics. JWT verification must be OFF for this function only.
// No user identifiers, raw IP, full URLs, cookies or credentials are collected.
const origins = new Map([["https://mattgrabar.online","portfolio"],["https://www.mattgrabar.online","portfolio"],["https://gym.mattgrabar.online","gym"]]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const kinds = new Set(["view","engagement"]);
const devices = new Set(["mobile","tablet","desktop"]);
const sources = new Set(["direct","search","telegram","portfolio","other"]);
const env = (key) => Deno.env.get(key) || "";
const send = (status, body, origin = "") => new Response(body === null ? null : JSON.stringify(body), {
  status, headers: { "Content-Type":"application/json", "Cache-Control":"no-store",
    ...(origin ? {"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"content-type","Vary":"Origin"} : {}) }
});

async function readJson(req, maxBytes) {
  const n = Number(req.headers.get("content-length") || 0);
  if (n > maxBytes || !req.body) throw new Error("invalid body");
  const reader = req.body.getReader();
  let length = 0; const decoder = new TextDecoder(); let text = "";
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) { await reader.cancel(); throw new Error("too large"); }
      text += decoder.decode(value,{stream:true});
    }
    text += decoder.decode();
    return JSON.parse(text);
  } finally { reader.releaseLock(); }
}

async function rpc(name, params) {
  const url = env("SUPABASE_URL"), key = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) throw new Error("not configured");
  const response = await fetch(url + "/rest/v1/rpc/" + name, {
    method:"POST", headers:{"apikey":key,"Authorization":"Bearer "+key,"Content-Type":"application/json"},
    body:JSON.stringify(params), signal:AbortSignal.timeout(9000)
  });
  if (!response.ok) throw new Error("database unavailable");
  return response.json();
}

async function telegram(text, chat) {
  const token = env("ANALYTICS_TELEGRAM_TOKEN");
  if (!token) throw new Error("telegram not configured");
  const r = await fetch("https://api.telegram.org/bot"+token+"/sendMessage", {
    method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({chat_id:chat,text}), signal:AbortSignal.timeout(8000)
  });
  if (!r.ok) throw new Error("telegram unavailable");
}
function report(rows, days) {
  const result = [days === 1 ? "📊 Статистика за сегодня (Минск)" : "📊 Статистика за последние 7 дней (Минск)"];
  for (const s of rows) {
    const label = s.site === "gym" ? "3D-тур" : "Портфолио";
    const pct = s.views ? Math.round(100*s.mobile/s.views) : 0;
    result.push("", label,
      "Просмотры: "+s.views, "Сеансы: "+s.sessions, "Мобильные: "+pct+"%",
      "Компьютеры: "+s.desktop+", планшеты: "+s.tablet,
      "Источники: прямые "+s.direct+", поиск "+s.search+", Telegram "+s.telegram+", портфолио "+s.portfolio+", другие "+s.other,
      "Среднее активное время: "+s.avg_seconds+" сек.");
  }
  result.push("", "Сеанс — открытая вкладка, а не установленная личность.");
  return result.join("\n");
}
function visitReport(rows, site) {
  const specific = site === "gym" ? " — 3D-тур" : site === "portfolio" ? " — Портфолио" : "";
  const result = ["🕒 Последние просмотры (Минск)"+specific, ""];
  if (!Array.isArray(rows) || rows.length === 0) result.push("Пока нет записей.");
  else for (const row of rows.slice(0,30)) {
    if (row.site !== "gym" && row.site !== "portfolio") continue;
    const label = row.site === "gym" ? "3D-тур" : "Портфолио";
    result.push(row.time+" | "+label+(Number(row.views)>1 ? " ×"+row.views : ""));
  }
  result.push("", "Время округлено до минуты. Повторные открытия учитываются как просмотры.");
  return result.join("\n");
}
async function handle(request) {
  const origin=request.headers.get("origin") || "";
  const secret=env("ANALYTICS_TELEGRAM_WEBHOOK_SECRET");
  const webhook=request.headers.get("x-telegram-bot-api-secret-token") || "";
  if (request.method === "OPTIONS") return origins.has(origin) ? send(204,null,origin) : send(403,{error:"forbidden"});
  if (request.method !== "POST") return send(405,{error:"method"});
  try {
    if (webhook) {
      if (!secret || webhook !== secret || origin) return send(403,{error:"forbidden"});
      const update = await readJson(request,16384);
      const message=update?.message, chat=message?.chat;
      const allowed = env("ANALYTICS_TELEGRAM_CHAT_ID");
      if (!allowed || !chat || chat.type !== "private" || String(chat.id) !== allowed) return send(200,{ok:true});
      const parts=String(message.text || "").trim().split(/\s+/);
      const command=parts[0].split("@")[0].toLowerCase();
      if (command === "/today" || command === "/week") {
        const days=command === "/today" ? 1 : 7;
        const stats=await rpc("matt_analytics_summary",{p_days:days});
        await telegram(report(stats,days),allowed);
      } else if (command === "/visits") {
        const site=(parts[1] || "").toLowerCase();
        if (site && site !== "gym" && site !== "portfolio") {
          await telegram("Используй /visits, /visits gym или /visits portfolio.",allowed);
        } else {
          const visits=await rpc("matt_analytics_visits",{p_site:site || null});
          await telegram(visitReport(visits,site),allowed);
        }
      } else if (command === "/start" || command === "/help") {
        await telegram("Статистика mattgrabar.online\n/today — сегодня\n/week — последние 7 дней\n/visits — время последних просмотров\n/visits gym — только тур\n/visits portfolio — только портфолио",allowed);
      }
      return send(200,{ok:true});
    }
    const site=origins.get(origin);
    if (!site) return send(403,{error:"forbidden"});
    const body=await readJson(request,2048);
    if (!body || typeof body!=="object" || typeof body.event!=="string" || !uuid.test(body.event) ||
        typeof body.session!=="string" || !uuid.test(body.session) || !kinds.has(body.kind) ||
        !devices.has(body.device) || !sources.has(body.source) ||
        !Number.isInteger(body.seconds) || body.seconds<0 || body.seconds>1800 ||
        (body.kind==="view" && body.seconds!==0)) return send(400,{error:"invalid event"},origin);
    const accepted=await rpc("matt_analytics_ingest", {
      p_event:body.event,p_site:site,p_session:body.session,p_kind:body.kind,
      p_device:body.device,p_source:body.source,p_seconds:body.seconds
    });
    return accepted ? send(204,null,origin) : send(429,{error:"limited"},origin);
  } catch {
    return send(503,{error:"unavailable"},origins.has(origin)?origin:"");
  }
}
Deno.serve(handle);
