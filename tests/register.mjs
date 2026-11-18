// Synchronous module hooks: resolves extensionless relative specifiers to .ts
// files, mirroring Vite's bundler-style resolution so tests can import game
// source directly. Must run before any game module is imported:
//   node --import ./tests/register.mjs --test tests/**/*.test.ts
import { registerHooks } from 'node:module'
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

registerHooks({
  resolve(specifier, context, nextResolve) {
    const relative = specifier.startsWith('./') || specifier.startsWith('../')
    if (!relative || !context.parentURL || context.parentURL.startsWith('node:')) {
      return nextResolve(specifier, context)
    }

    let parentPath
    try {
      parentPath = fileURLToPath(context.parentURL)
    } catch {
      return nextResolve(specifier, context)
    }

    const base = path.resolve(path.dirname(parentPath), specifier)
    if (/\.(m?[jt]sx?)$/.test(base)) return nextResolve(specifier, context)

    for (const candidate of [base + '.ts', base + '.mjs', path.join(base, 'index.ts')]) {
      if (existsSync(candidate) && isFile(candidate)) {
        return { url: pathToFileURL(candidate).href, shortCircuit: true }
      }
    }
    return nextResolve(specifier, context)
  }
})
