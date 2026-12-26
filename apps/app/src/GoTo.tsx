/**
 * "Aller à une adresse": the free GPS. The driver types a place (a street, a
 * village, a garage, a stop), Copibus computes a road a 12 m bus can take,
 * and Ève guides turn by turn like in the service drive.
 */
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { Clock, MapPin, Route as RouteIcon, Search, Warehouse, X } from "lucide-react";
import { BANNEUX_DEPOT, NAV_MAX_STOPS, cleanPlaceQuery, searchKnownPlaces, type LatLon, type NavRoute, type Place } from "@copibus/core";
import { useNetwork } from "./data.ts";
import { sayNow } from "./Mascot.tsx";
import { NavFetchError, fetchRoute, forgetRecent, knownPlaces, navErrorText, readRecent, readVehicle, rememberPlace, searchPlaces } from "./navApi.ts";
import { TripPlan, type Plan } from "./TripPlan.tsx";
import { TRIPS_KEY, deleteTrip, readTrips, saveTrip, type SavedTrip } from "./trips.ts";

const Navigate = lazy(() => import("./Navigate.tsx"));

/** The phone's position once, for the start of the route; null when refused or too slow. */
function currentPosition(): Promise<{ pos: LatLon; heading: number | null } | null> {
  const geo = navigator.geolocation as Geolocation | undefined;
  if (!geo) return Promise.resolve(null);
  return new Promise((resolve) => {
    geo.getCurrentPosition(
      (p) => resolve({ pos: [p.coords.latitude, p.coords.longitude], heading: p.coords.speed && p.coords.speed > 2 ? p.coords.heading : null }),
      () => resolve(null),
      { enableHighAccuracy: true, maximumAge: 30_000, timeout: 15_000 },
    );
  });
}

function PlaceRow({ place, icon, onPick }: { place: Place; icon: "stop" | "recent" | "depot" | "place"; onPick: (p: Place) => void }) {
  const Icon = icon === "recent" ? Clock : icon === "depot" ? Warehouse : MapPin;
  return (
    <li>
      <button type="button" className="goto-place" onClick={() => onPick(place)}>
        <Icon className="ico" aria-hidden="true" />
        <span className="goto-place-text">
          <strong>{place.name}</strong>
          {place.detail && <span className="muted small">{place.detail}</span>}
        </span>
      </button>
    </li>
  );
}

