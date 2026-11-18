// Unit-test the leveldb trail reader against a synthetic profile.
import { mkdirSync, writeFileSync, readdirSync, statSync, readFileSync } from 'node:fs'

const profileDir = '/tmp/marktrail-test-profile'
mkdirSync(profileDir + '/Local Storage/leveldb', { recursive: true })
const log = Buffer.concat([
  Buffer.from('001\x00'),
  Buffer.from('dsh_marktrail'),
  Buffer.from('\x00\x00'),
  Buffer.from('u4:12345,u5:12349,u6:12352,u0:12370,u1:12374,u2:12377'),
  Buffer.from('junkjunkjunk'),
])
writeFileSync(profileDir + '/Local Storage/leveldb/000003.log', log)

function readTrail(pdir) {
  try {
    const dir = pdir + '/Local Storage/leveldb'
    const files = readdirSync(dir)
    let best = null
    for (const f of files) {
      try {
        const st = statSync(dir + '/' + f)
        if (st.size > 8 * 1024 * 1024) continue
        const buf = readFileSync(dir + '/' + f)
        const s = buf.toString('latin1')
        const idx = s.lastIndexOf('dsh_marktrail')
        if (idx === -1) continue
        const window = s.slice(idx, idx + 400)
        const m = window.match(/u[0-9]:\d+(?:,u[0-9]:\d+)*/g)
        if (m) {
          for (const cand of m) {
            const lastT = Number(cand.split(',').pop().split(':')[1])
            if (!best || lastT > best.t) best = { trail: cand, t: lastT }
          }
        }
      } catch { /* skip */ }
    }
    return best
  } catch (e) {
    return { error: String(e.message || e) }
  }
}

const res = readTrail(profileDir)
process.stdout.write('result: ' + JSON.stringify(res) + '\n')
