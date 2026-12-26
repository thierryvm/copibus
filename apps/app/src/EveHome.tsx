import { useEffect, useMemo, useRef, useState } from "react";
import {
  CONNECTION_SOON_S,
  connectionAnswer,
  connectionState,
  dayConnections,
  displayStopName,
  dutyServices,
  feedCovers,
  formatClock,
  nextConnection,
  parseServiceTime,
  partnerBus,
  partnerTrip,
  planDutyDay,
} from "@copibus/core";
import { REGION, savedOrPlannedService, savedVersionId, useDayChoices, useDuties, useNetwork } from "./data.ts";
import { secondsSinceMidnight } from "./clock.ts";
import { cachedCourseMatches } from "./dayStatus.ts";
import { ASK_WAIT_MS, EveAnswerCard } from "./EveAnswer.tsx";
import { useLiveBuses, usePartnerLines } from "./live.ts";
import { sayAfter } from "./Mascot.tsx";
import { useServiceDay } from "./serviceDay.ts";

type Question = "connection" | "next" | "end";
const QUESTIONS: readonly { id: Question; label: string }[] = [
  { id: "connection", label: "Ma correspondance" },
  { id: "next", label: "Mon prochain départ" },
  { id: "end", label: "Ma fin de service" },
];

/** "17:05" → "17 h 05", as Ève says it. */
const said = (sec: number) => formatClock(sec).replace(/^0/, "").replace(":", " h ");

/**
 * Ève's button outside the driving screen: today's service, its next
 * connection with the colleague's live bus, the next departure, the end.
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
      return m?.status === "found" && course ? [{ course, line: m.pkg.route.short_name, stops: m.trip.times, connections: entries[i]?.connections }] : [];
    });
    return { legs, links: dayConnections(legs), end: entries.find((e) => e.kind === "end") };
  }, [versions, service, network, ymd]);

  const link = day ? nextConnection(day.links, nowSec, null) : null;
  const soon = link !== null && link.dueSec - nowSec <= CONNECTION_SOON_S;
  const lines = soon ? [link.c.line] : [];
  const live = useLiveBuses(lines);
  const partnerLines = usePartnerLines(lines);

  const next = day?.legs.find((l) => (l.stops[0]?.departure ?? 0) > nowSec);
  const [question, setQuestion] = useState<{ id: Question | null; at: number; text: string | null }>(() => ({ id: null, at: Date.now(), text: null }));

  const connection = (): string => {
    if (!link) return "Plus de correspondance sur ta feuille aujourd'hui.";
    const partner = partnerLines ? partnerTrip(partnerLines, link.c, ymd, link.where) : null;
    const bus = live && partner ? partnerBus(live, partner, nowMs, nowSec) : null;
    return connectionAnswer({ c: link.c, state: connectionState(link.c, nowSec, bus), nowSec, mySec: link.dueSec, there: nowSec >= link.dueSec });
  };
  const departure = (): string => {
    const first = next?.stops[0];
    return next && first ? `Prochain départ à ${said(first.departure)}, ligne ${next.line}, à ${displayStopName(first.stop.name)}.` : "Tu n'as plus de départ aujourd'hui.";
  };
  const end = (): string => (day?.end ? `Tu finis à ${said(parseServiceTime(day.end.start))}, à ${day.end.place}.` : "Ta feuille ne donne pas l'heure de fin.");
  const answer = (): string => {
    if (!day) {
      if (network.state === "error" || !versions) return "Je n'arrive pas à charger tes horaires. Réessaie quand tu as du réseau.";
      return service === null ? "Pas de service prévu aujourd'hui. Profite !" : `Je n'ai pas la feuille du service ${service} pour ce type de jour.`;
    }
    if (question.id === "connection") return connection();
    if (question.id === "next") return departure();
    if (question.id === "end") return end();
    // One touch, no choice made: the connection when it is near, else what comes next.
    return soon ? connection() : next ? `${departure()}${link ? ` ${connection()}` : ""}` : end();
  };

  const loading = (bundled === undefined && !versions) || (service !== null && network.state === "loading");
  const liveAsked = soon && (question.id === null || question.id === "connection");
  const waits = liveAsked && (live === null || partnerLines === null) && nowMs - question.at < ASK_WAIT_MS;
  if (question.text === null && !loading && !waits) setQuestion({ ...question, text: answer() });

  const saidRef = useRef(0);
  useEffect(() => {
    if (question.text === null || saidRef.current === question.at) return;
    if (sayAfter(question.text)) saidRef.current = question.at;
  }, [question, nowMs]);

  return (
    <EveAnswerCard text={question.text} onClose={onClose} className="is-home">
      {day && (
        <div className="eve-questions" role="group" aria-label="Demander à Ève">
          {QUESTIONS.map((q) => (
            <button key={q.id} type="button" className="btn btn-ghost" onClick={() => setQuestion({ id: q.id, at: Date.now(), text: null })}>
              {q.label}
            </button>
          ))}
        </div>
      )}
    </EveAnswerCard>
  );
}
