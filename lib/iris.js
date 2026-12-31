import crypto from "node:crypto";

// ===== Configuration =====
// Un poste Ashby -> un channel Slack.
// Pour ajouter un poste plus tard : ajouter une ligne ici.
// L'ID du channel se trouve dans Slack : clic droit sur le channel > Copier le lien (fin de l'URL, commence par "C").
export const JOB_CHANNELS = {
  "7788d2f2-bbd0-4a8d-8ee5-a778ee2c3099": "C0C6U9EPCD6", // First RevOps -> #hiring-revops
  "de7389d9-ff36-4984-931f-3c6b0e81469a": "C0CDLV3HD1S", // Ops Associate -> #hiring-ops-associate
  "5d3ab3a8-67d9-4a64-ab11-124f49ee07a8": "C0B8B10B5L3", // Account Executive -> #hiring-am-ae
  "b2246beb-6b2f-46dd-a7a0-021275dda9da": "C0B1G5VF53Q", // Product Manager -> #hiring-product-manager
  "0f9b445a-b529-4e7e-b9d7-4a5ee2410e70": "C0B1X4HE6M7", // Senior Fullstack Engineer -> #hiring-fullstack-engineer
  "c37a51ce-57a0-48bd-973b-f5981b35780e": "C0BHLU3FQSG", // Senior SRE / DevOps Engineer -> #hiring-sre
  "5cecffc2-06f4-4450-b621-d6ef5de19aab": "C0BCTFGSN4V", // AI Engineer -> #hiring-ai-engineer
  "14126061-f8c4-4f52-81af-16111824b8b3": "C0C04C6D7A8", // Forward Deployed Engineer -> #hiring-fde
  "6e3d6712-7d0b-4fa7-a6a9-a28cb8e22202": "C0CHD0L0WTA", // Engineering Manager -> #hiring-em
  "4cb761d1-fd24-479f-972e-7a9bd9ccee60": "C0B807M5HFY", // Deployment Strategist -> #hiring-deployment-strategist
  "439697fe-7e19-47a8-9ebd-0e5c96c3fa96": "C0BAT43J8P7", // Marketing Manager -> #hiring-marketing-manager
  "1ab65641-6971-492b-bc0e-55fcdca72379": "C0CHD7MSY80", // Product Designer -> #hiring-product-designer
  "92972f23-57b3-47a2-b957-0e4cd1e2212b": "C0CN5CL593M", // People Experience Manager -> #hiring-people-experience-manager
  "bba70120-c232-4c0c-8139-50b86bcfd030": "C0CN5CL593M", // Talent & People Ops -> #hiring-talent-people-ops (ancien channel People Experience Manager)
  "ac393198-75a8-480e-8775-2c58a430f27f": "C0CN6LC1R9T", // DIM -> #hiring-dim-mco
  "c81c8a69-8259-4a4e-a351-0b37a7d2740a": "C0CL3FZJV8D", // Lead Customer Success -> #hiring-lead-cs
  "a5efe84c-a9ce-4d4b-8ecc-205ce6cd6de8": "C0B8B10B5L3", // Key Account Manager - Private Accounts -> #hiring-ae-kam (partagé avec Account Executive)
  "31226e3e-5c95-44d8-8fcd-00eb6d1e9087": "C0CL6GLNA0J", // Accounts Receivable Specialist -> #hiring-accounts-receivable-specialist
  "80e2a8e1-cecb-463c-b7ae-ca3b77fdde43": "C0CCNHQPH1T", // GTM Lead Germany -> #hiring-germany-gtm-lead-parallelxnimble
  "8b9d64bf-fc4b-475f-820e-641ba7fdd8a4": "C0CM1UCDZ3J", // Engineering Lead, Germany -> #hiring-germany-engineering-lead-parallelxnimble
  "a556aa15-6860-4555-bd48-6e6492f93970": "C0CRJKK9A1K", // Medical Lead, Germany -> #hiring-medical-lead-parallelxrecrutiv (partagé avec Recrutiv)
  "2ad20097-c136-4d8c-a993-bc9d5f4f52ee": "C0CP2PJ1NSX", // GTM Lead US -> #ext-gtm-lead-parallel-x-swingsearch (partagé avec Swingsearch)
  "15fdcfc3-4a8e-4bb8-9a8e-5ba906f54e35": "C0CP2Q1MMD1", // Engineering Lead, US -> #ext-eng-lead-parallel-x-swingsearch (partagé avec Swingsearch)
  "2d7aed2c-0a8e-40d6-b9ad-6561ca5d342b": "C0CP0EWNDM5", // Software Engineer, AI Agents (early career) -> #hiring-fullstack-engineer-early-career
  "70ee22c1-93de-46ec-a1c0-c00ca538a876": "C0CNF0ZSNB0", // Medical Coding Lead, US -> #hiring-medical-coding-lead-us
  "fb61d4df-fb73-47cf-a7d5-d3d8225efe8c": "C0CRRHP3QMC", // TIM -> channel créé le 11/12/2026
};

