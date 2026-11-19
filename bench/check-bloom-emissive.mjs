// Prints the emissive compensation the bloom gate actually hands each palette
// colour, so the "why is rapid-fire dark" claim is a number and not a guess.
//
//   node --import ./tests/register.mjs bench/check-bloom-emissive.mjs
import { linearLuminance, bloomEmissiveCompensation } from '../src/asteroids/systems/PostProcessing.ts'

const PALETTE = [
  ['default yellow', 0xffff00],
  ['spread green', 0x00ff00],
  ['rapid+spread cyan', 0x00ffff],
  ['rapid fire magenta', 0xff00ff],
  ['long range orange', 0xff8800],
  ['long range+other', 0xff6600],
  ['enemy red', 0xff0000],
]

// Mirrors the two presets; a colour blooms once its linear luminance clears it.
const THRESHOLDS = { standard: 0.62, performance: 0.66 }

for (const [name, hex] of PALETTE) {
  const before = linearLuminance(hex)
  const after = before * bloomEmissiveCompensation(hex)
  const verdict = (t) => (after > t ? 'bloom' : 'CISZA')
  console.log(
    `${name.padEnd(20)} lum ${before.toFixed(3)} -> ${after.toFixed(3)}` +
      `  x${bloomEmissiveCompensation(hex).toFixed(2)}` +
      `  before: ${before > THRESHOLDS.standard ? 'bloom' : 'CISZA'}` +
      `  after: ${verdict(THRESHOLDS.standard)} / ${verdict(THRESHOLDS.performance)}`,
  )
}
