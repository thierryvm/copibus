import { TriangleAlert } from "lucide-react";
import { alertLabel, alertsForCourse, type AlertFeed, type CourseAlert, type StopTime } from "@copibus/core";
import { serviceMs } from "./alerts.ts";

/** The TEC notices of one course of a service day (see `alertsForCourse`). */
export function courseNotices(
  feed: AlertFeed | null,
  course: { readonly routeId: string; readonly tripId?: string | undefined; readonly stops: readonly StopTime[] },
  ymd: string,
): CourseAlert[] {
  const first = course.stops[0];
  const last = course.stops[course.stops.length - 1];
  if (!feed || !first || !last) return [];
  return alertsForCourse(feed.alerts, {
    routeId: course.routeId,
    tripId: course.tripId,
    ymd,
    stopIds: course.stops.map((s) => s.stop.id),
    fromMs: serviceMs(ymd, first.departure),
    toMs: serviceMs(ymd, last.arrival),
  });
}

/** The short flag on a step head: "Déviation", "Course supprimée"… */
export function noticeFlag(items: readonly CourseAlert[]): string | null {
  if (items.length === 0) return null;
  if (items.some((n) => n.cancelled)) return "Course annoncée supprimée";
  return items.some((n) => n.alert.effect === "detour" || n.alert.effect === "stop-moved" || n.stopIndexes.length > 0) ? "Déviation / travaux TEC" : "Avis TEC";
}

/** Each notice as the TEC wrote it, with the stops it touches and its page on letec.be. */
export function TecNotices({ items, stops }: { items: readonly CourseAlert[]; stops: readonly StopTime[] }) {
  if (items.length === 0) return null;
  return (
    <>
      {items.map((n) => {
        const touched = [...new Set(n.stopIndexes.map((i) => stops[i]?.stop.name).filter((s): s is string => !!s))];
        return (
          <div key={n.alert.id} className="note tec-notice" role="note">
            <p>
              <strong><TriangleAlert className="ico" aria-hidden="true" /> {alertLabel(n)}</strong>
            </p>
            {n.alert.description && <p className="small">{n.alert.description}</p>}
            {touched.length > 0 && <p className="small">Arrêt{touched.length > 1 ? "s" : ""} touché{touched.length > 1 ? "s" : ""} : {touched.join(", ")}</p>}
            <p className="muted small">
              Le tracé de déviation n'est pas publié : Ève te dira de suivre les panneaux dans la zone.
              {n.alert.url && (
                <>
                  {" "}
                  <a href={n.alert.url} target="_blank" rel="noreferrer">
                    Voir l'avis du TEC
                  </a>
                </>
              )}
            </p>
          </div>
        );
      })}
    </>
  );
}