// Postes ouverts qu'Iris ne suit volontairement pas : pas d'alerte "poste non relié" dans le résumé de 19h.
export const UNTRACKED_JOBS = new Set([]);

// Postes pour lesquels Iris écrit en anglais : messages dans le channel et messages privés aux intervieweurs.
// Les messages à Léa (résumés, alertes) et le tri des CV restent en français.
const ENGLISH_JOBS = new Set([
  "80e2a8e1-cecb-463c-b7ae-ca3b77fdde43", // GTM Lead Germany
  "8b9d64bf-fc4b-475f-820e-641ba7fdd8a4", // Engineering Lead, Germany
  "a556aa15-6860-4555-bd48-6e6492f93970", // Head of Medical Coding, Germany
  "2ad20097-c136-4d8c-a993-bc9d5f4f52ee", // GTM Lead US
  "15fdcfc3-4a8e-4bb8-9a8e-5ba906f54e35", // Engineering Lead, US
  "70ee22c1-93de-46ec-a1c0-c00ca538a876", // Medical Coding Lead, US
]);
export const isEnglish = (application) => ENGLISH_JOBS.has(application?.job?.id);

// Postes confiés à un cabinet (Swingsearch, Recrutiv) qui pousse lui-même ses profils dans le channel : Iris n'intervient
// qu'à partir de l'entretien hiring manager (RDV avec Paul). Rien au screening (ni message, ni demande de feedback). Le tri des CV continue.
const FROM_HM_JOBS = new Set([
  "2ad20097-c136-4d8c-a993-bc9d5f4f52ee", // GTM Lead US
  "15fdcfc3-4a8e-4bb8-9a8e-5ba906f54e35", // Engineering Lead, US
  "a556aa15-6860-4555-bd48-6e6492f93970", // Medical Lead, Germany (Recrutiv)
]);
export const fromHmOnly = (jobId) => FROM_HM_JOBS.has(jobId);

// Candidature arrivée par referral (lien de referral Ashby d'un salarié, ou referral saisi à la main) :
// source de type "Referral" dans Ashby. Jamais écartée ni refusée par Iris.
export const isReferral = (application) => /^referral$/i.test(application?.source?.sourceType?.title ?? "");

// Channel partagé par plusieurs postes (ex. #hiring-ae-kam : Account Executive + KAM) : le poste est précisé
// après le nom du candidat dans le message qui ouvre son thread. Rien sinon.
export function jobTag(application, en) {
  const channel = JOB_CHANNELS[application?.job?.id];
  if (!channel || Object.values(JOB_CHANNELS).filter((c) => c === channel).length < 2) return "";
  return en ? ` (${application.job.title} position)` : ` (poste ${application.job.title})`;
}

const TIMEZONE = "Europe/Paris";

