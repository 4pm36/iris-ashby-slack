// Test du debrief de screencall (lib/debrief.js) : message à Léa seulement, sans bouton de note (rien n'est envoyé à Ashby).
// À la main (header Authorization: Bearer CRON_SECRET) :
//   /api/debrief-test?application=<applicationId Ashby>  -> dernier entretien de la candidature

import { getApplication, listAll, postMessage, isEnglish } from "../lib/iris.js";
import { findMeeting, meetingText, screenDebrief, debriefText, debriefFormats } from "../lib/debrief.js";

export const maxDuration = 300;

export async function GET(request) {
  if (request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  const applicationId = new URL(request.url).searchParams.get("application");
  if (!applicationId) return new Response("paramètre application manquant", { status: 400 });

  const application = await getApplication(applicationId);
  const events = (await listAll("interviewSchedule.list", { applicationId }))
    .flatMap((s) => s.interviewEvents ?? [])
    .sort((a, b) => Date.parse(b.startTime) - Date.parse(a.startTime));
  const ev = events[0];
  if (!ev) return Response.json({ error: "aucun entretien" }, { status: 400 });

  const en = isEnglish(application);
  const meeting = await findMeeting(application.candidate.name, ev.startTime);
  const text = meeting ? await meetingText(meeting.id) : "";
  const user = ev.interviewers?.[0] ?? {};
  const interviewer = `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || "le recruteur";
  const { debrief } = await screenDebrief({ application, event: ev, interviewer, en });

  await postMessage({
    channel: process.env.SLACK_USER_ID,
    text: `🧪 Test debrief ${application.candidate.name}`,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: `🧪 *TEST* debrief pré-rempli pour ${application.candidate.name} (${meeting ? `note « ${meeting.title} »` : "pas de note de réunion : modèle vide"}). Rien n'est envoyé.` } },
      { type: "input", block_id: "test", label: { type: "plain_text", text: en ? "Overall feedback" : "Feedback global" }, element: { type: "plain_text_input", action_id: "v", multiline: true, initial_value: debriefText(debrief, en).slice(0, 3000) } },
    ],
  });

  return Response.json({
    meeting: meeting?.title ?? null,
    caractères: text.length,
    sections: [...text.matchAll(/^=== (.+) ===$/gm)].map((m) => m[1]),
    début: text.slice(0, 600),
    debrief,
    html: debriefFormats(debriefText(debrief, en)).html,
  });
}
