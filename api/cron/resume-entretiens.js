// Iris — Résumé quotidien des entretiens (DM Slack à 19h, heure de Paris)
//
// Sources :
//   1. Ashby : entretiens planifiés dans Ashby sur tes process
//   2. Ton Google Agenda : RDV pris via tes liens de réservation ("20 min avec Léa..." / "30 min avec Léa...")
//      -> gardés seulement si la question "Par quel poste es-tu intéressé(e) ?" a une réponse
//
// Variables d'environnement Vercel : ASHBY_API_KEY, SLACK_BOT_TOKEN, SLACK_USER_ID, LEA_EMAIL,
// GOOGLE_ICAL_URL, CRON_SECRET
// En plus : rappel des candidats "en attente de décision" = entretien sur tes process ces 30 derniers jours,
// candidature toujours active, toujours dans l'étape de cet entretien, et aucun autre entretien planifié.
// En plus : alerte si un poste ouvert dans Ashby n'est relié à aucun channel (JOB_CHANNELS) ni marqué
// comme non suivi (UNTRACKED_JOBS). Message envoyé même s'il n'y a eu aucun entretien.
// Test à la main : /api/cron/resume-entretiens?force=1 (avec le header Authorization: Bearer CRON_SECRET)

import { applicationLink, formatDay, JOB_CHANNELS, UNTRACKED_JOBS } from "../../lib/iris.js";

const ASHBY = "https://api.ashbyhq.com";
const TZ = "Europe/Paris";
const BOOKING_TITLE = /min avec Léa/i;
const DAY = 24 * 3600 * 1000;
const BOOKING_QUESTION = "Par quel poste es-tu intéressé(e) ?";

async function ashby(endpoint, body = {}) {
  const res = await fetch(`${ASHBY}/${endpoint}`, {
    method: "POST",
    headers: {
      Authorization: "Basic " + Buffer.from(`${process.env.ASHBY_API_KEY}:`).toString("base64"),
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!json.success) throw new Error(`Ashby ${endpoint}: ${JSON.stringify(json.errors ?? json)}`);
  return json;
}

// Date "AAAA-MM-JJ" et heure, en heure de Paris
function parisDate(d) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
function parisHour(d) {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false }).format(d));
}

// Lien du profil Ashby du candidat (RDV de l'agenda : on n'a pas sa candidature)
function candidateLink(cand) {
  return cand.profileUrl ?? `https://app.ashbyhq.com/candidates/${cand.id}`;
}

// ---------- Google Agenda (fichier iCal) ----------

function parseBookings(ics, today, now) {
  const lines = ics.replace(/\r?\n[ \t]/g, "").split(/\r?\n/); // dé-plie les lignes iCal
  const out = [];
  let ev = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") ev = {};
    else if (line === "END:VEVENT" && ev) {
      const b = toBooking(ev, today, now);
      if (b) out.push(b);
      ev = null;
    } else if (ev) {
      const i = line.indexOf(":");
      if (i < 0) continue;
      const key = line.slice(0, i).split(";")[0];
      const value = line.slice(i + 1);
      if (key === "DTSTART") ev.DTSTART = value;
      else if (key === "ATTENDEE") ev.ATTENDEES = (ev.ATTENDEES ?? "") + " " + value;
      else if (key === "SUMMARY" || key === "DESCRIPTION" || key === "STATUS") ev[key] = value;
    }
  }
  return out;
}

function unescapeIcs(s) {
  return s.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1");
}

function toBooking(ev, today, now) {
  const summary = unescapeIcs(ev.SUMMARY ?? "");
  if (!BOOKING_TITLE.test(summary) || ev.STATUS === "CANCELLED" || !ev.DTSTART) return null;

  // Date de début : "20261104T134500Z" (UTC) ou "20261104T144500" (heure locale)
  const m = ev.DTSTART.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (z) {
    const start = new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +s));
    if (parisDate(start) !== today || start > now) return null;
  } else if (`${y}-${mo}-${d}` !== today) return null;

  // Description : on enlève le HTML et on lit la réponse à la question
  const text = unescapeIcs(ev.DESCRIPTION ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
  const rows = text.split("\n").map((r) => r.trim()).filter(Boolean);
  const q = rows.findIndex((r) => r.startsWith(BOOKING_QUESTION));
  const poste = q >= 0 ? rows[q].slice(BOOKING_QUESTION.length).trim() || rows[q + 1] || "" : "";
  if (!poste) return null; // pas de réponse = pas un candidat

  const name = summary.match(/\(([^)]+)\)\s*$/)?.[1]?.replace(/\s+/g, " ").trim() ?? "";
  const emails = `${text} ${ev.ATTENDEES ?? ""}`.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) ?? [];
  const email = emails.find((e) => !/@beparallel\.com$/i.test(e));
  return { name, email: email?.toLowerCase(), poste };
}

