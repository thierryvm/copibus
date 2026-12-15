// Clock of the driving-mode simulation (discovery, "Simuler cette étape").

/** Simulated time runs this many times faster than the real clock; a tap on the speed takes the next one. */
export const SIM_SPEEDS = [1, 4, 8, 16, 32] as const;
/** The speed a simulation starts at. */
export const SIM_SPEED = 8;

/** The simulation clock: `base` seconds of the service day at real time `t0`, running `speed` times faster (0 = paused). */
export interface SimClock {
  readonly base: number;
  readonly t0: number;
  readonly speed: number;
}

/** Seconds of the service day the simulation shows at real time `nowMs`. */
export function simSeconds(sim: SimClock, nowMs: number): number {
  return sim.base + ((nowMs - sim.t0) / 1000) * sim.speed;
}

/** Same simulated moment, new speed: the bus never jumps when the speed changes. */
export function withSpeed(sim: SimClock, speed: number, nowMs: number): SimClock {
  return { base: simSeconds(sim, nowMs), t0: nowMs, speed };
}

/** The speed after `speed` in SIM_SPEEDS, back to the first after the last. */
export function nextSimSpeed(speed: number): number {
  const i = SIM_SPEEDS.findIndex((s) => s === speed);
  return SIM_SPEEDS[(i + 1) % SIM_SPEEDS.length] ?? SIM_SPEED;
}
