import { Plus } from "lucide-react";
import { isoWeekdayOfYmd } from "@copibus/core";
import { shiftYmd } from "./ServiceCard.tsx";
import { readPlanDay } from "./planning.ts";

const LETTERS = ["L", "M", "M", "J", "V", "S", "D"] as const;

export interface StripDay {
  readonly ymd: string;
  /** Service of the day (chosen or from the planning), or null. */
  readonly service: string | null;
  /** Day off code from the planning (RH, D…), when there is no service. */
  readonly off: string | null;
}

/** The code as it fits a small cell: « JF38 » means a public holiday, so it says so. */
export function offLabel(code: string): string {
  return /^JF\d*$/.test(code) ? "Férié" : code;
}

/** Monday to Sunday of the week holding `ymd`. */
export function weekOf(ymd: string): string[] {
  const monday = shiftYmd(ymd, 1 - isoWeekdayOfYmd(ymd));
  return Array.from({ length: 7 }, (_, i) => shiftYmd(monday, i));
}

/**
 * The whole week at a glance above the day: worked days lit with their
 * service, days off dimmed with their code, so a day off never looks like an
 * empty app (Thierry, 13/12). Touching a day opens it.
 */
export function WeekStrip({
  ymd,
  todayYmd,
  serviceOn,
  onChange,
}: {
  readonly ymd: string;
  readonly todayYmd: string;
  readonly serviceOn: (ymd: string) => string | null;
  readonly onChange: (ymd: string) => void;
}) {
  const days: StripDay[] = weekOf(ymd).map((d) => {
    const service = serviceOn(d);
    const planned = readPlanDay(d);
    return { ymd: d, service, off: service === null && planned && "off" in planned ? planned.off : null };
  });
  return (
    <ol className="week-strip" role="list" aria-label="Ma semaine">
      {days.map((d, i) => {
        const kind = d.service !== null ? "work" : d.off !== null ? "off" : "none";
        const label = `${["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"][i]} ${Number(d.ymd.slice(6))}, ${
          d.service !== null ? `service ${d.service}` : d.off !== null ? `pas de service, ${d.off}` : "rien de prévu"
        }`;
        return (
          <li key={d.ymd}>
            <button
              type="button"
              className={`ws-day ws-${kind}${d.ymd === ymd ? " is-current" : ""}${d.ymd === todayYmd ? " is-today" : ""}`}
              aria-current={d.ymd === ymd ? "date" : undefined}
              aria-label={label}
              onClick={() => onChange(d.ymd)}
            >
              <span className="ws-letter">{LETTERS[i]}</span>
              <span className="ws-num">{Number(d.ymd.slice(6))}</span>
              <span className={`ws-what${(d.service ?? d.off ?? "").length > 4 ? " ws-long" : ""}`}>
                {d.service ?? (d.off !== null ? offLabel(d.off) : <Plus className="ico" aria-hidden="true" />)}
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