// Tes process : tu es dans l'équipe de recrutement de la candidature, sauf en simple Sourcer
// (ex. poste passé à une autre recruteuse où tu restes Sourcer : ses candidats ne sont plus les tiens).
const inTeam = (app, myId) => (app.hiringTeam ?? []).some((m) => m.userId === myId && !/sourcer/i.test(m.role ?? ""));

// ---------- Cron ----------

export async function GET(request) {
  if (request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return new Response("Unauthorized", { status: 401 });
  }

  const now = new Date();
  const force = new URL(request.url).searchParams.get("force") === "1";
  // Deux crons (17h et 18h UTC) pour gérer heure d'été / d'hiver : on n'envoie qu'à 19h Paris
  if (!force && parisHour(now) !== 19) return Response.json({ skipped: true });

  const today = parisDate(now);

  // Ton ID utilisateur Ashby
  const me = (await ashby("user.search", { email: process.env.LEA_EMAIL })).results;
  const myId = Array.isArray(me) ? me[0]?.id : me?.id;

  const lines = [];
  const seenCandidates = new Set();

  // 1. Ashby : entretiens créés ces 60 derniers jours (pagination)
  const schedules = [];
  let cursor;
  do {
    const r = await ashby("interviewSchedule.list", {
      createdAfter: now.getTime() - 60 * 24 * 3600 * 1000,
      limit: 100,
      ...(cursor ? { cursor } : {}),
    });
    schedules.push(...r.results);
    cursor = r.moreDataAvailable ? r.nextCursor : undefined;
  } while (cursor);

  // Entretiens qui ont eu lieu aujourd'hui (un planning annulé n'est plus "Scheduled"/"Complete" ou n'a plus de créneau)
  const byApplication = new Map(); // applicationId -> Map(interviewerId -> nom ou null)
  const history = new Map(); // applicationId -> { last: {start, stageId}, future, interviewers }
  for (const s of schedules) {
    if (/cancel/i.test(String(s.status))) continue;
    for (const ev of s.interviewEvents ?? []) {
      const start = new Date(ev.startTime);
      const h = history.get(s.applicationId) ?? { last: null, future: false, interviewers: new Set() };
      if (start > now) h.future = true;
      else if (start > now - 30 * DAY) {
        if (!h.last || start > h.last.start) h.last = { start, stageId: s.interviewStageId };
        for (const id of ev.interviewerUserIds ?? []) h.interviewers.add(id);
      }
      history.set(s.applicationId, h);
      if (parisDate(start) !== today || start > now) continue;
      const who = byApplication.get(s.applicationId) ?? new Map();
      for (const id of ev.interviewerUserIds ?? []) if (!who.has(id)) who.set(id, null);
      for (const u of ev.interviewers ?? []) who.set(u.id, `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || null);
      byApplication.set(s.applicationId, who);
    }
  }

  async function userName(id, known) {
    if (known) return known;
    const u = (await ashby("user.info", { userId: id })).results;
    return `${u.firstName} ${u.lastName}`.trim();
  }

  for (const [applicationId, who] of byApplication) {
    const app = (await ashby("application.info", { applicationId })).results;

    // Seulement tes process : tu es dans l'équipe de recrutement ou tu as fait l'entretien
    const inHiringTeam = inTeam(app, myId);
    if (myId && !inHiringTeam && !who.has(myId)) continue;

    const cand = (await ashby("candidate.info", { id: app.candidate.id })).results;
    seenCandidates.add(cand.id);

    const others = [...who].filter(([id]) => id !== myId);
    const names = await Promise.all(others.map(([id, n]) => userName(id, n)));
    const avec = names.length ? ` avec ${names.join(", ")}` : "";

    lines.push(`• <${applicationLink(app)}|${cand.name}> ${app.job?.title ?? ""}${avec}`);
  }

  // 2. Google Agenda : RDV pris via tes liens de réservation
  if (process.env.GOOGLE_ICAL_URL) {
    const ics = await fetch(process.env.GOOGLE_ICAL_URL).then((r) => r.text());
    for (const b of parseBookings(ics, today, now)) {
      let cand;
      if (b.email) {
        const found = (await ashby("candidate.search", { email: b.email })).results;
        cand = Array.isArray(found) ? found[0] : found;
      }
      if (cand && seenCandidates.has(cand.id)) continue; // déjà listé via Ashby
      if (cand) seenCandidates.add(cand.id);

      const nom = cand ? `<${candidateLink(cand)}|${cand.name}>` : b.name;
      lines.push(`• ${nom} ${b.poste}${cand ? "" : " (pas dans Ashby)"}`);
    }
  }

  // 3. Candidats toujours en attente de décision (hors ceux vus aujourd'hui, déjà listés au-dessus)
  const pending = [];
  for (const [applicationId, h] of history) {
    if (!h.last || h.future || parisDate(h.last.start) === today) continue;
    const app = (await ashby("application.info", { applicationId })).results;
    if (seenCandidates.has(app.candidate.id)) continue;
    const inHiringTeam = inTeam(app, myId);
    if (myId && !inHiringTeam && !h.interviewers.has(myId)) continue;
    if (app.status !== "Active" || app.currentInterviewStage?.id !== h.last.stageId) continue;
    const days = Math.floor((now - h.last.start) / DAY);
    pending.push({
      start: h.last.start,
      line:
        `• <${applicationLink(app)}|${app.candidate.name}> ${app.job?.title ?? ""} · ${app.currentInterviewStage.title} · ` +
        `entretien le ${formatDay(h.last.start.toISOString())} (${days} j)`,
    });
  }
  pending.sort((a, b) => a.start - b.start); // les plus anciens d'abord

  // 4. Postes ouverts dans Ashby qu'Iris ne suit pas (oubli de les relier à un channel)
  const unlinked = [];
  cursor = undefined;
  do {
    const r = await ashby("job.list", { status: ["Open"], ...(cursor ? { cursor } : {}) });
    for (const j of r.results) if (!JOB_CHANNELS[j.id] && !UNTRACKED_JOBS.has(j.id)) unlinked.push(j);
    cursor = r.moreDataAvailable ? r.nextCursor : undefined;
  } while (cursor);

  // Le week-end, pas de message s'il n'y a que la liste d'attente
  const weekend = ["Sat", "Sun"].includes(new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short" }).format(now));
  if (lines.length === 0 && unlinked.length === 0 && (pending.length === 0 || weekend))
    return Response.json({ sent: false, reason: "aucun entretien" });

  const parts = [];
  if (lines.length) parts.push(`Résumé des entretiens de la journée :\n\n${lines.join("\n")}`);
  if (pending.length && (lines.length || !weekend))
    parts.push(`Toujours en attente de décision :\n\n${pending.map((p) => p.line).join("\n")}`);
  if (unlinked.length)
    parts.push(
      `:warning: Poste${unlinked.length > 1 ? "s" : ""} ouvert${unlinked.length > 1 ? "s" : ""} dans Ashby relié${unlinked.length > 1 ? "s" : ""} à aucun channel (Iris ne publie rien pour ${unlinked.length > 1 ? "eux" : "lui"}) :\n\n` +
        unlinked.map((j) => `• ${j.title}`).join("\n") +
        `\n\nDis-moi dans quel channel ${unlinked.length > 1 ? "les" : "le"} brancher, ou si Iris ne doit pas ${unlinked.length > 1 ? "les" : "le"} suivre.`
    );
  const text = parts.join("\n\n");
  const slack = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}`,
      "Content-Type": "application/json; charset=utf-8",
    },
    body: JSON.stringify({ channel: process.env.SLACK_USER_ID, text, unfurl_links: false }),
  }).then((r) => r.json());

  if (!slack.ok) throw new Error(`Slack: ${slack.error}`);
  return Response.json({ sent: true, count: lines.length, pending: pending.length, unlinked: unlinked.length });
}