// ===== Ashby =====
const API = "https://api.ashbyhq.com";

export async function ashby(endpoint, body) {
  const auth = Buffer.from(`${process.env.ASHBY_API_KEY}:`).toString("base64");
  // Lectures seulement : réessayées si Ashby est saturé (429) ou en panne passagère (5xx / page d'erreur HTML)
  const retries = /\.(list|info|search)$/.test(endpoint) ? 3 : 0;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${API}/${endpoint}`, {
      method: "POST",
      headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const raw = await res.text();
    let json = null;
    try {
      json = JSON.parse(raw);
    } catch {}
    if ((!json || res.status === 429 || res.status >= 500) && attempt < retries) {
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      continue;
    }
    if (!json) throw new Error(`Ashby ${endpoint}: HTTP ${res.status}, réponse non JSON (${raw.slice(0, 80).replace(/\s+/g, " ")})`);
    if (!json.success) throw new Error(`Ashby ${endpoint}: ${JSON.stringify(json.errors ?? json)}`);
    return json;
  }
}
const call = async (endpoint, body) => (await ashby(endpoint, body)).results;

// Toutes les pages d'une liste Ashby
export async function listAll(endpoint, body) {
  const out = [];
  let cursor;
  do {
    const r = await ashby(endpoint, { limit: 100, ...body, ...(cursor ? { cursor } : {}) });
    out.push(...r.results);
    cursor = r.moreDataAvailable ? r.nextCursor : undefined;
  } while (cursor);
  return out;
}

export function verifySignature(rawBody, header) {
  const digest = crypto
    .createHmac("sha256", process.env.ASHBY_WEBHOOK_SECRET)
    .update(rawBody)
    .digest("hex");
  const expected = Buffer.from(`sha256=${digest}`);
  const received = Buffer.from(header || "");
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}

export const getApplication = (applicationId) => call("application.info", { applicationId });

const interviewCache = new Map();
export async function getInterview(id) {
  if (!interviewCache.has(id)) interviewCache.set(id, await call("interview.info", { id }));
  return interviewCache.get(id);
}

// Lien vers la candidature dans Ashby (format validé par Léa le 16/11/2026 ; le lien court ne s'ouvre pas).
// Garder "/applications/<id>" dans l'URL : c'est ce qui permet de retrouver le thread du candidat.
export function applicationLink(application) {
  const c = application.candidate.id;
  const a = application.id;
  return `https://app.ashbyhq.com/candidates/${c}/applications/${a}/feed/right-side/candidates/${c}/applications/${a}/feed`;
}

// ===== Étapes =====
// Règle : Screening = "Initial Screen" / "Screencall"
//         Hiring Manager = "First Round" / "HM itw"
//         Final = toute étape active après l'étape Hiring Manager, sauf "References"
export const SCREENING = /initial screen|screencall/i;
const HIRING_MANAGER = /first round|hm itw/i;
const REFERENCE = /reference/i; // prises de références : Iris ne fait rien (ni RDV, ni demande de note, ni feedback)

const planCache = new Map();
// Étapes du poste : id d'étape -> étape (screening / hm / final / reference / null), id d'entretien -> id d'étape
export async function jobPlan(jobId) {
  if (planCache.has(jobId)) return planCache.get(jobId);
  const plan = await call("jobInterviewPlan.info", { jobId });
  const stages = [...plan.stages].sort((a, b) => a.orderInInterviewPlan - b.orderInInterviewPlan);
  const hmOrder = stages.find((s) => HIRING_MANAGER.test(s.title))?.orderInInterviewPlan;
  // Toute étape AVANT le screening (Hot lead, Application Review…) compte comme screening :
  // un Screencall pris depuis ces étapes ne poste rien, et son feedback suit la règle du screening.
  const screeningOrder = stages.find((s) => SCREENING.test(s.title))?.orderInInterviewPlan;
  const kindByStage = new Map();
  const stageByInterview = new Map();
  for (const s of stages) {
    let kind = null;
    if (SCREENING.test(s.title) || (screeningOrder != null && s.orderInInterviewPlan < screeningOrder)) kind = "screening";
    else if (HIRING_MANAGER.test(s.title)) kind = "hm";
    else if (REFERENCE.test(s.title)) kind = "reference";
    else if (hmOrder != null && s.orderInInterviewPlan > hmOrder && s.type === "Active" && !/reference/i.test(s.title))
      kind = "final";
    kindByStage.set(s.id, kind);
    for (const a of s.activities ?? []) for (const i of a.interviews ?? []) stageByInterview.set(i.interviewId, s.id);
  }
  const result = { kindByStage, stageByInterview };
  planCache.set(jobId, result);
  return result;
}

