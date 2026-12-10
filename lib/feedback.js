// Feedback soumis -> messages dans le thread du candidat.
// Utilisé par le cron (feedbacks remplis dans Ashby) et par la fenêtre Slack d'Iris (feedbacks remplis dans Slack).

import {
  JOB_CHANNELS,
  listAll,
  getApplication,
  jobPlan,
  recruiterOf,
  hiringManagerOf,
  postMessage,
  jobTag,
  findThread,
  threadMessages,
  hasMarker,
  mention,
  applicationLink,
  slack,
  slackGet,
  isEnglish,
  fromHmOnly,
} from "./iris.js";
import { debriefMrkdwn, debriefBlock } from "./debrief.js";

// Note globale (1 à 4) et feedback global, lus d'après le formulaire.
export function readFeedback(f) {
  const fields = (f.formDefinition?.sections ?? []).flatMap((s) => (s.fields ?? []).map((x) => x.field ?? x));
  const noteField = fields.find((x) => /overall recommendation/i.test(x.title)) ?? { path: "overall_recommendation" };
  const textField = fields.find((x) => /feedback global/i.test(x.title)) ?? { path: "feedback" };

  let note = f.submittedValues?.[noteField.path];
  const label = noteField.selectableValues?.find((s) => String(s.value) === String(note))?.label;
  note = parseInt(label ?? note, 10);

  let text = f.submittedValues?.[textField.path];
  if (text && typeof text === "object") text = text.value ?? "";
  text = htmlToMrkdwn(String(text ?? "")).trim();
  // Debrief de screencall au format Iris : titres en gras, vraie liste à puces (Ashby les renvoie à plat).
  // block : bloc Slack à poster (text reste le texte de secours des notifications).
  return { note: Number.isFinite(note) ? note : null, text: debriefMrkdwn(text) ?? text, block: debriefBlock(text) };
}

