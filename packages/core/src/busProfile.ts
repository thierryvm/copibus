/**
 * The bus as Valhalla must see it. Without these options Valhalla's "bus"
 * costing uses car dimensions (1.9 m high, 1.6 m wide, 2.7 m long, 0.8 t,
 * per its route API reference) and may send a deadhead down a lane, under a
 * bridge or across a weight limit no TEC bus can take.
 *
 * The depot runs 12 m Iveco and Mercedes buses (Thierry, 20/12). Values are
 * the largest of the makers' data sheets, rounded up: Mercedes Intouro 12 m,
 * Belgian sheet
 * (3.365 m high, 12.18 m long, 19.5 t), Iveco Crossway 12 m (3.33 m,
 * 12.05 m, 19 t), Mercedes Citaro (3.12 m, 12.14 m); all 2.55 m wide.
 */
export const BUS_DIMENSIONS = {
  /** Metres, with roof equipment. */
  height: 3.4,
  /** Metres, without mirrors (the legal maximum in Belgium is 2.55 m). */
  width: 2.55,
  /** Metres. */
  length: 12.2,
  /** Tonnes, laden. */
  weight: 19.5,
} as const;

/** `costing_options` for every Valhalla request made for a bus. */
export const BUS_COSTING_OPTIONS = { bus: { ...BUS_DIMENSIONS } } as const;
