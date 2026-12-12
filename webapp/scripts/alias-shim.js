/* eslint-disable @typescript-eslint/no-require-imports */
// Lightweight CJS loader shim so ts-node scripts resolve TypeScript `@/*` imports
// even when tsconfig.json omits `baseUrl`.
const Module = require('module')
const path = require('path')

const rootDir = path.resolve(__dirname, '..')
const origResolve = Module._resolveFilename

Module._resolveFilename = function resolveWithAtAlias(request, parent, isMain, options) {
  if (typeof request === 'string' && request.startsWith('@/')) {
    const mapped = path.join(rootDir, request.slice(2))
    return origResolve.call(this, mapped, parent, isMain, options)
  }
  return origResolve.call(this, request, parent, isMain, options)
}
