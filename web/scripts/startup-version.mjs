// Stamp the actual bundled revision before signing/hash calculation. The first
// paint never needs to contact an update endpoint or guess the installed build.
import {readFile,writeFile} from 'node:fs/promises'
import path from 'node:path'
export async function stampStartupVersion(dist, revision) {
  if (!Number.isSafeInteger(revision) || revision < 1) throw Error('Invalid startup revision')
  const file = path.join(dist,'index.html')
  const html = await readFile(file,'utf8')
  const marker = /data-student-ota-revision="\d*"/
  if (!marker.test(html)) throw Error('Startup revision marker missing')
  await writeFile(file,html.replace(marker,'data-student-ota-revision="'+revision+'"'))
}
