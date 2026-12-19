import assert from 'node:assert/strict'
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PAGE_STYLES } from './pageStyles.ts'

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCREENS = join(SRC, 'styles/screens')
// On every page: the app shell.
const SHELL = ['App.tsx', 'components/layout/MainLayout.tsx']

/** Every selector in a stylesheet, including those inside @media and @supports. */
function selectors(css) {
  const found = []
  const stack = []
  let start = 0
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '')
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === ';') start = i + 1
    if (text[i] === '{') {
      const head = text.slice(start, i).trim()
      if (!head.startsWith('@') && !stack.some((parent) => parent.startsWith('@keyframes'))) found.push(head)
      stack.push(head)
      start = i + 1
    }
    if (text[i] === '}') {
      stack.pop()
      start = i + 1
    }
  }
  return found
}

function splitList(text) {
  const parts = ['']
  let depth = 0
  for (const char of text) {
    if (char === '(') depth += 1
    if (char === ')') depth -= 1
    if (char === ',' && depth === 0) parts.push('')
    else parts[parts.length - 1] += char
  }
  return parts
}

/** Whether a page whose code mentions these classes could show an element that the selector matches. */
function canMatch(selector, hasClass) {
  let rest = selector
  for (let open = rest.search(/:(is|where|has|not)\(/); open >= 0; open = rest.search(/:(is|where|has|not)\(/)) {
    const from = rest.indexOf('(', open)
    let depth = 1
    let to = from + 1
    for (; depth > 0; to += 1) depth += rest[to] === '(' ? 1 : rest[to] === ')' ? -1 : 0
    const kind = rest.slice(open + 1, from)
    if (kind !== 'not' && !splitList(rest.slice(from + 1, to - 1)).some((part) => canMatch(part, hasClass))) return false
    rest = rest.slice(0, open) + rest.slice(to)
  }
  return [...rest.matchAll(/\.([A-Za-z_][\w-]*)/g)].every((match) => hasClass(match[1]))
}

// pages.ts reaches every page through lazy imports; those belong to the pages, not to the shell.
const SKIPPED = /[\\/](i18n|styles)[\\/]|[\\/]src[\\/]pages\.ts$/

/** The code of a module and of everything it imports. */
function codeOf(entry, seen = new Set()) {
  const file = ['', '.tsx', '.ts', '.js'].map((end) => entry + end).find((path) => existsSync(path) && /\.(tsx?|js)$/.test(path))
  if (!file || seen.has(file) || SKIPPED.test(file)) return ''
  seen.add(file)
  const code = readFileSync(file, 'utf8')
  const imports = [...code.matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)].map((match) => match[1])
  return code + imports.map((path) => codeOf(resolve(dirname(file), path), seen)).join('\n')
}

const sheets = readdirSync(SCREENS).map((name) => ({ name: name.replace('.css', ''), selectors: selectors(readFileSync(join(SCREENS, name), 'utf8')).flatMap(splitList) }))

export function neededBy(page) {
  const code = [...SHELL, `pages/${page}.tsx`].map((path) => codeOf(join(SRC, path))).join('\n')
  const words = new Set(code.match(/[A-Za-z_][\w-]*/g))
  // Classes built in code, such as `is-${tone}`.
  const prefixes = [...new Set([...code.matchAll(/([A-Za-z_][\w-]*-)\$\{/g)].map((match) => match[1]))]
  const hasClass = (name) => words.has(name) || prefixes.some((prefix) => name.startsWith(prefix))
  return sheets
    .map(({ name, selectors: list }) => ({ name, hits: list.filter((selector) => canMatch(selector, hasClass)) }))
    .filter(({ hits }) => hits.length)
}

for (const page of Object.keys(PAGE_STYLES)) {
  test(`${page} loads every screen stylesheet its markup needs`, () => {
    const missing = neededBy(page).filter(({ name }) => !PAGE_STYLES[page].includes(name))
    assert.deepEqual(missing.map(({ name, hits }) => `${name}: ${hits[0].trim()}`), [])
  })
}