// Feedback en HTML (texte riche) -> texte Slack : gras en *…*, listes en "• ", paragraphes à la ligne
function htmlToMrkdwn(s) {
  if (!/<\/?(p|br|strong|b|em|i|ul|ol|li|div)\b/i.test(s)) return s;
  return s
    .replace(/<\s*br\s*\/?>/gi, "\n")
    .replace(/<\s*(strong|b)\s*>([\s\S]*?)<\/\s*\1\s*>/gi, (_, __, t) => (t.trim() ? `*${t.trim()}*${/\s$/.test(t) ? " " : ""}` : t))
    .replace(/<\s*(em|i)\s*>([\s\S]*?)<\/\s*\1\s*>/gi, (_, __, t) => (t.trim() ? `_${t.trim()}_` : t))
    .replace(/<\/\s*p\s*>\s*<\s*(ul|ol)[^>]*>/gi, "\n") // titre puis liste : la liste juste en dessous
    .replace(/<\s*li[^>]*>/gi, "• ")
    .replace(/<\/\s*li\s*>/gi, "\n")
    .replace(/<\/\s*(p|div|h\d|ul|ol)\s*>/gi, "\n\n")
    .replace(/<\s*(ul|ol)[^>]*>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n");
}

// Poste le feedback (et le message de suite selon la note) dans le thread du candidat.
// Ne poste jamais deux fois le même feedback (repère invisible sur chaque message). Renvoie le nombre de messages postés.
export async function postFeedback(f) {
  const application = await getApplication(f.applicationId);
  const channel = JOB_CHANNELS[application.job?.id];
  if (!channel) return 0; // poste pas (encore) branché

  const plan = await jobPlan(application.job.id);
  // Candidat passé d'un poste à un autre : l'entretien peut venir du plan de l'ancien poste.
  // On prend alors l'étape du poste actuel où l'entretien a été planifié.
  let stage = plan.stageByInterview.get(f.interviewId);
  if (!stage && f.interviewId) {
    const schedules = await listAll("interviewSchedule.list", { applicationId: application.id });
    stage = schedules.find((s) => s.interviewEvents?.some((e) => e.interviewId === f.interviewId))?.interviewStageId;
  }
  const kind = plan.kindByStage.get(stage) ?? null;
  // Prise de références, ou feedback saisi dans Ashby sans entretien (ex. ref check) : rien dans le thread
  if (!f.interviewId || kind === "reference") return 0;
  if (kind === "screening") return fromHmOnly(application.job.id) ? 0 : postScreeningFeedback(f, application, channel);

  const ts = await findThread(channel, application.id);
  if (!ts) {
    console.log("feedback", f.id, "pas de thread pour la candidature", application.id);
    return 0;
  }
  const messages = await threadMessages(channel, ts);
  const sameFeedback = (p) => p.feedback_id === f.id;
  let count = 0;

  const { note, text, block } = readFeedback(f);
  const author = await mention(f.submittedByUser);
  const en = isEnglish(application);

  if (!hasMarker(messages, "iris_feedback", sameFeedback)) {
    // Note en gras, feedback à la ligne (sans citation) ; debrief au format Iris : vraie liste à puces
    const lines = text ? `\n${text}` : "";
    const head = en
      ? `${author} gave a rating of *${note ?? "?"}*${text ? " with this feedback:" : ""}`
      : `${author} a mis la note de *${note ?? "?"}*${text ? " avec ce feedback :" : ""}`;
    await postMessage({
      channel,
      threadTs: ts,
      text: head + lines,
      blocks: block ? [{ type: "section", text: { type: "mrkdwn", text: head } }, block] : undefined,
      metadata: { event_type: "iris_feedback", event_payload: { feedback_id: f.id } },
    });
    count++;
  }

  if (!hasMarker(messages, "iris_suite", sameFeedback)) {
    const suite = await followUp(kind, note, application, f);
    if (suite) {
      await postMessage({
        channel,
        threadTs: ts,
        text: suite,
        metadata: { event_type: "iris_suite", event_payload: { feedback_id: f.id } },
      });
      count++;
    }
  }
  return count;
}

// ===== Feedback de screening =====
// Note 3 ou 4 : ouvre le thread du candidat (ou répond dedans s'il existe déjà) :
//   "@recruteur a mis la note de *3* sur <Candidat> ! @hiring manager, tu retrouveras son feedback en thread."
//   puis le feedback en réponse dans le thread.
// Note 1 ou 2 : rien.
async function postScreeningFeedback(f, application, channel) {
  const { note, text, block } = readFeedback(f);
  if (!note) return 0;
  const name = application.candidate.name;
  const link = applicationLink(application);
  const recruiter = await mention(f.submittedByUser); // le recruteur est l'auteur du feedback de screening
  const en = isEnglish(application);

  if (note <= 2) return 0;

  let ts = await findThread(channel, application.id);
  const messages = ts ? await threadMessages(channel, ts) : [];
  const sameFeedback = (p) => p.feedback_id === f.id;
  let count = 0;

  if (!hasMarker(messages, "iris_feedback", sameFeedback)) {
    const hm = await mention(await hiringManagerOf(application));
    // Aucun hiring manager trouvé dans Ashby : on tague Léa à la place
    const lea = process.env.SLACK_USER_ID ? `<@${process.env.SLACK_USER_ID}>` : "Léa";
    const to = hm || (en ? `${lea} (no hiring manager set in Ashby for this job)` : `${lea} (pas de hiring manager renseigné dans Ashby pour ce poste)`);
    const metadata = { event_type: "iris_feedback", event_payload: { feedback_id: f.id } };
    const posted = await postMessage({
      channel,
      threadTs: ts ?? undefined,
      text: en
        ? `${recruiter} gave <${link}|${name}>${jobTag(application, true)} a rating of *${note}*! ${to}, you'll find their feedback in the thread.`
        : `${recruiter} a mis la note de *${note}* sur <${link}|${name}>${jobTag(application)} ! ${to}, tu retrouveras son feedback en thread.`,
      metadata,
    });
    count++;
    if (!ts) {
      // Le cron et le clic Slack peuvent traiter le même feedback au même instant : si un autre message
      // pour ce feedback a été posté avant le nôtre, on supprime le nôtre et on s'arrête là (l'autre poste la suite).
      const first = await firstRootFor(channel, f.id);
      if (first && first !== posted) {
        await slack("chat.delete", { channel, ts: posted }).catch(() => {});
        return 0;
      }
      ts = posted;
    }
  }

  if (!hasMarker(messages, "iris_suite", sameFeedback)) {
    const quote = text || (en ? "(no comment)" : "(pas de commentaire)"); // texte tel quel, sans citation
    await postMessage({
      channel,
      threadTs: ts,
      text: quote,
      blocks: block ? [block] : undefined, // debrief au format Iris : vraie liste à puces
      metadata: { event_type: "iris_suite", event_payload: { feedback_id: f.id } },
    });
    count++;
  }
  return count;
}

// Plus ancien message principal du channel portant le repère de ce feedback
async function firstRootFor(channel, feedbackId) {
  if (process.env.DRY_RUN) return null;
  const h = await slackGet("conversations.history", { channel, limit: 50, include_all_metadata: true });
  const same = h.messages.filter(
    (m) => m.metadata?.event_type === "iris_feedback" && m.metadata.event_payload?.feedback_id === feedbackId
  );
  return same.length ? same[same.length - 1].ts : null; // l'historique est du plus récent au plus ancien
}

// Message selon l'étape et la note, pour les étapes après le screening (rien pour l'entretien final)
async function followUp(kind, note, application, f) {
  if (!note) return null;
  if (kind === "hm") {
    const recruiter = await mention(await recruiterOf(application));
    if (isEnglish(application))
      return note <= 2
        ? `${recruiter}, unfortunately the candidate did not pass this stage, remember to send them a rejection email 😢`
        : `${recruiter}, the candidate passed this interview and can move on to the next stage 🎉`;
    if (note <= 2)
      return `${recruiter}, malheureusement le candidat a échoué à cette étape, pense à lui envoyer un mail de refus 😢`;
    return `${recruiter}, le candidat a réussi son entretien, il peut passer à l'étape suivante 🎉`;
  }
  return null;
}
