// Points a camera at the factory and decides when its machines move. They stop after a while, so a
// panel that nobody looks at costs nothing.
import { CYCLE, factory, type Point } from './factory.ts'

export interface Mood {
  /** The machines work. */
  works: boolean
  /** The robot raises its hand. */
  calls: boolean
}

/** The left and the top edge of the picture in the drawing, and its CSS pixels per unit. */
export interface Camera {
  x: number
  y: number
  scale: number
}

const FRAME = 1000 / 24
/** Where the machines stop: the claw has just set a stone and the sparks still fly. */
const REST = .455
const POWER_MS = 1_500

export function scene(canvas: HTMLCanvasElement, camera: (width: number, height: number) => Camera) {
  const ctx = canvas.getContext('2d')!
  const plant = factory(ctx)
  const calm = matchMedia('(prefers-reduced-motion: reduce)')
  let mood: Mood = { works: false, calls: false }
  /** The pointer over the picture, in units of the drawing. */
  let pointer: Point | undefined
  let time = CYCLE * REST
  let life = 1
  let greeting = 0
  /** Until when it plays without a reason, and until when the robots wave. */
  let until = 0
  let cheering = 0
  /** When the light went on. */
  let lit = -Infinity
  let last = 0
  let request = 0

  const shown = () => canvas.clientWidth > 0

  function draw(): void {
    if (!shown()) return
    const { clientWidth: width, clientHeight: height } = canvas
    const [wide, high] = [Math.round(width * devicePixelRatio), Math.round(height * devicePixelRatio)]
    if (canvas.width !== wide || canvas.height !== high) Object.assign(canvas, { width: wide, height: high })
    const { x, y, scale } = camera(width, height)
    const dense = scale * devicePixelRatio
    ctx.setTransform(dense, 0, 0, dense, -x * dense, -y * dense)
    const power = calm.matches ? 1 : Math.min(1, (performance.now() - lit) / POWER_MS)
    plant.draw({ left: x, top: y, right: x + width / scale, bottom: y + height / scale }, { time, life, pointer, greeting, power })
  }

  /** The machines finish their move before they stop. */
  const settled = () => Math.abs(((time / CYCLE) % 1) - REST) < .02
  function step(now: number): void {
    request = 0
    if (!shown()) return
    if (now - last < FRAME - 2) return wake()
    const passed = Math.min(.1, (now - last) / 1000)
    last = now
    const plays = mood.works || now < until || (!!pointer && !mood.calls)
    const turns = plays || !settled()
    if (turns) time += passed
    life += passed
    const calls = mood.calls || now < cheering
    greeting += (Number(calls) - greeting) * .2
    draw()
    if (turns || calls || pointer || greeting > .01) wake()
  }
  function wake(): void {
    if (!request && shown() && !calm.matches) request = requestAnimationFrame(step)
  }
  const again = () => (draw(), wake())

  void plant.ready.then(again)
  calm.addEventListener('change', again)
  // It also tells when the picture comes on screen.
  new ResizeObserver(again).observe(canvas)
  document.addEventListener('pointermove', (event) => {
    const box = canvas.getBoundingClientRect()
    if (!box.width || event.clientY > box.bottom) return (pointer = undefined)
    const { x, y, scale } = camera(box.width, box.height)
    pointer = { x: x + (event.clientX - box.left) / scale, y: y + (event.clientY - box.top) / scale }
    wake()
  })
  document.documentElement.addEventListener('pointerleave', () => (pointer = undefined))

  return {
    set(next: Mood): void {
      if (next.works === mood.works && next.calls === mood.calls) return
      mood = next
      wake()
    },
    /** Shows itself for a moment, as when the panel opens. */
    play(seconds: number): void {
      until = performance.now() + seconds * 1000
      wake()
    },
    cheer(): void {
      cheering = performance.now() + 4_000
      wake()
    },
    /** The light runs down the shaft and the machines start. */
    light(): void {
      lit = performance.now()
      wake()
    }
  }
}
