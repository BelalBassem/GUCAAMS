import assert from 'node:assert/strict'
import test from 'node:test'
import { animateRoute } from '../src/pages/campus/campusRouteTrace.js'

test('the route marker follows successive segments and stops at the destination', (context) => {
  let pending
  const stubbed = {
    requestAnimationFrame(callback) {
      pending = callback
      return 1
    },
    cancelAnimationFrame() { pending = undefined },
    matchMedia() { return { matches: false } },
  }
  for (const [name,implementation] of Object.entries(stubbed)) {
    const original = Object.getOwnPropertyDescriptor(globalThis,name)
    Object.defineProperty(globalThis,name,{ configurable:true, value:implementation })
    context.after(() => original ? Object.defineProperty(globalThis,name,original) : delete globalThis[name])
  }
  const seen = []
  animateRoute([[0,0],[3,0],[3,7]],(point, index) => seen.push({ point,index }))
  pending(0)
  pending(240)
  pending(800)
  pending(1600)
  assert.deepEqual(seen[0],{ point:[0,0],index:0 })
  assert.deepEqual(seen[2],{ point:[1.5,0],index:0 })
  assert.deepEqual(seen[3],{ point:[3,2],index:1 })
  assert.deepEqual(seen[4],{ point:[3,7],index:1 })
})
