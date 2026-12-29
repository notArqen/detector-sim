// when each alert is allowed to speak. the point: never nag about something that's normal
// in context (door open while parked, seatbelt off in a driveway, traction off in off-road mode).
//
//   when(s)    condition that makes the alert "true"
//   clear(s)   condition that resets it (hysteresis). default: !when
//   hold       ms the condition must stay true before speaking (debounce)
//   cooldown   ms after speaking before it may speak again even if it re-triggers
//   once       "ignition" = at most once per key cycle
//   parked     only speak while basically stopped (nags that shouldn't interrupt driving)
//   only       "gas" | "ev": rule doesn't exist on the other drivetrain
//   value(s)   number spelled out in the readout
//
// units: mph, rpm, °F, volts, psi, %, miles, degrees of tilt.

// per-mode tuning. anything not listed falls back to road.
export const MODES = {
  road:    { label: "ROAD",     speedLimit: 80 },
  eco:     { label: "ECO",      speedLimit: 70 },
  sport:   { label: "SPORT",    speedLimit: 100, redlineQuiet: true, tractionQuiet: true },
  offroad: { label: "OFF-ROAD", speedLimit: 35, tractionQuiet: true, bodySpeed: 5, beltSpeed: 8 },
  snow:    { label: "SNOW",     speedLimit: 55, iceQuiet: true },
  tow:     { label: "TOW",      speedLimit: 65, transLimit: 240 },
};
export const REDLINE = 6800;
const M = (s) => ({ ...MODES.road, ...MODES[s.mode] });
const bodySpeed = (s) => M(s).bodySpeed ?? 10;

