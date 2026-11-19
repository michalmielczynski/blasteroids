// Unit tests for src/asteroids/systems/HitStop.ts
//
// The contract that matters in game feel terms: the window is measured in REAL
// seconds (so the effect never lasts longer at a low frame rate), it scales the
// simulation delta instead of skipping frames (physics stays continuous), and
// overlapping triggers cannot pile up into a visible freeze.
import { describe, it } from 'node:test'
import * as assert from 'node:assert/strict'
import { HitStop, HIT_STOP_MAX, HIT_STOP_SCALE } from '../../src/asteroids/systems/HitStop'

describe('HitStop', () => {
  it('passes the delta through untouched when no window is open', () => {
    const hs = new HitStop()
    assert.equal(hs.consume(1 / 60), 1 / 60)
    assert.equal(hs.remainingSeconds, 0)
  })

  it('scales the simulation delta while the window is open', () => {
    const hs = new HitStop()
    hs.add(0.1)
    const dt = 1 / 60
    assert.ok(Math.abs(hs.consume(dt) - dt * HIT_STOP_SCALE) < 1e-9, 'simulation must run slow, not skip frames')
    assert.ok(Math.abs(hs.consume(dt) - dt * HIT_STOP_SCALE) < 1e-9, 'the window must hold for its whole duration')
  })

  it('measures the window in real seconds, so it closes on time at any frame rate', () => {
    const hs = new HitStop()
    const window = 0.055
    hs.add(window)

    // 60 fps: the window is a handful of frames, then it is over.
    let slowedFrames = 0
    for (let i = 0; i < 60 && hs.remainingSeconds > 0; i++) {
      if (hs.consume(1 / 60) < 1 / 60) slowedFrames++
    }
    assert.equal(slowedFrames, Math.ceil(window * 60))
    assert.equal(hs.consume(1 / 60), 1 / 60, 'after the window the frame is normal again')

    // 8 fps (software GL): fewer, longer frames consume the same real time.
    const slow = new HitStop()
    slow.add(window)
    let slowFrames = 0
    for (let i = 0; i < 20 && slow.remainingSeconds > 0; i++) {
      if (slow.consume(1 / 8) < 1 / 8) slowFrames++
    }
    assert.equal(slowFrames, Math.ceil(window * 8))
  })

  it('never stacks triggers past the cap', () => {
    const hs = new HitStop()
    hs.add(0.05)
    hs.add(0.02) // shorter: the longer window stays in charge
    assert.equal(hs.remainingSeconds, 0.05)

    hs.add(1) // absurd request
    assert.equal(hs.remainingSeconds, HIT_STOP_MAX, 'a burst of hits must not stall the game')
  })

  it('reports no negative remaining time after the last frame overshoots', () => {
    const hs = new HitStop()
    hs.add(0.01)
    hs.consume(0.5) // one long frame swallows the whole window
    assert.equal(hs.remainingSeconds, 0)
    assert.equal(hs.consume(1 / 60), 1 / 60)
  })
})
