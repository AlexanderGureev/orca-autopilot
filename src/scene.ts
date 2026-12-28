// The last workshop of the factory on the Autopilot site, alive behind the title. The walls and the
// light are art/Autopilot.blend from the Autopilot repository, the machines follow its docs/factory.js.
import { factory } from './factory.ts'

export interface Mood {
  /** The machines work. */
  works: boolean
  /** The robot raises its hand. */
  calls: boolean
}

// The part of the 1200 × 900 drawing on screen: CSS pixels per unit, the right and the top edge.
const SCALE = .39
const RIGHT = 1097
const TOP = 628
const WIDTH = 304
const HEIGHT = 112
const CYCLE = 1.94
const FRAME = 1000 / 24
/** Where the machines stop: the claw has just set a stone and the sparks still fly. */
const REST = .455
/** Half the side of a picture with a crate and its glow. */
const BOX = 28

const paper = '#fff0d8'
const brass = '#efb081'
const shade = '#381913'
const enamel = '#210f0e'
const fire = '#ff6226'
const honey = '#ffac53'
const white = '#fffbe3'
const walls = new Path2D('M300 731H424L539 833L551 859H1200V749H786L775 673L690 619V600H651V619L539 673V782L441 695V600H300Z')

const { sin, cos, hypot, tanh, PI } = Math
const smooth = (t: number) => {
  const one = Math.max(0, Math.min(1, t))
  return one * one * (3 - 2 * one)
}