export const RULES = {
  // doors / body: only matter once you're actually rolling
  door_open:     { when: (s) => s.door && s.speed > bodySpeed(s), hold: 500 },
  trunk_open:    { when: (s) => s.trunk && s.speed > bodySpeed(s), hold: 500 },
  hood_open:     { when: (s) => s.hood && s.speed > 5, hold: 300 },
  seatbelt:      { when: (s) => !s.belt && s.speed > (M(s).beltSpeed ?? 15), hold: 5000, cooldown: 120000 },
  parking_brake: { when: (s) => s.pbrake && s.speed > 5, hold: 1000 },
  charge_port:   { when: (s) => s.port && s.speed > 2, hold: 500, only: "ev" },

  // indicators: left on for a while at speed = probably forgotten
  turn_signal_on: { when: (s) => s.signal && s.speed > 25, hold: 30000, cooldown: 30000 },
  high_beams:     { when: (s) => s.highbeam && s.speed > 0 && s.speed < 30 && s.mode !== "offroad", hold: 15000, cooldown: 120000 },
  headlights:     { when: (s) => !s.ignition && s.lamps, hold: 1500 },

  // combustion engine temps: warm-up message once, and only if it actually started cold
  coolant_ok:      { only: "gas", when: (s) => s.coolant >= 185 && s.coolant < 225 && s.startedCold, hold: 2000, once: "ignition" },
  engine_cold:     { only: "gas", when: (s) => s.coolant < 140 && s.rpm > 4000, hold: 1500, cooldown: 60000 },
  engine_overheat: { only: "gas", when: (s) => s.coolant >= 240, clear: (s) => s.coolant < 230, hold: 2000, value: (s) => Math.round(s.coolant) },
  oil_temp_high:   { only: "gas", when: (s) => s.oilTemp >= 270, clear: (s) => s.oilTemp < 260, hold: 3000, value: (s) => Math.round(s.oilTemp) },
  trans_temp:      { only: "gas", when: (s) => s.transTemp >= (M(s).transLimit ?? 260), clear: (s) => s.transTemp < (M(s).transLimit ?? 260) - 10, hold: 3000, value: (s) => Math.round(s.transTemp) },

  // 12v electrical: ignore cranking dips, only while running
  battery_low:    { when: (s) => s.ignition && s.volts < 12.0, clear: (s) => s.volts > 12.3, hold: 5000, value: (s) => s.volts.toFixed(1) },
  charging_fault: { only: "gas", when: (s) => s.ignition && s.rpm > 1500 && s.volts < 12.6, clear: (s) => s.volts > 13.2, hold: 10000 },

  // fuel: once per crossing, with a gap so sloshing doesn't retrigger
  low_fuel:     { only: "gas", when: (s) => s.fuel < 15, clear: (s) => s.fuel > 18, hold: 3000, value: (s) => Math.round(s.fuel) },
  fuel_reserve: { only: "gas", when: (s) => s.fuel < 7, clear: (s) => s.fuel > 10, hold: 3000 },

  // traction battery
  soc_low:        { only: "ev", when: (s) => s.soc < 20, clear: (s) => s.soc > 23, hold: 2000, value: (s) => Math.round(s.soc) },
  soc_critical:   { only: "ev", when: (s) => s.soc < 8, clear: (s) => s.soc > 10, hold: 2000, value: (s) => Math.round(s.soc) },
  range_low:      { only: "ev", when: (s) => range(s) < 30 && !s.plugged, clear: (s) => range(s) > 35, hold: 2000, value: (s) => range(s) },
  pack_temp_high: { only: "ev", when: (s) => s.packTemp >= 130, clear: (s) => s.packTemp < 122, hold: 3000, value: (s) => Math.round(s.packTemp) },
  pack_temp_low:  { only: "ev", when: (s) => s.packTemp <= 20, clear: (s) => s.packTemp > 28, hold: 3000, once: "ignition", value: (s) => Math.round(s.packTemp) },
  motor_temp:     { only: "ev", when: (s) => s.motorTemp >= 300, clear: (s) => s.motorTemp < 285, hold: 2000, value: (s) => Math.round(s.motorTemp) },
  reduced_power:  { only: "ev", when: (s) => s.packTemp >= 140 || s.motorTemp >= 330 || s.soc < 5, clear: (s) => s.packTemp < 132 && s.motorTemp < 315 && s.soc > 7, hold: 1000 },
  regen_limited:  { only: "ev", when: (s) => s.speed > 10 && (s.soc > 95 || s.packTemp < 32), clear: (s) => s.soc < 93 && s.packTemp > 36, hold: 3000, once: "ignition" },

  // environment
  ice_warning: { when: (s) => s.ambient <= 37 && !M(s).iceQuiet, clear: (s) => s.ambient >= 40, hold: 10000, value: (s) => Math.round(s.ambient) },

  // driving
  redline:       { only: "gas", when: (s) => s.rpm >= REDLINE && !M(s).redlineQuiet, clear: (s) => s.rpm < REDLINE - 500, cooldown: 10000 },
  speed_warning: { when: (s) => s.speed > M(s).speedLimit, clear: (s) => s.speed < M(s).speedLimit - 5, hold: 3000, cooldown: 60000, value: (s) => Math.round(s.speed) },
  traction_off:  { when: (s) => s.flags.traction_off && !M(s).tractionQuiet, clear: (s) => !s.flags.traction_off },

  // off-road attitude: only in off-road mode, where it's actually useful
  pitch_warning: { when: (s) => s.mode === "offroad" && Math.abs(s.pitch) >= 25, clear: (s) => Math.abs(s.pitch) < 20, hold: 400, value: (s) => Math.abs(Math.round(s.pitch)) },
  roll_warning:  { when: (s) => s.mode === "offroad" && Math.abs(s.roll) >= 30, clear: (s) => Math.abs(s.roll) < 25, hold: 300, value: (s) => Math.abs(Math.round(s.roll)) },

  // towing: sway only matters with a trailer on, at speed
  trailer_sway:  { when: (s) => s.trailer && s.sway && s.speed > 30, hold: 300, cooldown: 15000 },

  // tires: sustained low, per corner, with hysteresis (pressure moves with temperature).
  // off-road runs aired down on purpose, so the floor drops to 15 psi there.
  tire_fl: tire(0), tire_fr: tire(1), tire_rl: tire(2), tire_rr: tire(3),

  // maintenance nags: once per key cycle, only while stopped, never mid-drive
  service_due:     nag("service_due"),
  oil_change:      { ...nag("oil_change"), only: "gas" },
  air_filter:      { ...nag("air_filter"), only: "gas" },
  washer_fluid:    nag("washer_fluid"),
  key_battery:     nag("key_battery"),
  brake_pads:      nag("brake_pads"),
  tire_rotation:   nag("tire_rotation"),
  cabin_filter:    nag("cabin_filter"),
  software_update: nag("software_update"),
  bulb_out:        { when: (s) => s.flags.bulb_out, once: "ignition" },
};

function tire(i) {
  const floor = (s) => (s.mode === "offroad" ? 15 : 25);
  return { when: (s) => s.tires[i] < floor(s), clear: (s) => s.tires[i] > floor(s) + 2, hold: 5000, value: (s) => Math.round(s.tires[i]) };
}
function nag(flag) { return { when: (s) => s.flags[flag], once: "ignition", parked: true }; }
export function range(s) { return Math.round(s.soc * 3.1 * (s.mode === "eco" ? 1.1 : s.mode === "sport" ? 0.85 : s.mode === "tow" ? 0.6 : 1)); }

// one-shot events (faults, codes, link) skip rules and go straight to the queue,
// but still respect this: the same event can't repeat inside this window.
export const EVENT_COOLDOWN = 8000;
