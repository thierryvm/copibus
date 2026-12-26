import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { SendHorizontal } from "lucide-react";
import {
  CONNECTION_SOON_S,
  MAX_QUESTION_LENGTH,
  alertLabel,
  connectionAnswer,
  connectionState,
  dayConnections,
  displayStopName,
  dutyServices,
  feedCovers,
  nextConnection,
  parseServiceTime,
  partnerBus,
  partnerTrip,
  planDutyDay,
  questionOf,
  type EveQuestion,
} from "@copibus/core";
import { REGION, savedOrPlannedService, savedVersionId, useDayChoices, useDuties, useNetwork } from "./data.ts";
import { secondsSinceMidnight } from "./clock.ts";
import { cachedCourseMatches } from "./dayStatus.ts";
import { ASK_WAIT_MS, EveAnswerCard } from "./EveAnswer.tsx";
import { EveMic } from "./EveMic.tsx";
import { useLiveBuses, usePartnerLines } from "./live.ts";
import { hushEve, sayAfter } from "./Mascot.tsx";
import { breakSentence, dayAhead, daysAhead, nextDutySentence, saidClock } from "./nextDuty.ts";
import { useAlerts } from "./alerts.ts";
import { courseNotices } from "./TecNotice.tsx";
import { useServiceDay } from "./serviceDay.ts";

/** What was asked: a question she knows, null for "just tell me", "unclear" when she did not understand. */
type Asked = EveQuestion | "unclear" | null;
type Choice = { readonly id: EveQuestion; readonly label: string };
const WORK_QUESTIONS: readonly Choice[] = [
  { id: "connection", label: "Ma correspondance" },
  { id: "departure", label: "Mon prochain départ" },
  { id: "break", label: "Ma pause" },
  { id: "end", label: "Ma fin de service" },
  { id: "roadworks", label: "Travaux sur mes lignes" },
  { id: "next-duty", label: "Mon prochain service" },
];
const REST_QUESTIONS: readonly Choice[] = [{ id: "next-duty", label: "Mon prochain service" }];

interface Question {
  readonly id: Asked;
  /** When it was asked: tells two identical questions apart, and how long the live data has been awaited. */
  readonly at: number;
  readonly text: string | null;
}
const newQuestion = (id: Asked, text: string | null = null): Question => ({ id, at: Date.now(), text });

/**
 * Ève's button outside the driving screen: one touch tells what comes next,
 * a button or a sentence (typed, or dictated with the keyboard's microphone)
 * asks something precise. On a day off she tells the next service. Every
 * answer comes from the sheets, the timetable and the live feeds: no AI.
 */
