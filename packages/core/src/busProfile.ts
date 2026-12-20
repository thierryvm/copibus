/**
 * The bus as Valhalla must see it. Without these options Valhalla's "bus"
 * costing uses car dimensions (1.9 m high, 1.6 m wide, 2.7 m long, 0.8 t,
 * per its route API reference) and may send a deadhead down a lane, under a
 * bridge or across a weight limit no TEC bus can take.
 *
 * Values of a standard 12 m city bus, rounded up for safety; to confirm with
 * the model of the depot's buses (505xxx).
 */
export const BUS_DIMENSIONS = {
  /** Metres, with roof equipment. */
  height: 3.3,
  /** Metres, without mirrors (the legal maximum in Belgium is 2.55 m). */
  width: 2.55,
  /** Metres. */
  length: 12,
  /** Tonnes, laden. */
  weight: 19,
} as const;

/** `costing_options` for every Valhalla request made for a bus. */
export const BUS_COSTING_OPTIONS = { bus: { ...BUS_DIMENSIONS } } as const;
