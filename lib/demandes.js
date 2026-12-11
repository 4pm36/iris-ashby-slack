// Demandes de feedback envoyées par Iris en message privé, à la fin de chaque entretien.
// Le message contient le feedback global (zone de texte) puis un bouton par note (vert 4-3, rouge 2-1) qui envoie.
// Iris enregistre le feedback dans Ashby au nom de l'intervieweur puis le poste dans le thread du candidat.
// Une seule relance, 30 min après la fin de l'entretien, si le feedback n'est toujours pas soumis.

import {
  JOB_CHANNELS,
  jobPlan,
  ashby,
  listAll,
  getApplication,
  applicationLink,
  getInterview,
  slack,
  slackGet,
  slackUserId,
  fromHmOnly,
  postMessage,
  formatDate,
  isEnglish,
  SCREENING,
} from "./iris.js";
import { screenDebrief, debriefText } from "./debrief.js";

const MIN = 60 * 1000;
const WINDOW = 15 * MIN; // marge si un passage du cron est manqué (le repère évite les doublons)
const RELANCE_AFTER = 30 * MIN;
// Screencall : Iris attend que la note de réunion Notion du call soit transcrite, jusqu'à 10 min après la fin,
// puis envoie le modèle vide ; sans page de réunion Notion pour le call, le modèle vide part dès la fin
const DEBRIEF_WAIT = 10 * MIN;

// ===== Envoi des demandes (appelé chaque minute par le cron) =====
export async function sendFeedbackRequests(now) {
  const t = now.getTime();
  const schedules = await listAll("interviewSchedule.list", { createdAfter: t - 30 * 24 * 60 * MIN });

  const todo = [];
  for (const s of schedules) {
    if (!/scheduled|complete|waitingonfeedback/i.test(String(s.status))) continue; // en attente de feedback : dès la fin de l'entretien
    for (const ev of s.interviewEvents ?? []) {
      // Fin de l'entretien, ou création du créneau s'il a été ajouté dans Ashby après coup
      const end = Math.max(Date.parse(ev.endTime), Date.parse(ev.createdAt ?? 0) || 0);
      if (end <= t && end > t - WINDOW) todo.push({ s, ev, kind: "demande", waiting: t - end < DEBRIEF_WAIT });
      else if (end <= t - RELANCE_AFTER && end > t - RELANCE_AFTER - WINDOW) todo.push({ s, ev, kind: "relance" });
    }
  }

  let sent = 0;
  const feedbackCache = new Map();
  for (const { s, ev, kind, waiting } of todo) {
    try {
      const application = await getApplication(s.applicationId);
      if (!JOB_CHANNELS[application.job?.id]) continue; // poste pas (encore) branché
      const stageKind = (await jobPlan(application.job.id)).kindByStage.get(s.interviewStageId);
      if (stageKind === "reference") continue; // prise de références : pas de demande de note
      // Screencall (étape de screening, ou entretien « Initial Screen / Screencall » pris depuis une autre étape)
      const screen = stageKind === "screening" || SCREENING.test((await getInterview(ev.interviewId)).title ?? "");
      if (screen && fromHmOnly(application.job.id)) continue; // poste confié à un cabinet : rien au screening

      if (!feedbackCache.has(application.id))
        feedbackCache.set(application.id, await listAll("applicationFeedback.list", { applicationId: application.id }));
      const done = feedbackCache.get(application.id);

      for (const user of ev.interviewers ?? []) {
        if (user.isFeedbackRequired === false) continue;
        if (done.some((f) => f.interviewEventId === ev.id && f.submittedByUser?.id === user.id)) continue;
        sent += await sendRequest({ application, ev, user, kind, screen, waiting });
      }
    } catch (e) {
      console.error("demande feedback", ev.id, e);
    }
  }
  return { checked: todo.length, sent };
}