export default function EveHome({ onClose }: { onClose: () => void }) {
  const ymd = useServiceDay();
  const { duties, bundled } = useDuties();
  const network = useNetwork();
  useDayChoices();
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const nowSec = secondsSinceMidnight(ymd, nowMs);

  const versions = duties.state === "ok" ? duties.versions : null;
  const service = versions ? savedOrPlannedService(versions, dutyServices(versions), ymd) : null;
  const day = useMemo(() => {
    if (!versions || service === null || network.state !== "ok") return null;
    const forced = versions.find((v) => v.service === service && v.id === savedVersionId(ymd))?.id ?? null;
    const plan = planDutyDay(versions, service, ymd, network.services, REGION, feedCovers(network.source, ymd), forced, network.packages);
    if (plan.status !== "ready") return null;
    const { entries } = plan.version;
    const legs = cachedCourseMatches(plan.version, network.packages, plan.timetableYmd).flatMap((m, i) => {
      const course = entries[i]?.course;
      if (m?.status !== "found" || !course) return [];
      const rank = entries.slice(0, i).filter((e) => e.kind === "COM").length;
      return [{ course, rank, line: m.pkg.route.short_name, routeId: m.pkg.route.id, tripId: m.trip.id, stops: m.trip.times, connections: entries[i]?.connections }];
    });
    return { legs, links: dayConnections(legs), start: entries[0], end: entries.find((e) => e.kind === "end") };
  }, [versions, service, network, ymd]);

  const link = day ? nextConnection(day.links, nowSec, null) : null;
  const soon = link !== null && link.dueSec - nowSec <= CONNECTION_SOON_S;
  const lines = soon ? [link.c.line] : [];
  const live = useLiveBuses(lines);
  const partnerLines = usePartnerLines(lines);

  const next = day?.legs.find((l) => (l.stops[0]?.departure ?? 0) > nowSec);
  const [question, setQuestion] = useState(() => newQuestion(null));
  const [typed, setTyped] = useState("");
  const [heard, setHeard] = useState<string | null>(null);
  const left = day?.legs.filter((l) => (l.stops.at(-1)?.arrival ?? 0) > nowSec) ?? [];
  const feed = useAlerts(left.map((l) => l.routeId), question.id === "roadworks");

  const connection = (): string => {
    if (!link) return "Plus de correspondance sur ta feuille aujourd'hui.";
    const partner = partnerLines ? partnerTrip(partnerLines, link.c, ymd, link.where) : null;
    const bus = live && partner ? partnerBus(live, partner, nowMs, nowSec) : null;
    return connectionAnswer({ c: link.c, state: connectionState(link.c, nowSec, bus), nowSec, mySec: link.dueSec, there: nowSec >= link.dueSec });
  };
  const departure = (): string => {
    const first = next?.stops[0];
    return next && first ? `Prochain départ à ${saidClock(first.departure)}, ligne ${next.line}, à ${displayStopName(first.stop.name)}.` : "Tu n'as plus de départ aujourd'hui.";
  };
  const end = (): string => (day?.end ? `Tu finis à ${saidClock(parseServiceTime(day.end.start))}, à ${day.end.place}.` : "Ta feuille ne donne pas l'heure de fin.");
  const nextDuty = (): string => {
    if (!versions) return "Je n'arrive pas à charger tes services. Réessaie quand tu as du réseau.";
    const later = nextDutySentence(daysAhead(versions, network, ymd), ymd);
    const begins = day?.start ? parseServiceTime(day.start.start) : null;
    return begins !== null && day?.start && nowSec < begins ? `Aujourd'hui, le ${service} commence à ${saidClock(begins)}, à ${day.start.place}. ${later}` : later;
  };
  const roadworks = (): string => {
    if (left.length === 0) return "Tu n'as plus de course aujourd'hui.";
    if (!feed) return "Je n'arrive pas à lire les avis du TEC pour l'instant. Regarde sur letec.be.";
    // The same works usually touch several courses: told once, with all of them.
    const touched = new Map<string, Set<string>>();
    for (const l of left) {
      for (const n of courseNotices(feed, l, ymd)) {
        const label = alertLabel(n).replaceAll(" · ", ", ");
        touched.set(label, (touched.get(label) ?? new Set()).add(l.course));
      }
    }
    const told = [...touched].map(([label, courses]) => `${label} : course${courses.size > 1 ? "s" : ""} ${[...courses].join(", ")}.`);
    return told.length > 0 ? `${told.join(" ")} Le détail est dans Aujourd'hui.` : "Aucun avis du TEC sur les courses qu'il te reste aujourd'hui.";
  };
  const answer = (): string => {
    if (question.id === "unclear") return "Je n'ai pas compris. Demande-le autrement, ou touche une question ci-dessous.";
    if (question.id === "next-duty") return nextDuty();
    if (question.id === "stop" || question.id === "delay") return "Ça, je le sais seulement en conduite, quand je suis ton bus. Lance ta course avec « C'est parti ».";
    if (!day) {
      if (!versions) return "Je n'arrive pas à charger tes horaires. Réessaie quand tu as du réseau.";
      if (service === null) {
        const off = dayAhead(versions, network, ymd).kind === "off";
        return `${off ? "Pas de service prévu aujourd'hui, profite !" : "Je n'ai aucun service pour toi aujourd'hui."} ${nextDuty()}`;
      }
      if (network.state === "error") return "Je n'arrive pas à charger tes horaires. Réessaie quand tu as du réseau.";
      return `Je n'ai pas la feuille du service ${service} pour ce type de jour.`;
    }
    if (question.id === "connection") return connection();
    if (question.id === "departure") return departure();
    if (question.id === "break") return breakSentence(day.legs, nowSec);
    if (question.id === "roadworks") return roadworks();
    if (question.id === "end") return end();
    if (day.end && nowSec > parseServiceTime(day.end.start)) return `Ton service est fini. ${nextDuty()}`;
    // One touch, no choice made: the connection when it is near, else what comes next.
    return soon ? connection() : next ? `${departure()}${link ? ` ${connection()}` : ""}` : end();
  };

  const loading = (bundled === undefined && !versions) || (service !== null && network.state === "loading");
  // The next service is known from the planning alone: the network only adds its hours, so it is not awaited for long.
  const hoursAwaited = network.state === "loading" && nowMs - question.at < ASK_WAIT_MS;
  const liveAsked = soon && (question.id === null || question.id === "connection");
  const waits = liveAsked && (live === null || partnerLines === null) && nowMs - question.at < ASK_WAIT_MS;
  const noticesAwaited = question.id === "roadworks" && left.length > 0 && feed === null && nowMs - question.at < ASK_WAIT_MS;
  if (question.text === null && !loading && !waits && !hoursAwaited && !noticesAwaited) setQuestion({ ...question, text: answer() });

  const saidRef = useRef(0);
  useEffect(() => {
    if (question.text === null || saidRef.current === question.at) return;
    if (sayAfter(question.text)) saidRef.current = question.at;
  }, [question, nowMs]);

  const ask = (id: Asked, words: string | null = null) => {
    setHeard(words);
    if (id === "hush") return onClose();
    // The same words again, said again.
    if (id === "repeat") return setQuestion(newQuestion(question.id, question.text));
    setQuestion(newQuestion(id));
  };
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (typed.trim() === "") return;
    setTyped("");
    // Closes the phone's keyboard: it hides the answer.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    ask(questionOf(typed) ?? "unclear");
  };

  return (
    <EveAnswerCard text={question.text} onClose={onClose} className="is-home">
      {heard !== null && <p className="eve-heard muted">J'ai entendu : « {heard} »</p>}
      <EveMic onHeard={(words) => ask(questionOf(words) ?? "unclear", words)} />
      <form className="eve-type" onSubmit={onSubmit}>
        <label htmlFor="eve-typed">Ou écris ta question</label>
        <div className="eve-type-row">
          <input
            id="eve-typed"
            type="text"
            lang="fr"
            autoComplete="off"
            enterKeyHint="send"
            maxLength={MAX_QUESTION_LENGTH}
            placeholder={day ? "Où est ma correspondance ?" : "Je travaille demain ?"}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            // Her voice would end up in the dictation.
            onFocus={() => hushEve("the driver asks")}
          />
          <button type="submit" className="btn" aria-label="Envoyer à Ève" disabled={typed.trim() === ""}>
            <SendHorizontal className="ico" aria-hidden="true" />
          </button>
        </div>
      </form>
      <div className="eve-questions" role="group" aria-label="Demander à Ève">
        {(day ? WORK_QUESTIONS : REST_QUESTIONS).map((q) => (
          <button key={q.id} type="button" className="btn btn-ghost" onClick={() => ask(q.id)}>
            {q.label}
          </button>
        ))}
      </div>
    </EveAnswerCard>
  );
}
