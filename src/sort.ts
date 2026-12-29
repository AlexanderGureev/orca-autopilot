// Dragging a task to another place in the queue. While the pointer is down the rows are only shifted:
// the order changes once, when the task is dropped.
const LIFT = 5
const EDGE = 40
const still = matchMedia('(prefers-reduced-motion: reduce)')

interface Drag {
  slot: HTMLElement
  pointer: number
  startY: number
  y: number
  startScroll: number
  /** Everything below is measured once the task is lifted. */
  slots: HTMLElement[]
  tops: number[]
  heights: number[]
  from: number
  to: number
  /** The first and the last task that can move. The ones that have started keep their places above. */
  first: number
  last: number
}

/** Redraws the rows and lets each of them glide from where it was. */
export function glide(root: HTMLElement, change: () => void): void {
  const rows = () => [...root.querySelectorAll<HTMLElement>('[data-slot]')]
  const before = new Map(rows().map((one) => [one.dataset.slot, one.getBoundingClientRect().top]))
  change()
  if (still.matches) return
  for (const one of rows()) {
    const by = (before.get(one.dataset.slot) ?? NaN) - one.getBoundingClientRect().top
    if (Math.abs(by) > 1) one.animate([{ transform: `translateY(${by}px)` }, { transform: 'none' }], { duration: 170, easing: 'cubic-bezier(.2, 0, .2, 1)' })
  }
}

/** Where the free tasks of the queue may go. */
export function range(slots: Element[]): { first: number; last: number } {
  const free = slots.map((one) => one.matches('.free'))
  return { first: free.indexOf(true), last: free.lastIndexOf(true) }
}

export function sorting(root: HTMLElement, scroller: HTMLElement, dropped: (id: string, to: number) => void): { active(): boolean; cancel(): void } {
  let drag: Drag | undefined
  const lifted = () => !!drag?.slots.length

  function lift(one: Drag): void {
    one.slots = [...one.slot.parentElement!.children] as HTMLElement[]
    // The steps of an open task stay behind: only its row moves.
    one.slot.classList.add('lifted')
    one.slot.parentElement!.classList.add('sorting')
    one.tops = one.slots.map((each) => each.offsetTop)
    one.heights = one.slots.map((each) => each.offsetHeight)
    one.from = one.to = one.slots.indexOf(one.slot)
    Object.assign(one, range(one.slots))
    one.slot.setPointerCapture(one.pointer)
    requestAnimationFrame(scroll)
  }

  function shift(one: Drag): void {
    const { slots, tops, heights, from, first, last } = one
    const height = heights[from]!
    const top = Math.max(tops[first]!, Math.min(tops[last]! + heights[last]! - height, tops[from]! + one.y - one.startY + scroller.scrollTop - one.startScroll))
    const middle = (index: number) => tops[index]! + heights[index]! / 2
    one.to = from
    while (one.to < last && top + height > middle(one.to + 1)) one.to++
    while (one.to > first && one.to <= from && top < middle(one.to - 1)) one.to--
    for (const [index, each] of slots.entries()) {
      const by = index === from ? top - tops[from]! : index > from && index <= one.to ? -height : index < from && index >= one.to ? height : 0
      each.style.transform = by ? `translateY(${by}px)` : ''
    }
  }

  // A long queue scrolls while the task is held at its edge.
  function scroll(): void {
    if (!drag || !lifted()) return
    const { top, bottom } = scroller.getBoundingClientRect()
    const by = drag.y < top + EDGE ? drag.y - top - EDGE : drag.y > bottom - EDGE ? drag.y - bottom + EDGE : 0
    if (by) {
      const was = scroller.scrollTop
      scroller.scrollTop += Math.max(-12, Math.min(12, by / 3))
      if (scroller.scrollTop !== was) shift(drag)
    }
    requestAnimationFrame(scroll)
  }

  function end(drop: boolean): void {
    const one = drag
    drag = undefined
    if (!one?.slots.length) return
    // The press that has moved a task is not a press on it.
    const stop = (event: Event) => event.stopPropagation()
    document.addEventListener('click', stop, { capture: true, once: true })
    setTimeout(() => document.removeEventListener('click', stop, { capture: true }))
    glide(root, () => {
      for (const each of one.slots) each.style.transform = ''
      one.slot.classList.remove('lifted')
      one.slot.parentElement?.classList.remove('sorting')
      // What has changed meanwhile is drawn now, whether the task has a new place or not.
      dropped(one.slot.dataset.slot!, drop ? one.to : one.from)
    })
  }

  root.addEventListener('pointerdown', (event) => {
    const slot = (event.target as Element).closest('.task')?.closest<HTMLElement>('.slot.free')
    if (!slot || event.button || event.pointerType === 'touch') return
    drag = { slot, pointer: event.pointerId, startY: event.clientY, y: event.clientY, startScroll: scroller.scrollTop, slots: [], tops: [], heights: [], from: 0, to: 0, first: 0, last: 0 }
  })
  document.addEventListener('pointermove', (event) => {
    if (!drag || event.pointerId !== drag.pointer) return
    drag.y = event.clientY
    if (!lifted()) {
      if (Math.abs(drag.y - drag.startY) < LIFT || !drag.slot.isConnected) return
      lift(drag)
    }
    shift(drag)
  })
  document.addEventListener('pointerup', () => end(true))
  document.addEventListener('pointercancel', () => end(false))
  return { active: lifted, cancel: () => end(false) }
}
