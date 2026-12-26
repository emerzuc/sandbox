/**
 * A tap in the hand for the few things worth one. Phones through
 * navigator.vibrate (iPhones do not offer it to web pages), pads through their
 * own motors. Nothing buzzes for a player on a keyboard.
 */
const PATTERN = { hit: [40], gate: [30, 30, 50], boss: [60, 40, 60, 40, 120], death: [140], graze: [18] };
const MOTOR = { hit: [90, 0.5], gate: [160, 0.7], boss: [420, 1], death: [320, 1], graze: [40, 0.3] };

export function buzz(name, kind) {
  try {
    if (kind === 'touch') navigator.vibrate?.(PATTERN[name]);
    else if (kind === 'pad') {
      const [duration, m] = MOTOR[name];
      for (const p of navigator.getGamepads?.() ?? []) {
        p?.vibrationActuator?.playEffect?.('dual-rumble', { duration, strongMagnitude: m, weakMagnitude: m * 0.6 })?.catch?.(() => {});
      }
    }
  } catch { /* a device that will not buzz just does not */ }
}