// Exportée aussi pour renvoyer à la main une demande manquée (api/debrief-test.js?envoyer=1)
export async function sendRequest({ application, ev, user, kind, screen = false, waiting = false }) {
  const slackId = await slackUserId(user);
  if (!slackId) return 0;

  // Déjà envoyé ? On relit les derniers messages privés d'Iris avec cette personne.
  let dm = slackId;
  const sentFor = async (k) => {
    if (process.env.DRY_RUN) return null;
    const history = await slackGet("conversations.history", { channel: dm, limit: 100, include_all_metadata: true });
    return history.messages.find(
      (m) => m.metadata?.event_type === "iris_demande" && m.metadata.event_payload?.event_id === ev.id && m.metadata.event_payload?.kind === k
    );
  };
  if (!process.env.DRY_RUN) {
    dm = (await slack("conversations.open", { users: slackId })).channel.id;
    if (await sentFor(kind)) return 0;
  }

  const interview = await getInterview(ev.interviewId);
  const form = await formFor(ev.interviewId);
  const name = application.candidate.name;
  const en0 = isEnglish(application);

  // Screencall : feedback pré-rempli avec le debrief du call (lib/debrief.js), modifiable avant envoi.
  // (texte simple : Slack n'accepte pas de zone de texte riche dans un message)
  // Relance : même texte que la première demande. Pas de note de réunion : on attend, puis modèle vide.
  let initial = null;
  if (screen) {
    if (kind === "relance") {
      const first = await sentFor("demande");
      initial = first?.blocks?.find((b) => b.block_id === "texte")?.element?.initial_value ?? null;
    }
    if (!initial) {
      let debrief = null;
      let noMeeting = false; // aucune page de réunion Notion pour ce call : rien à attendre
      try {
        const interviewer = `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || "le recruteur";
        let meeting;
        ({ debrief, meeting } = await screenDebrief({ application, event: ev, interviewer, en: en0 }));
        noMeeting = !meeting;
      } catch (e) {
        console.error("debrief", ev.id, e); // Notion ou Claude indisponible : modèle vide
      }
      // Page de réunion là mais pas encore transcrite : on réessaie à la minute suivante (jusqu'à DEBRIEF_WAIT).
      // Pas de page du tout : Notion la crée dès le début de l'enregistrement, elle ne viendra plus -> modèle vide tout de suite.
      if (!debrief && waiting && !noMeeting) return 0;
      initial = debriefText(debrief, en0);
      if (await sentFor(kind)) return 0; // un autre passage du cron a envoyé pendant la rédaction
    }
  }
  const who = `*<${applicationLink(application)}|${name}>*`; // nom du candidat, lien vers sa fiche Ashby
  const en = isEnglish(application);
  const intro = en
    ? kind === "relance"
      ? `⏰ Quick reminder: your feedback on ${who} (${interview.title} interview ${formatDate(ev.startTime, true)}) is still pending.`
      : `Your *${interview.title}* interview with ${who} just ended. Share your feedback here: it will be saved in Ashby and added to the candidate's thread.`
    : kind === "relance"
      ? `⏰ Petit rappel : ton feedback sur ${who} (entretien ${interview.title} ${formatDate(ev.startTime)}) est toujours attendu.`
      : `Ton entretien *${interview.title}* avec ${who} vient de se terminer. Donne ton feedback ici, il sera enregistré dans Ashby et ajouté au thread du candidat.`;

  // Tout ce qu'il faut pour enregistrer le feedback, porté par chaque bouton de note (+ la note elle-même)
  const meta = { a: application.id, e: ev.id, u: user.id, n: name, l: applicationLink(application), f: form.formId, np: form.note.path, tp: form.text.path, ...(en ? { en: 1 } : {}) };

  // Un bouton par note : vert pour 4 et 3, rouge pour 2 et 1. Cliquer sur la note envoie le feedback.
  const noteButtons = [...(form.note.selectableValues ?? [])]
    .filter((o) => !o.isArchived)
    .sort((a, b) => Number(b.value) - Number(a.value))
    .map((o) => ({
      type: "button",
      style: Number(o.value) >= 3 ? "primary" : "danger",
      text: { type: "plain_text", text: String(o.value) }, // juste le chiffre
      action_id: `iris_note_${o.value}`,
      value: JSON.stringify({ ...meta, v: String(o.value) }),
    }));

  // "4 = Strong Yes, 3 = Yes, 2 = No, 1 = Strong No" d'après les libellés du formulaire
  const legend = [...(form.note.selectableValues ?? [])]
    .filter((o) => !o.isArchived)
    .sort((a, b) => Number(b.value) - Number(a.value))
    .map((o) => `${o.value} = ${String(o.label).replace(/^\s*\d+\s*-\s*/, "")}`)
    .join(", ");

  const message = (element) => ({
    channel: dm,
    text: intro,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: intro } },
      {
        type: "input",
        block_id: "texte",
        label: { type: "plain_text", text: en ? "Overall feedback" : "Feedback global" },
        element,
      },
      { type: "context", elements: [{ type: "mrkdwn", text: `${en ? "Then click your rating to send" : "Puis clique sur ta note pour envoyer"} 👇  ${legend}` }] },
      { type: "actions", block_id: "note", elements: noteButtons },
      ...(ev.feedbackLink
        ? [{ type: "context", elements: [{ type: "mrkdwn", text: `<${ev.feedbackLink}|${en ? "Open in Ashby" : "Ouvrir dans Ashby"}>` }] }]
        : []),
    ],
    metadata: { event_type: "iris_demande", event_payload: { event_id: ev.id, kind } },
  });
  await postMessage(message({ type: "plain_text_input", action_id: "v", multiline: true, ...(initial ? { initial_value: initial.slice(0, 3000) } : {}) }));
  return 1;
}

