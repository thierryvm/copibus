/**
 * The first minute of a new driver: his depot, his service, and off he goes.
 * One touch per screen moves on; everything can be changed later (audit of
 * 2026-12-26: the depot was never asked, Banneux was taken without a word).
 */
import { useState, type ReactNode } from "react";
import { ArrowLeft, CalendarDays, ChevronRight, Coffee, Play, Warehouse } from "lucide-react";
import { dayCodeOn, dutyServices } from "@copibus/core";
import { REGION, readDayChoice, restoreDayChoice, saveDayService, specialDaySheet, useDuties, useNetwork, ymdToDate, type DayChoice } from "./data.ts";
import { DEPOT_LIST } from "./depots.ts";
import { Illustration } from "./Illustration.tsx";
import { sayNow } from "./Mascot.tsx";
import { ServiceOption, optionHint } from "./ServiceCard.tsx";
import { SPRIMONT_DEPOT_KEY, writeFlag } from "./settings.ts";
import { requestStart, type StartMode } from "./startRequest.ts";
import { useServiceDay } from "./serviceDay.ts";
import { canSignIn } from "./welcomeState.ts";

type Step = 1 | 2 | 3;
const longDay = new Intl.DateTimeFormat("fr-BE", { weekday: "long", day: "numeric", month: "long" });

function Choice({ icon, title, help, onPick, disabled = false }: { icon: ReactNode; title: string; help: string; onPick?: () => void; disabled?: boolean }) {
  return (
    <button type="button" className="welcome-choice" disabled={disabled} onClick={onPick}>
      {icon}
      <span className="toggle-text">
        <span className="toggle-label">{title}</span>
        <span className="toggle-help">{help}</span>
      </span>
      {!disabled && <ChevronRight className="ico" aria-hidden="true" />}
    </button>
  );
}

function PickService({ before, onPicked, onLeave }: { before: DayChoice; onPicked: (service: string | null, known: boolean) => void; onLeave: (hash: string) => void }) {
  const ymd = useServiceDay();
  const { duties } = useDuties();
  const network = useNetwork();
  const versions = duties.state === "ok" ? duties.versions : [];
  const waiting = network.state === "loading" || duties.state !== "ok";
  const day = network.state === "ok" ? dayCodeOn(network.services, ymd, REGION) : null;
  const special = network.state === "ok" ? specialDaySheet(versions, ymd, network) : undefined;
  const options = dutyServices(versions).map((service) => ({ service, hint: optionHint(versions, service, ymd, day, null, special) }));
  // The services that run today come first; the others stay reachable, one touch further.
  const running = options.filter((o) => o.hint.known);
  const others = options.filter((o) => !o.hint.known);
  // Back from the last screen to say « Je ne roule pas » : the number touched before must not stay.
  const pick = (service: string, known: boolean) => {
    saveDayService(ymd, service);
    onPicked(service, known);
  };
  const grid = (list: typeof options) => (
    <div className="sheet-grid" role="group" aria-label="Services">
      {list.map((o) => (
        <ServiceOption key={o.service} service={o.service} hint={o.hint} onPick={() => pick(o.service, o.hint.known)} />
      ))}
    </div>
  );
  return (
    <>
      <p className="muted">Touche ton numéro pour ce {longDay.format(ymdToDate(ymd))}.</p>
      {waiting ? (
        <p className="muted" role="status">
          Chargement des services…
        </p>
      ) : (
        <>
          {running.length > 0 && grid(running)}
          {others.length > 0 && (
            <details className="more more-gpx" open={running.length === 0}>
              <summary>Mon numéro n'est pas là</summary>
              {grid(others)}
            </details>
          )}
        </>
      )}
      <Choice
        icon={<CalendarDays className="ico" aria-hidden="true" />}
        title="Charger toute ma semaine"
        help={"Avec une capture de «\u00a0Mon planning\u00a0»"}
        onPick={() => onLeave("#/scan")}
      />
      <Choice icon={<Coffee className="ico" aria-hidden="true" />} title="Je ne roule pas aujourd'hui" help="Tu choisiras plus tard, dans Semaine" onPick={() => {
          restoreDayChoice(ymd, before);
          onPicked(null, false);
        }} />
    </>
  );
}

