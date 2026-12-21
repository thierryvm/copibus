/**
 * The vehicle the free GPS routes for. Copibus starts with the depot's 12 m
 * city bus; a coach ("car") is the next entry: its own dimensions, the same
 * Valhalla bus costing. A route is always asked for one of these, never for a car.
 */
import { BUS_DIMENSIONS } from "./busProfile.ts";

export type VehicleKind = "bus";

export interface Vehicle {
  /** Shown on screen: "Bus 12 m". */
  readonly label: string;
  /** Metres and tonnes, as Valhalla's bus costing takes them. */
  readonly dimensions: { readonly height: number; readonly width: number; readonly length: number; readonly weight: number };
}

export const VEHICLES: Readonly<Record<VehicleKind, Vehicle>> = {
  bus: { label: "Bus 12 m", dimensions: BUS_DIMENSIONS },
};

export const DEFAULT_VEHICLE: VehicleKind = "bus";

/** A vehicle kind from a URL or a setting; unknown or missing → the default bus. */
export function parseVehicle(raw: string | null | undefined): VehicleKind | null {
  if (raw === null || raw === undefined || raw === "") return DEFAULT_VEHICLE;
  return Object.hasOwn(VEHICLES, raw) ? (raw as VehicleKind) : null;
}

/** What a Valhalla /route request carries for this vehicle. */
export function vehicleCosting(kind: VehicleKind): { costing: "bus"; costing_options: { bus: Vehicle["dimensions"] } } {
  return { costing: "bus", costing_options: { bus: { ...VEHICLES[kind].dimensions } } };
}

/** "3,4 m · 12,2 m · 19,5 t": the limits the route respects, said plainly. */
export function vehicleLimits(kind: VehicleKind): string {
  const d = VEHICLES[kind].dimensions;
  const n = (v: number) => String(v).replace(".", ",");
  return `${n(d.height)} m de haut · ${n(d.length)} m · ${n(d.weight)} t`;
}
