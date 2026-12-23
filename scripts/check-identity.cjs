#!/usr/bin/env node
// Compare staged files with a trusted base. Carry forward existing references
// through Git renames so credits and compatibility fixtures need no blanket exclusions.
const { execFileSync } = require('node:child_process')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const base = git('rev-parse', '--verify', '--end-of-options', (process.argv[2] || 'HEAD') + '^{commit}').trim()
const target = process.argv[3]
  ? git('rev-parse', '--verify', '--end-of-options', process.argv[3] + '^{tree}').trim()
  : git('write-tree').trim()
const pattern = /plezy|edde746/gi

const changes = git('diff', '--name-status', '-z', '-M', '--diff-filter=AMRT', base, target).split('\0')
const checked = new Set()
const prior = new Map()
for (let i = 0; i < changes.length - 1;) {
  const status = changes[i++]
  const from = changes[i++]
  const to = status.startsWith('R') ? changes[i++] : from
  if (to === 'scripts/check-identity.cjs') continue
  checked.add(to)
  if (status !== 'A') prior.set(to, from)
}
function counts(rev) {
  const result = new Map()
  let output
  try {
    output = git('grep', '-I', '-i', '-E', '-z', pattern.source, rev, '--')
  } catch (error) {
    if (error.status === 1) return result
    throw error
  }
  for (const match of output.matchAll(/([^\0]+)\0([^\n]+)\n/g)) {
    const file = match[1].slice(rev.length + 1)
    const key = file + '\0' + match[2].trim()
    result.set(key, (result.get(key) || 0) + 1)
  }
  return result
}
const before = counts(base)
const after = counts(target)
// Compare complete lines, not just totals. Replacing a compatibility comment
// with a product label in the same file must still trigger review.
for (const [key, count] of after) {
  const [file, line] = key.split('\0')
  if (!checked.has(file)) continue
  // Let the package checker name the two markers it rejects, once.
  if (file === 'scripts/client/check-package.py' && line === 'UPSTREAM_NAMES = (b"plezy", b"edde746")' && count === 1) continue
  const old = prior.get(file)
  if (!old || count > (before.get(old + '\0' + line) || 0)) {
    console.error('Review legacy identity in ' + file)
    process.exitCode = 1
    checked.delete(file)
  }
}
for (const file of checked) {
  if (file.match(pattern) && prior.get(file) !== file) {
    console.error('Review legacy filename ' + file)
    process.exitCode = 1
  }
}

// A neutral filename can still carry an old logo. Compare the Git objects for
// the approved resources, including manifests, against the tree under review.
const brandPaths = /^(?:assets\/branding\/|assets\/client\/felzy-wordmark\.png)/
const records = git('ls-tree', '-r', '-z', target).split('\0').filter(row => brandPaths.test(row.split('\t')[1]))
const fingerprint = require('node:crypto').createHash('sha256').update(records.join('\0')).digest('hex')
if (fingerprint !== 'b3d16c3b384d5ea6de6b060280aaee71d50dfb2e3675561e9b5a7a9fce8d98cb') {
  console.error('Review changed Felzy brand resources before updating the approved fingerprint:', fingerprint)
  process.exitCode = 1
}