// ===== Recruteur / Hiring manager d'une candidature =====
// Recruteur = la personne qui a fait l'entretien de screening ; hiring manager = celle du First Round.
// Si l'entretien n'a pas (encore) eu lieu : le rôle "Recruiter" / "Hiring Manager" de la Hiring Team Ashby.
async function interviewerOfStage(application, kind) {
  const plan = await jobPlan(application.job.id);
  const schedules = await listAll("interviewSchedule.list", { applicationId: application.id });
  const events = schedules
    .filter((s) => plan.kindByStage.get(s.interviewStageId) === kind && /scheduled|complete/i.test(String(s.status)))
    .flatMap((s) => s.interviewEvents ?? [])
    .sort((a, b) => new Date(a.startTime) - new Date(b.startTime));
  return events.flatMap((e) => e.interviewers ?? [])[0] ?? null;
}

// Rôle cherché dans la Hiring Team de la candidature, puis dans celle du poste.
const jobCache = new Map();
async function hiringTeamRole(application, role) {
  const own = (application.hiringTeam ?? []).find((m) => m.role === role);
  if (own) return own;
  const jobId = application.job?.id;
  if (!jobId) return null;
  if (!jobCache.has(jobId)) jobCache.set(jobId, await call("job.info", { id: jobId }));
  return (jobCache.get(jobId).hiringTeam ?? []).find((m) => m.role === role) ?? null;
}

export async function recruiterOf(application) {
  return (await interviewerOfStage(application, "screening")) ?? (await hiringTeamRole(application, "Recruiter"));
}

export async function hiringManagerOf(application) {
  return (await interviewerOfStage(application, "hm")) ?? (await hiringTeamRole(application, "Hiring Manager"));
}

