import Module from 'module'
import path from 'path'

// Sökvägsaliaset @/ (tsconfig paths) för skript som körs direkt med Node. tsc skriver om det inte, och utan testernas
// setup.ts känner Node inte till det. Importeras först, före moduler som använder @/.
const root = path.resolve(__dirname, '..')
const loader = Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string }
const resolve = loader._resolveFilename
loader._resolveFilename = function (this: unknown, request: string, ...rest: unknown[]) {
  return resolve.call(this, request.startsWith('@/') ? path.join(root, request.slice(2)) : request, ...rest)
}