export function scene(canvas: HTMLCanvasElement) {
  const screen = canvas.getContext('2d')!
  /** Where the tools draw: the screen, or a picture made once. */
  let ctx = screen
  const calm = matchMedia('(prefers-reduced-motion: reduce)')
  const art = new Image()
  /** Pictures of what never moves. */
  const still = { ratio: 0, room: document.createElement('canvas'), crates: [document.createElement('canvas'), document.createElement('canvas')] }
  let mood: Mood = { works: false, calls: false }
  /** The pointer over the header, in units of the drawing. */
  let pointer: { x: number; y: number } | undefined
  /** The clocks of the machines and of the robot, in seconds. */
  let time = CYCLE * REST
  let life = 1
  let wave = 0
  /** Until when it plays without a reason, and until when the robot waves. */
  let until = 0
  let cheering = 0
  let last = 0
  let request = 0

  // ---- tools

  function at(x: number, y: number, angle: number, scale: number, body: () => void): void {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(angle)
    ctx.scale(scale, scale)
    body()
    ctx.restore()
  }
  function paint(shape: Path2D, stroke?: string, width = 1.5, fill?: string): void {
    if (fill) {
      ctx.fillStyle = fill
      ctx.fill(shape)
    }
    if (!stroke) return
    ctx.lineWidth = width
    ctx.strokeStyle = stroke
    ctx.stroke(shape)
  }
  const shapes = new Map<string, Path2D>()
  /** For shapes that do not change: each is read once. */
  function path(d: string, stroke?: string, width?: number, fill?: string): void {
    if (!shapes.has(d)) shapes.set(d, new Path2D(d))
    paint(shapes.get(d)!, stroke, width, fill)
  }
  function line(x: number, y: number, a: number, b: number, stroke = paper, width = 1.5): void {
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(a, b)
    ctx.lineWidth = width
    ctx.strokeStyle = stroke
    ctx.stroke()
  }
  function rect(x: number, y: number, w: number, h: number, r: number, stroke?: string, width?: number, fill = shade): void {
    const shape = new Path2D()
    shape.roundRect(x, y, w, h, r)
    paint(shape, stroke, width, fill)
  }
  function dot(x: number, y: number, r: number, fill: string, stroke?: string, width?: number): void {
    const shape = new Path2D()
    shape.arc(x, y, r, 0, 2 * PI)
    paint(shape, stroke, width, fill)
  }

  const light = document.createElement('canvas')
  light.width = light.height = 256
  const lens = light.getContext('2d')!
  const falloff = lens.createRadialGradient(128, 128, 0, 128, 128, 128)
  for (const [stop, colour] of [[0, '#ffab50'], [.11, '#ff6b20c0'], [.32, '#fb421463'], [.7, '#ec330918'], [1, '#e6220600']] as const) falloff.addColorStop(stop, colour)
  lens.fillStyle = falloff
  lens.fillRect(0, 0, 256, 256)
  function glow(x: number, y: number, r: number, strength: number, height = r): void {
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    ctx.globalAlpha *= strength
    ctx.drawImage(light, x - r, y - height, r * 2, height * 2)
    ctx.restore()
  }

  // ---- the workshop

  const drawCrate = (loaded: boolean) => at(0, 0, 0, .83, () => {
    glow(0, 0, 32, loaded ? .77 : .48)
    path('M-13 -9L-8 -14H13V8L8 13H-13Z', paper, 1.4, loaded ? '#dd5119' : '#883718')
    path('M-13 -9H8L13 -14M8 -9V13', paper, 1.3)
    rect(-12, -8, 19, 20, 1, undefined, 0, '#4d2115')
    if (!loaded) return
    path('M-2.4 -4L3 2L-2.4 8L-8 2Z', white, 1.25, fire)
    glow(-2, 2, 14, .69)
  })
  const crate = (x: number, y: number, angle = 0, loaded = false) =>
    at(x, y, angle, 1, () => ctx.drawImage(still.crates[loaded ? 1 : 0]!, -BOX, -BOX, 2 * BOX, 2 * BOX))

  const gem = (x: number, y: number, size = 1) => at(x, y, 0, size * .87, () => {
    glow(0, 0, 34, .89)
    path('M-14 -4L-8 -11H8L14 -4L0 12Z', white, 1.5, '#f96620')
    path('M-14 -4H14M0 12L-5 -4L0 -11L5 -4L0 12', paper, 1.1)
    glow(-2, -3, 12, .72)
  })

  const sparks = (x: number, y: number, power: number) => power > 0 && at(x, y, 0, 1, () => {
    for (let i = 0; i < 25; i++) {
      const age = (time * (1.7 + (i % 7) * .17) + i * .381 + 2.2) % 1
      const u = (10 + (i % 9) * 5) * sin(i * 2.4 + 2.2)
      const v = 20 + 54 * Math.abs(cos(i * 37 + 2.2))
      const tail = Math.max(0, age - .055 - (i % 4) * .026)
      ctx.globalAlpha = (1 - age) * power
      line(u * tail, tail * (tail * 39 - v), u * age, age * (age * 39 - v), i % 2 ? '#ffb059' : white, i % 3 ? 1.25 : .7)
    }
    ctx.globalAlpha = power
    glow(0, 0, 68, .8)
    glow(0, 0, 59, .93, 5)
    glow(0, 0, 24, 1)
    dot(0, 0, 3 + sin(time * 52), white)
  })

  function robot(x: number, y: number): void {
    const near = pointer ? 1 - smooth((hypot(pointer.x - x, pointer.y - y + 24) - 40) / 80) : 0
    wave += ((mood.calls || performance.now() < cheering ? 1 : near) - wave) * .2
    const open = smooth(Math.abs((life % 4.31) - 2) / .1)
    const gaze = pointer ? -tanh((pointer.x - x) / 60) * 2.4 : 0
    at(x, y, 0, .95, () => {
      ctx.scale(-1, 1)
      path('M-5 -5V0M5 -5V0M0 -18V-12', brass, 2.2)
      for (const side of [-1, 1]) {
        const lift = side === 1 ? wave : 0
        const elbow = side * (13 + 6 * lift)
        const hand = elbow + side * (1.5 + lift * (2 + 3 * sin(9 * life)))
        line(side * 8, -10, elbow, -10, brass, 1.8)
        line(elbow, -10, hand, -6 - 19 * lift, brass, 1.8)
        dot(hand, -6 - 19 * lift, 2.3, paper)
      }
      rect(-8, -13, 16, 9, 3, brass, 1.6, enamel)
      line(-2, -8.5, 2, -8.5, fire, 1.8)
      at(0, -27 + .5 * sin(life * 2), .07 * wave * sin(life * 3), 1, () => {
        line(0, -10, 0, -17, brass, 1.6)
        glow(0, -18, 10 + 8 * wave, .82)
        dot(0, -18, 2.25, fire, paper, 1.2)
        rect(-15, -10.5, 30, 21, 7, paper, 1.85, '#240f0b')
        const height = 1.4 + 4.6 * open
        for (const eye of [-5, 5]) {
          glow(eye + gaze, 0, 8, .44 * open)
          rect(eye + gaze - 1.75, -height / 2, 3.5, height, 1.75, undefined, 0, white)
        }
      })
    })
  }

  function conveyor(x: number, y: number, length: number): void {
    for (let i = 16; i < length; i += 49) line(x + i, y + 12, x + i, 859, brass, 1.6)
    rect(x, y, length, 13, 6.5, paper, 1.55, enamel)
    for (let i = 9; i < length; i += 31) dot(x + i, y + 6.5, 2.5, enamel, brass, 1.35)
  }

  function claw(cycle: number): void {
    const spread = 13 * (1 - smooth((cycle - .082) * 5) + smooth((cycle - .442) * 3.76))
    const lower = smooth((cycle - .21) * 4) - smooth((cycle - .53) * 3)
    path('M650 691L658 710H682L690 691Z', paper, 1.55, shade)
    for (const side of [-1, 1]) {
      const [x, y] = [25 + spread - lower * 9, 25 + 12 * lower]
      line(670 + side * 10, 710, 670 + side * x, 710 + y, brass, 2.4)
      line(670 + side * x, 710 + y, 670 + side * (10 + spread), 710 + y * 2, paper, 2.4)
      dot(670 + side * 10, 710, 5, enamel, paper, 1.6)
      dot(670 + side * x, 710 + y, 3.8, shade, paper, 1.6)
    }
    if (cycle < .562) gem(670, 677 + smooth(cycle * 5) * 83 + lower * 25, 1 - smooth((cycle - .42) * 7))
  }

  /** The way of the crates from the workshop before this one. */
  const slope = [[421, 678], [421, 702], [533, 803], [555, 809], [586, 809]] as const
  const lengths = slope.slice(1).map(([x, y], i) => hypot(x - slope[i]![0], y - slope[i]![1]))
  function tumble(t: number): void {
    let way = t * lengths.reduce((sum, one) => sum + one, 0)
    let i = 0
    while (i < lengths.length - 1 && way > lengths[i]!) way -= lengths[i++]!
    const [[x, y], [a, b]] = [slope[i]!, slope[i + 1]!]
    crate(x + (a - x) * way / lengths[i]!, y + (b - y) * way / lengths[i]!, sin(t * 2 * PI) * .26)
  }

  function embers(): void {
    for (let i = 1; i <= 80; i++) {
      const k = (i * .4325 + time * (.05 + (i % 9) * .008)) % 1
      const y = 860 - 190 * ((i * .705244) % 1) - k * 70
      ctx.globalAlpha = .81 * sin(k * PI)
      dot(770 + 300 * sin(i * 51.741) + 6 * sin(k * 2 * PI), y, .5 + (i % 5) * .26, i % 3 ? honey : paper)
    }
    ctx.globalAlpha = 1
  }

  // ---- the picture

  /** Everything that never moves, drawn once for the density of the screen. */
  function prepare(ratio: number): void {
    const scale = SCALE * ratio
    const picture = (target: HTMLCanvasElement, width: number, height: number, x: number, y: number, body: () => void) => {
      target.width = Math.round(width)
      target.height = Math.round(height)
      ctx = target.getContext('2d')!
      ctx.setTransform(scale, 0, 0, scale, x, y)
      ctx.lineCap = ctx.lineJoin = 'round'
      body()
      ctx = screen
    }
    still.ratio = ratio
    canvas.width = Math.round(WIDTH * ratio)
    canvas.height = Math.round(HEIGHT * ratio)
    picture(still.room, canvas.width, canvas.height, canvas.width - RIGHT * scale, -TOP * scale, () => {
      ctx.drawImage(art, 320, 620, 810, 280)
      ctx.clip(walls)
      path('M763 749V736H786', brass, 1.3)
      line(718, 749, 786, 749, paper, 2)
      path('M539 696H656M684 696H779', brass, 1.55)
      conveyor(554, 821, 679)
    })
    for (const [index, target] of still.crates.entries()) {
      const size = 2 * BOX * scale
      picture(target, size, size, size / 2, size / 2, () => drawCrate(index === 1))
    }
  }

  function draw(): void {
    if (!art.naturalWidth) return
    const ratio = devicePixelRatio
    if (still.ratio !== ratio) prepare(ratio)
    const scale = SCALE * ratio
    const cycle = (time / CYCLE) % 1
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(still.room, 0, 0)
    ctx.setTransform(scale, 0, 0, scale, canvas.width - RIGHT * scale, -TOP * scale)
    ctx.lineCap = ctx.lineJoin = 'round'

    ctx.save()
    ctx.clip(walls)
    glow(670, 800, 190, .22 + .05 * sin(time * 7) + .04 * sin(time * 17))
    embers()
    for (const i of [0, 1]) tumble((i + cycle) / 2)
    gem(670, 563 + 114 * cycle)
    robot(741, 749)
    claw(cycle)
    const slide = smooth((cycle - .54) * 2.26)
    crate(586 + 84 * slide, 809)
    for (let i = 0; i < 6; i++) crate(670 + 84 * (slide + i), 809, 0, i > 0 || cycle > .43)
    sparks(670, 797, smooth((cycle - .33) * 11) * (1 - smooth((cycle - .51) * 4)))
    ctx.restore()
    paint(walls, '#ffebd3ce', 1.35)
  }

  // ---- the clock

  /** The machines finish their move before they stop. */
  const settled = () => Math.abs(((time / CYCLE) % 1) - REST) < .02
  function step(now: number): void {
    request = 0
    if (now - last < FRAME - 2) return wake()
    const passed = Math.min(.1, (now - last) / 1000)
    last = now
    const plays = mood.works || now < until || (!!pointer && !mood.calls)
    const turns = plays || !settled()
    if (turns) time += passed
    life += passed
    draw()
    if (turns || mood.calls || pointer || now < cheering || wave > .01) wake()
  }
  function wake(): void {
    if (!request && canvas.isConnected && !calm.matches) request = requestAnimationFrame(step)
  }

  art.onload = () => {
    draw()
    wake()
  }
  art.src = factory
  calm.addEventListener('change', () => (draw(), wake()))
  document.addEventListener('pointermove', (event) => {
    const box = canvas.getBoundingClientRect()
    const inside = box.width > 0 && event.clientY < box.bottom
    pointer = inside ? { x: RIGHT + (event.clientX - box.right) / SCALE, y: TOP + (event.clientY - box.top) / SCALE } : undefined
    if (inside) wake()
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
    }
  }
}
