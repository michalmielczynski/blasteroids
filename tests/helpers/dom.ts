// Very small DOM stub for unit tests of modules that touch `document`/`window`
// (HUD, PauseMenu, texture painters). It is NOT a DOM implementation: it only
// supports the handful of APIs the game's UI code actually uses, so tests stay
// dependency-free and start in milliseconds.
//
// Install it only in tests that need it:
//   import { installDom, restoreDom } from '../helpers/dom'
//   before(() => installDom()); after(() => restoreDom())
/* eslint-disable @typescript-eslint/no-explicit-any */

export interface StubElement {
  tagName: string
  id: string
  className: string
  innerHTML: string
  textContent: string
  style: Record<string, any> & { setProperty: (k: string, v: string) => void }
  classList: { add: (c: string) => void; remove: (c: string) => void; toggle: (c: string, on?: boolean) => void; contains: (c: string) => boolean }
  children: StubElement[]
  parentElement: StubElement | null
  display: string
  appendChild: (child: StubElement) => StubElement
  removeChild: (child: StubElement) => StubElement
  remove: () => void
  addEventListener: (type: string, fn: any) => void
  removeEventListener: (type: string, fn: any) => void
  dispatch: (type: string, event?: any) => void
  setAttribute: (k: string, v: string) => void
  getAttribute: (k: string) => string | null
  querySelector: (sel: string) => StubElement | null
  querySelectorAll: () => StubElement[]
  getBoundingClientRect: () => { x: number; y: number; width: number; height: number; top: number; left: number; right: number; bottom: number }
  focus: () => void
  click: () => void
}

function makeElement(tagName = 'div'): StubElement {
  const listeners = new Map<string, Set<(e: any) => void>>()
  const el: StubElement = {
    tagName: tagName.toUpperCase(),
    id: '',
    className: '',
    innerHTML: '',
    textContent: '',
    style: {
      setProperty(k: string, v: string) {
        ;(this as any)[k] = v
      }
    } as StubElement['style'],
    classList: {
      add: (c: string) => {
        if (!el.className.split(' ').includes(c)) el.className = (el.className + ' ' + c).trim()
      },
      remove: (c: string) => {
        el.className = el.className
          .split(' ')
          .filter((x) => x !== c)
          .join(' ')
      },
      toggle: (c: string, on?: boolean) => {
        const has = el.className.split(' ').includes(c)
        const want = on ?? !has
        if (want && !has) el.classList.add(c)
        if (!want && has) el.classList.remove(c)
      },
      contains: (c: string) => el.className.split(' ').includes(c)
    },
    children: [],
    parentElement: null,
    display: '',
    appendChild(child: StubElement) {
      child.parentElement = el
      el.children.push(child)
      return child
    },
    removeChild(child: StubElement) {
      el.children = el.children.filter((c) => c !== child)
      child.parentElement = null
      return child
    },
    remove() {
      el.parentElement?.removeChild(el)
    },
    addEventListener(type: string, fn: any) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(fn)
    },
    removeEventListener(type: string, fn: any) {
      listeners.get(type)?.delete(fn)
    },
    dispatch(type: string, event: any = { type }) {
      for (const fn of listeners.get(type) ?? []) fn(event)
    },
    setAttribute(k: string, v: string) {
      ;(el as any)[k] = v
    },
    getAttribute(k: string) {
      return (el as any)[k] ?? null
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 800, height: 450, top: 0, left: 0, right: 800, bottom: 450 }),
    focus() {},
    click() {
      el.dispatch('click')
    }
  }
  return el
}

const registry = new Map<string, StubElement>()

function makeDocument(): any {
  const body = makeElement('body')
  return {
    body,
    documentElement: makeElement('html'),
    createElement: (tag: string) => makeElement(tag),
    createTextNode: (text: string) => ({ nodeValue: text, textContent: text }),
    getElementById: (id: string) => {
      if (!registry.has(id)) {
        const el = makeElement('div')
        el.id = id
        registry.set(id, el)
      }
      return registry.get(id)
    },
    querySelector: (sel: string) => (sel.startsWith('#') ? (this as any).getElementById(sel.slice(1)) : null),
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
    fullscreenElement: null,
    exitFullscreen: () => Promise.resolve(),
    createElementNS: (_ns: string, tag: string) => makeElement(tag),
    hidden: false,
    visibilityState: 'visible'
  }
}

let saved: { document?: unknown; window?: unknown } = {}

/** Installs minimal `document`/`window` globals. Idempotent per process. */
export function installDom(): void {
  const g = globalThis as any
  if (g.document) return
  saved = { document: g.document, window: g.window }

  const doc = makeDocument()
  const win = {
    innerWidth: 800,
    innerHeight: 450,
    devicePixelRatio: 1,
    document: doc,
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: (cb: (t: number) => void) => setTimeout(() => cb(performance.now()), 0) as unknown as number,
    cancelAnimationFrame: (id: any) => clearTimeout(id),
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }),
    localStorage: {
      _s: new Map<string, string>(),
      getItem(k: string) {
        return this._s.has(k) ? this._s.get(k) : null
      },
      setItem(k: string, v: string) {
        this._s.set(k, String(v))
      },
      removeItem(k: string) {
        this._s.delete(k)
      },
      clear() {
        this._s.clear()
      }
    },
    location: { search: '', reload: () => {}, href: 'http://localhost/' },
    performance
  }

  g.document = doc
  g.window = win
  g.HTMLElement = class {}
  g.requestAnimationFrame = win.requestAnimationFrame
  g.cancelAnimationFrame = win.cancelAnimationFrame
}

export function restoreDom(): void {
  const g = globalThis as any
  if (saved.document === undefined && saved.window === undefined) return
  g.document = saved.document
  g.window = saved.window
}

/** Reads the stub element registry (ids created through getElementById). */
export function elementById(id: string): StubElement | undefined {
  return registry.get(id)
}

export function resetElements(): void {
  registry.clear()
}