// Champs "note globale" et "feedback global" du formulaire de l'entretien
const formCache = new Map();
async function formFor(interviewId) {
  const formId = (await getInterview(interviewId)).feedbackFormDefinitionId;
  if (!formCache.has(formId)) {
    const def = (await ashby("feedbackFormDefinition.info", { feedbackFormDefinitionId: formId })).results;
    const fields = def.formDefinition.sections.flatMap((s) => s.fields.map((x) => x.field ?? x));
    // "AY Feedback Form" : la note globale a un autre titre ("top performers dans 6 mois ?") mais le même path
    const note = fields.find((x) => /overall recommendation/i.test(x.title)) ?? fields.find((x) => x.path === "overall_recommendation");
    const text = fields.find((x) => /feedback global/i.test(x.title)) ?? fields.find((x) => x.path === "feedback");
    formCache.set(formId, { formId, note, text });
  }
  return formCache.get(formId);
}

// ===== Après l'envoi : les autres formulaires du même entretien (demande ou relance) sont remplacés par le merci =====
// Sinon le premier message garde sa zone de texte et ses notes, et laisse croire que le feedback reste à donner.
export async function closeOtherRequests(channel, eventId, keepTs, text) {
  const history = await slackGet("conversations.history", { channel, limit: 100, include_all_metadata: true });
  for (const m of history.messages) {
    if (m.ts === keepTs) continue;
    if (m.metadata?.event_type !== "iris_demande" || m.metadata.event_payload?.event_id !== eventId) continue;
    if (!m.blocks?.some((b) => b.block_id === "note")) continue; // déjà remplacé
    await slack("chat.update", { channel, ts: m.ts, text, blocks: [{ type: "section", text: { type: "mrkdwn", text } }] }).catch((e) =>
      console.error("fermeture demande", m.ts, e)
    );
  }
}

// ===== Clic sur "Envoyer" : enregistre le feedback dans Ashby au nom de l'intervieweur =====
// Renvoie le feedback tel qu'Ashby l'a enregistré.
export async function submitFeedback(value, text, html = null) {
  const m = JSON.parse(value);
  const note = m.v;
  const body = {
    applicationId: m.a,
    interviewEventId: m.e,
    userId: m.u,
    formDefinitionId: m.f,
    feedbackForm: {
      fieldSubmissions: [
        { path: m.np, value: note },
        { path: m.tp, value: html ? { type: "text/html", value: html } : { type: "text/plain", value: text } },
      ],
    },
  };
  // Jusqu'à 3 essais (coupure réseau ou Ashby momentanément indisponible).
  // Texte riche (gras, listes) envoyé en HTML ; si Ashby le refuse, on renvoie en texte simple.
  for (let attempt = 1; ; attempt++) {
    try {
      await ashby("applicationFeedback.submit", body);
      break;
    } catch (e) {
      if (html) {
        console.error("feedback HTML refusé, envoi en texte simple", e.message);
        html = null;
        body.feedbackForm.fieldSubmissions[1].value = { type: "text/plain", value: text };
        continue;
      }
      if (attempt >= 3) throw e;
      await new Promise((r) => setTimeout(r, 1000 * attempt));
    }
  }

  const all = await listAll("applicationFeedback.list", { applicationId: m.a });
  const feedback = all
    .filter((f) => f.interviewEventId === m.e && f.submittedByUser?.id === m.u)
    .sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt))[0];
  return { feedback, name: m.n, link: m.l, note, en: Boolean(m.en) };
}
