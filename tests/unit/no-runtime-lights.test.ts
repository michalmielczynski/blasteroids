// Regression guard for the biggest micro-stutter source ever found in this game.
//
// Three.js keys its shader-program cache by the scene's light signature. Adding
// or removing ONE light invalidates every material on screen, so all of them are
// recompiled on the next render. Measured on this machine: two PointLights per
// alien ship meant that spawning ten ships added 20 lights, pushed the program
// count from 6 to 11 and froze the main thread for ~470-733 ms — exactly the
// "hitch at a new level" the player reported.
//
// The fix was to make the light count constant: no entity may own a light.
// These tests fail if anyone reintroduces a light inside an entity mesh.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { AlienShip } from '../../src/asteroids/entities/AlienShip'
import { AlienCommandShip } from '../../src/asteroids/entities/AlienCommandShip'
import { HomingMissile } from '../../src/asteroids/entities/HomingMissile'
import { Asteroid } from '../../src/asteroids/entities/Asteroid'
import { PowerUp } from '../../src/asteroids/entities/PowerUp'

function countLights(root: THREE.Object3D): number {
  let lights = 0
  root.traverse((o) => {
    if ((o as THREE.Light).isLight) lights++
  })
  return lights
}

test('an alien ship owns no lights', () => {
  const ship = new AlienShip(new THREE.Vector3(0, 0, 0), 3)
  const mesh = ship.getMesh()
  const lights = countLights(mesh)
  assert.equal(lights, 0, `AlienShip must stay light-free, found ${lights} light(s)`)
  // It must still read as a glowing object: the body material carries emissive.
  let emissiveMeshes = 0
  mesh.traverse((o) => {
    const material = (o as THREE.Mesh).material as THREE.MeshPhongMaterial | undefined
    if (material && 'emissive' in material && material.emissive) emissiveMeshes++
  })
  assert.ok(emissiveMeshes > 0, 'the glow must come from emissive materials now')
})

test('the boss owns no lights', () => {
  const boss = new AlienCommandShip(new THREE.Vector3(0, 0, 0), 10)
  assert.equal(countLights(boss.getMesh()), 0, 'AlienCommandShip must stay light-free')
})

test('a homing missile owns no lights', () => {
  const missile = new HomingMissile()
  missile.activate(new THREE.Vector3(0, 0, 0), 0, new THREE.Vector3(5, 5, 0))
  assert.equal(countLights(missile.getMesh()), 0, 'HomingMissile must stay light-free')
})

test('bulk-spawned entities add no lights to a scene', () => {
  const scene = new THREE.Scene()
  const baseline = countLights(scene)

  for (let i = 0; i < 10; i++) scene.add(new AlienShip(new THREE.Vector3(i, 0, 0), 5).getMesh())
  for (let i = 0; i < 5; i++) scene.add(new Asteroid(new THREE.Vector3(0, i, 0), 'large', 3).getMesh())
  for (let i = 0; i < 3; i++) scene.add(new PowerUp(new THREE.Vector3(0, 0, i), 'shield').getMesh())

  assert.equal(
    countLights(scene),
    baseline,
    'spawning a level worth of entities must not change the light signature'
  )
})
