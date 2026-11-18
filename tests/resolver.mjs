// Module resolver hook: resolves extensionless relative specifiers to .ts files,
// mirroring Vite's bundler-style resolution so tests can import game source directly.
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const isFile = (p) => {
  try {
    return statSync(p).isFile()
  } catch {
    return false
  }
}

export async function resolve(specifier, context, nextResolve) {
  const relative = specifier.startsWith('./') || specifier.startsWith('../')
  if (!relative || !context.parentURL) return nextResolve(specifier, context)

  let parentPath
  try {
    parentPath = fileURLToPath(context.parentURL)
  } catch {
    return nextResolve(specifier, context)
  }

  const base = path.resolve(path.dirname(parentPath), specifier)
  // Already has a JS/TS extension? leave it to the default resolver.
  if (/\.(m?[jt]sx?)$/.test(base)) return nextResolve(specifier, context)

  for (const candidate of [base + '.ts', base + '.mjs', path.join(base, 'index.ts')]) {
    if (existsSync(candidate) && isFile(candidate)) {
      return { url: pathToFileURL(candidate).href, shortCircuit: true }
    }
  }
  return nextResolve(specifier, context)
}