export function GoTo() {
  const network = useNetwork();
  const known = useMemo(() => knownPlaces(network.state === "ok" ? network.packages : []), [network]);
  const [text, setText] = useState("");
  const [found, setFound] = useState<Place[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [recent, setRecent] = useState(readRecent);
  const [trips, setTrips] = useState(readTrips);
  // Trips saved on another device arrive while this screen is open.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === TRIPS_KEY) setTrips(readTrips());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const [stops, setStops] = useState<Place[]>([]);
  const [plan, setPlan] = useState<Plan>({ state: "idle" });
  /** The next place picked is added as a stop instead of replacing the destination. */
  const [adding, setAdding] = useState(false);
  const [driving, setDriving] = useState<{ route: NavRoute; stops: Place[]; simulate: boolean } | null>(null);
  const [near, setNear] = useState<LatLon | null>(null);
  const [vehicle] = useState(readVehicle);
  const input = useRef<HTMLInputElement | null>(null);
  /** Only the latest computation may show its result. */
  const runRef = useRef(0);

  // Known places come up as the driver types, without network; the outside search waits for "Chercher".
  const local = text.trim().length >= 2 ? searchKnownPlaces(text, known) : [];

  const search = async () => {
    const q = cleanPlaceQuery(text);
    if (!q) return;
    setSearching(true);
    setSearchError(null);
    try {
      setFound(await searchPlaces(q, near));
    } catch (e) {
      setFound(null);
      setSearchError(navErrorText(e instanceof NavFetchError ? e.kind : "failed"));
    } finally {
      setSearching(false);
    }
  };

  const compute = async (list: Place[]) => {
    setStops(list);
    const run = ++runRef.current;
    if (list.length === 0) {
      setPlan({ state: "idle" });
      return;
    }
    setPlan({ state: "routing" });
    const here = await currentPosition();
    if (here) setNear(here.pos);
    // No position (refused, indoors): the route starts from the depot, to look at or simulate.
    const from: LatLon = here?.pos ?? [BANNEUX_DEPOT.lat, BANNEUX_DEPOT.lon];
    try {
      const route = await fetchRoute(from, list.map((p): LatLon => [p.lat, p.lon]), here?.heading ?? null, vehicle);
      if (run === runRef.current) setPlan({ state: "ready", route, from: here ? "gps" : "depot" });
    } catch (e) {
      if (run === runRef.current) setPlan({ state: "error", text: navErrorText(e instanceof NavFetchError ? e.kind : "failed") });
    }
  };

  const pick = (place: Place) => {
    rememberPlace(place);
    setRecent(readRecent());
    setText("");
    setFound(null);
    const list = adding && stops.length < NAV_MAX_STOPS ? [...stops, place] : [place];
    setAdding(false);
    void compute(list);
  };

  const go = (simulate: boolean) => {
    if (plan.state !== "ready") return;
    const last = stops[stops.length - 1];
    // Speaking inside the tap unlocks speech on iOS for the whole drive.
    sayNow(`${simulate ? "Simulation" : "Je te guide"} vers ${last?.name ?? "ta destination"}${stops.length > 1 ? `, en ${stops.length} étapes` : ""}.`);
    setDriving({ route: plan.route, stops, simulate });
  };

  const openTrip = (t: SavedTrip) => void compute([...t.stops]);

  return (
    <section aria-labelledby="goto-title" className="goto">
      <a className="link-btn discover-back" href="#/today">
        ‹ Mon service
      </a>
      <h1 id="goto-title">Aller à une adresse</h1>
      <p className="muted">GPS pour le bus : l'itinéraire évite ce qu'un bus de 12 m ne peut pas prendre (hauteur, largeur, poids). Ève te guide virage par virage.</p>

      <form
        className="card goto-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <label className="free-field free-field-wide">
          <span className="small">{adding ? "Étape à ajouter" : stops.length > 0 ? "Autre destination" : "Adresse, rue, village, gare, lieu"}</span>
          <input
            ref={input}
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            maxLength={120}
            value={text}
            placeholder="ex. Rue Haftay, Theux"
            onChange={(e) => {
              setText(e.target.value);
              setFound(null);
            }}
          />
        </label>
        <button type="submit" className="btn btn-big btn-go" disabled={!cleanPlaceQuery(text) || searching}>
          <Search className="ico" aria-hidden="true" /> {searching ? "Recherche…" : "Chercher"}
        </button>
      </form>

      {stops.length > 0 && (
        <TripPlan
          stops={stops}
          plan={plan}
          vehicle={vehicle}
          adding={adding}
          onRemove={(i) => void compute(stops.filter((_, k) => k !== i))}
          onMoveUp={(i) => {
            const list = [...stops];
            const [moved] = list.splice(i, 1);
            if (moved) list.splice(i - 1, 0, moved);
            void compute(list);
          }}
          onAdd={() => {
            setAdding(true);
            input.current?.focus();
          }}
          onClear={() => {
            setAdding(false);
            void compute([]);
          }}
          onGo={go}
          onSave={(name) => setTrips(saveTrip(name, stops, vehicle))}
        />
      )}

      {searchError && (
        <div className="card alert" role="alert">
          <p>{searchError}</p>
        </div>
      )}

      {(local.length > 0 || (found && found.length > 0)) && (
        <ul className="goto-list" aria-label="Résultats">
          {local.map((p) => (
            <PlaceRow key={`k:${p.name}`} place={p} icon={p.detail === "Dépôt" ? "depot" : "stop"} onPick={pick} />
          ))}
          {found?.map((p) => (
            <PlaceRow key={`f:${p.name}:${p.detail}:${p.lat}`} place={p} icon="place" onPick={pick} />
          ))}
        </ul>
      )}
      {found && found.length === 0 && local.length === 0 && <p className="muted">Rien trouvé. Ajoute la commune (ex. « Rue du Centre, Sprimont »).</p>}

      {text.trim().length === 0 && stops.length === 0 && trips.length > 0 && (
        <>
          <h2 className="eyebrow eyebrow-plain">Mes trajets</h2>
          <ul className="goto-list">
            {trips.map((t) => (
              <li key={t.id} className="goto-trip">
                <button type="button" className="goto-place" onClick={() => openTrip(t)}>
                  <RouteIcon className="ico" aria-hidden="true" />
                  <span className="goto-place-text">
                    <strong>{t.name}</strong>
                    <span className="muted small">{t.stops.map((p) => p.name).join(" → ")}</span>
                  </span>
                </button>
                <button type="button" className="btn btn-ghost goto-icon" onClick={() => setTrips(deleteTrip(t.id))} aria-label={`Supprimer le trajet ${t.name}`}>
                  <X className="ico" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      {text.trim().length === 0 && recent.length > 0 && (
        <>
          <h2 className="eyebrow eyebrow-plain">Dernières destinations</h2>
          <ul className="goto-list">
            {recent.map((p) => (
              <PlaceRow key={`r:${p.name}:${p.detail}`} place={p} icon="recent" onPick={pick} />
            ))}
          </ul>
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              forgetRecent();
              setRecent([]);
            }}
          >
            Effacer les dernières destinations
          </button>
        </>
      )}

      <p className="muted small">
        Tes trajets restent sur cet appareil et, si ta sauvegarde est active, chiffrés dans ton compte. Tes dernières destinations restent ici. La recherche et l'itinéraire passent par Copibus (qui n'enregistre pas ta position) vers des services
        libres : Photon (komoot) et Valhalla (FOSSGIS), données © OpenStreetMap. Vérifie toujours la signalisation : la carte peut ignorer un chantier ou une limite récente.
      </p>

      {driving && (
        <Suspense fallback={<div className="drive drive-loading">Chargement de la carte…</div>}>
          <Navigate initial={driving.route} stops={driving.stops} simulate={driving.simulate} onClose={() => setDriving(null)} />
        </Suspense>
      )}
    </section>
  );
}