// ===== Slack =====
export async function slack(method, body) {
  const res = await fetch(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}`,
      "Content-Type": "application/json; charset=utf-8",
    },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!json.ok) throw new Error(`Slack ${method}: ${json.error}`);
  return json;
}

// Lectures Slack en POST "form-urlencoded" (format accepté par toutes les méthodes Slack).
export async function slackGet(method, params) {
  const res = await fetch(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.SLACK_BOT_TOKEN}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])),
  });
  const json = await res.json();
  if (!json.ok) throw new Error(`Slack ${method}: ${json.error}`);
  return json;
}

// metadata : repère invisible attaché au message ({ event_type, event_payload }), relu pour éviter les doublons.
// DRY_RUN=1 : affiche le message au lieu de le poster (tests en local).
export async function postMessage({ channel, text, threadTs, metadata, blocks }) {
  if (process.env.DRY_RUN) {
    console.log(`\n[DRY RUN] ${threadTs ? `réponse dans le thread ${threadTs}` : "nouveau message"} (${channel})` +
      (metadata ? ` ${JSON.stringify(metadata)}` : "") + `\n${text}` + (blocks ? `\n[+ ${blocks.length} blocs]` : ""));
    return threadTs ?? "dry-run-ts";
  }
  const json = await slack("chat.postMessage", { channel, text, blocks, thread_ts: threadTs, unfurl_links: false, metadata });
  return json.ts;
}

// Retrouve le message principal du candidat : un message posté par Iris qui contient le lien vers sa candidature Ashby.
// Seulement ceux d'Iris : un message d'une personne qui cite plusieurs candidats (ex. un tri collé à la main)
// ne doit pas devenir le thread du candidat.
// Parcourt les 1000 derniers messages du channel (largement assez pour un channel de poste).
let irisBotId;
export async function findThread(channel, applicationId) {
  irisBotId ??= (await slack("auth.test", {})).bot_id;
  let cursor;
  for (let page = 0; page < 5; page++) {
    const json = await slackGet("conversations.history", { channel, limit: 200, ...(cursor ? { cursor } : {}) });
    const hit = json.messages.find((m) => m.bot_id === irisBotId && m.text?.includes(`/applications/${applicationId}`));
    if (hit) return hit.ts;
    cursor = json.response_metadata?.next_cursor;
    if (!cursor) break;
  }
  return null;
}

// Messages déjà postés dans le thread (message principal + réponses) : texte + repère invisible.
export async function threadMessages(channel, ts) {
  const unescape = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const out = [];
  let cursor;
  do {
    const json = await slackGet("conversations.replies", {
      channel, ts, limit: 200, include_all_metadata: true, ...(cursor ? { cursor } : {}),
    });
    out.push(...json.messages.map((m) => ({ ts: m.ts, text: unescape(m.text || ""), metadata: m.metadata ?? null })));
    cursor = json.response_metadata?.next_cursor;
  } while (cursor);
  return out;
}

export const hasMarker = (messages, type, test) =>
  messages.some((m) => m.metadata?.event_type === type && test(m.metadata.event_payload ?? {}));

// ===== Format des messages =====
function parisParts(iso, en = false) {
  return Object.fromEntries(
    new Intl.DateTimeFormat(en ? "en-GB" : "fr-FR", {
      timeZone: TIMEZONE,
      weekday: "short",
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value])
  );
}

// "14h" ou "14h30"
// en : "14:00"
export function formatHour(iso, en = false) {
  const p = parisParts(iso, en);
  if (en) return `${p.hour}:${p.minute}`;
  return `${Number(p.hour)}h${p.minute === "00" ? "" : p.minute}`;
}

// "mar. 28/10" (en : "Tue 28/10")
export function formatDay(iso, en = false) {
  const p = parisParts(iso, en);
  return `${p.weekday} ${p.day}/${p.month}`;
}

// "le *mar. 28/10* à *14h*" : date et heure en gras, pas le "à"
// en : "on *Tue 28/10* at *14:00*"
export function formatDate(iso, en = false) {
  if (en) return `on *${formatDay(iso, true)}* at *${formatHour(iso, true)}*`;
  return `le *${formatDay(iso)}* à *${formatHour(iso)}*`;
}

// Tag Slack d'une personne Ashby (retrouvée par son email). Si introuvable : son prénom.
const slackIdCache = new Map();
// Personnes dont l'email Ashby ne correspond à aucun compte Slack actif (email Ashby -> ID Slack)
const SLACK_ALIASES = {
  "quentin@beparallel.com": "U07QQ8K75EF", // Quentin Jarrion (compte Slack en @kiosk.so)
};

export async function slackUserId(user) {
  if (!user?.email) return null;
  const alias = SLACK_ALIASES[user.email.toLowerCase()];
  if (alias) return alias;
  if (!slackIdCache.has(user.email)) {
    let id = null;
    try {
      id = (await slackGet("users.lookupByEmail", { email: user.email })).user.id;
    } catch {}
    slackIdCache.set(user.email, id);
  }
  return slackIdCache.get(user.email);
}

export async function mention(user) {
  const id = await slackUserId(user);
  return id ? `<@${id}>` : user?.firstName || "";
}

export async function mentionAll(users) {
  const tags = [];
  for (const u of users || []) tags.push(await mention(u));
  return tags.filter(Boolean).join(", ");
}