export function Welcome({ onDone }: { onDone: (hash: string) => void }) {
  const [step, setStep] = useState<Step>(1);
  const today = useServiceDay();
  const [before] = useState(() => readDayChoice(today));
  const [service, setService] = useState<{ number: string | null; known: boolean }>({ number: null, known: false });
  const start = (mode: StartMode) => {
    // Said inside the touch: iOS then lets Ève speak for the whole drive.
    sayNow(mode === "road" ? "C'est parti." : `Simulation du service ${service.number ?? ""}.`, "detente");
    requestStart(mode);
    onDone("#/today");
  };
  const title =
    step === 1
      ? "Choisis ton dépôt"
      : step === 2
        ? "Ton service d'aujourd'hui"
        : service.known
          ? "C'est prêt"
          : service.number === null
            ? "Copibus est prêt"
            : `Il manque la feuille du ${service.number}`;
  return (
    <section className="welcome" aria-labelledby="welcome-title">
      <div className="welcome-top">
        {step > 1 ? (
          <button type="button" className="btn btn-ghost welcome-back" onClick={() => setStep(step === 3 ? 2 : 1)}>
            <ArrowLeft className="ico" aria-hidden="true" /> Retour
          </button>
        ) : (
          <span />
        )}
        <span className="muted small">Étape {step} sur 3</span>
      </div>
      {step === 1 && <Illustration name="hero" />}
      <h1 id="welcome-title">{title}</h1>
      {step === 1 && (
        <>
          <p className="muted">Bienvenue ! Copibus charge tout seul les services de ton dépôt.</p>
          {DEPOT_LIST.map((d) => (
            <Choice
              key={d.id}
              icon={<Warehouse className="ico" aria-hidden="true" />}
              title={d.name}
              help={d.ready ? d.address : "Pas encore prêt"}
              disabled={!d.ready}
              onPick={() => {
                writeFlag(SPRIMONT_DEPOT_KEY, d.id === "Sprimont");
                setStep(2);
              }}
            />
          ))}
          {canSignIn && (
            <button type="button" className="link-btn" onClick={() => onDone("#/account")}>
              J'ai déjà un compte
            </button>
          )}
        </>
      )}
      {step === 2 && (
        <PickService
          before={before}
          onLeave={onDone}
          onPicked={(number, known) => {
            setService({ number, known });
            setStep(3);
          }}
        />
      )}
      {step === 3 && service.number !== null && service.known && (
        <>
          <p className="welcome-lead">
            Service {service.number} : le parcours, les arrêts et les heures sont chargés. Ève te guide à la voix.
          </p>
          <button type="button" className="btn btn-big btn-go" onClick={() => start("road")}>
            C'est parti
          </button>
          <button type="button" className="btn btn-big btn-ghost" onClick={() => start("sim")}>
            <Play className="ico" aria-hidden="true" /> Essayer en simulation
          </button>
          <button type="button" className="link-btn" onClick={() => onDone("#/today")}>
            Voir d'abord ma journée
          </button>
        </>
      )}
      {step === 3 && !(service.number !== null && service.known) && (
        <>
          <p className="welcome-lead">
            {service.number === null
              ? "Rien à préparer aujourd'hui. Tu peux déjà regarder un parcours, comme si tu y étais."
              : `Copibus ne connaît pas encore le service ${service.number} pour ce type de jour. Suis ta feuille papier, et photographie-la dans Scanner pour l'ajouter.`}
          </p>
          {service.number === null ? (
            <button type="button" className="btn btn-big" onClick={() => onDone("#/discover")}>
              <Play className="ico" aria-hidden="true" /> Visionner un parcours
            </button>
          ) : (
            <button type="button" className="btn btn-big" onClick={() => onDone("#/scan")}>
              Aller au Scanner
            </button>
          )}
          <button type="button" className="btn btn-big btn-ghost" onClick={() => onDone("#/today")}>
            Ouvrir Copibus
          </button>
        </>
      )}
      {step === 3 && <p className="muted small">Une question ? Touche Ève, au milieu de la barre du bas. Ton dépôt se change dans Moi.</p>}
    </section>
  );
}
