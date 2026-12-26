import { useEffect, useMemo, useRef, useState } from "react";
import { lineAnswer, lineOfRoute, meetingAnswer, meetingPlaces, parseNetworkIndex, type ColleagueQuestion, type NetworkIndexEntry } from "@copibus/core";
import { fetchJson, withRetry } from "./data.ts";
import { ASK_WAIT_MS, EveAnswerCard } from "./EveAnswer.tsx";
import { useLiveBuses, usePartnerLines } from "./live.ts";
import { sayAfter } from "./Mascot.tsx";

/** Other places offered in case the colleague waits elsewhere. */
const OTHER_PLACES = 4;

/** The lines Ève can answer for: the depot's and its connections first, the rest of the area behind « Autres lignes ». */
function useKnownLines(): { readonly near: readonly NetworkIndexEntry[]; readonly far: readonly NetworkIndexEntry[] } | "failed" | null {
  const [lines, setLines] = useState<ReturnType<typeof useKnownLines>>(null);
  useEffect(() => {
    let stop = false;
    withRetry(() => fetchJson("index.json"))
      .then((json) => {
        const index = parseNetworkIndex(json);
        if (!stop) setLines({ near: [...index.lines, ...(index.partners ?? [])], far: index.neighbours ?? [] });
      })
      .catch(() => !stop && setLines("failed"));
    return () => {
      stop = true;
    };
  }, []);
  return lines;
}

interface Props {
  readonly asked: ColleagueQuestion;
  readonly heard: string | null;
  readonly ymd: string;
  readonly nowMs: number;
  readonly nowSec: number;
  readonly onBack: () => void;
  readonly onClose: () => void;
}

/**
 * « Un collègue attend »: for a colleague without Copibus. One tap for the
 * line he drives, one for the line he waits for, and Ève tells whether it has
 * gone by. Said in one sentence, no tap is needed.
 */
export function EveColleague({ asked, heard, ymd, nowMs, nowSec, onBack, onClose }: Props) {
  const known = useKnownLines();
  const [drives, setDrives] = useState(asked.drives);
  const [awaits, setAwaits] = useState(asked.awaits);
  const [place, setPlace] = useState<string | null>(null);
  const [allShown, setAllShown] = useState(false);

  const all = known && known !== "failed" ? [...known.near, ...known.far] : [];
  const entry = (line: string | null) => all.find((l) => l.short_name === line);
  const unknown = all.length === 0 ? undefined : [drives, awaits].find((l) => l !== null && !entry(l));
  const awaited = entry(awaits);
  const ready = awaited !== undefined && drives !== null && unknown === undefined;

  const packages = usePartnerLines(ready ? [drives, awaited.short_name] : []);
  // The feed names some lines otherwise than the public does: E20 is its 1020.
  const feeds = useLiveBuses(ready ? [lineOfRoute(awaited.route_id) ?? awaited.short_name] : []);
  const mine = packages?.find((p) => p.route.short_name === drives);
  const other = packages?.find((p) => p.route.short_name === awaits);

  // The places hardly change from one minute to the next, and finding them costs more than a glance.
  const minute = Math.floor(nowSec / 60) * 60;
  const places = useMemo(() => (mine && other ? meetingPlaces(mine, other, ymd, minute) : []), [mine, other, ymd, minute]);
  const met = places.find((p) => p.name === place) ?? places[0];

  // When the question was complete, and again for each other place: she says each answer once.
  const [since, setSince] = useState(nowMs);
  const waits = ready && (packages === null || (feeds === null && nowMs - since < ASK_WAIT_MS));

  const text = (): string | null => {
    if (known === "failed") return "Je n'arrive pas à charger les lignes. Réessaie quand tu as du réseau.";
    if (known === null) return null;
    if (unknown !== undefined) return `Je n'ai pas les horaires de la ligne ${unknown}. Choisis une autre ligne, ou regarde sur letec.be.`;
    if (drives === null) return awaits === null ? "Ton collègue roule sur quelle ligne ?" : `Il attend la ${awaits}. Et lui, il roule sur quelle ligne ?`;
    if (awaits === null) return `Ton collègue est sur la ${drives}. Il attend quelle ligne ?`;
    if (waits) return null;
    if (!other || !mine) return "Je n'arrive pas à charger ces horaires. Réessaie quand tu as du réseau.";
    const moment = { feeds, nowMs, nowSec };
    if (met) return meetingAnswer(other, met, moment);
    return `Je ne vois pas la ${drives} et la ${awaits} se croiser autour de maintenant. ${lineAnswer(other, ymd, moment)}`;
  };
  const answer = text();

  // The written answer follows the bus; aloud, she says it once per question.
  const key = `${drives ?? ""}>${awaits ?? ""}@${place ?? ""}`;
  const said = useRef("");
  useEffect(() => {
    if (answer === null || !ready || said.current === key) return;
    if (sayAfter(answer)) said.current = key;
  }, [answer, ready, key, nowMs]);

  const pick = (line: string) => {
    setSince(nowMs);
    setPlace(null);
    setAllShown(false);
    if (unknown !== undefined) {
      if (unknown === drives) setDrives(line);
      else setAwaits(line);
    } else if (drives === null) setDrives(line);
    else setAwaits(line);
  };
  const chosen = drives === null ? awaits : drives;
  const offered = known && known !== "failed" ? (allShown ? all : known.near).filter((l) => l.short_name !== chosen) : [];

  return (
    <EveAnswerCard text={answer} onClose={onClose} className="is-home">
      {heard !== null && <p className="eve-heard muted">J'ai entendu : « {heard} »</p>}
      {!ready && offered.length > 0 && (
        <div className="eve-questions eve-lines" role="group" aria-label={drives === null ? "La ligne de ton collègue" : "La ligne qu'il attend"}>
          {offered.map((l) => (
            <button key={l.route_id} type="button" className="btn btn-ghost" onClick={() => pick(l.short_name)}>
              {l.short_name}
            </button>
          ))}
        </div>
      )}
      {ready && !waits && places.length > 1 && (
        <>
          <p className="eve-heard muted">Il attend ailleurs ?</p>
          <div className="eve-questions" role="group" aria-label="Un autre arrêt">
            {places
              .filter((p) => p !== met)
              .slice(0, OTHER_PLACES)
              .map((p) => (
                <button key={p.name} type="button" className="btn btn-ghost" onClick={() => setPlace(p.name)}>
                  {p.name}
                </button>
              ))}
          </div>
        </>
      )}
      <div className="eve-more">
        <button type="button" onClick={onBack}>
          Retour
        </button>
        {!ready && !allShown && offered.length > 0 && (
          <button type="button" onClick={() => setAllShown(true)}>
            Autres lignes
          </button>
        )}
        {ready && (
          <button
            type="button"
            onClick={() => {
              setDrives(null);
              setAwaits(null);
              setPlace(null);
            }}
          >
            Autres lignes
          </button>
        )}
      </div>
    </EveAnswerCard>
  );
}
