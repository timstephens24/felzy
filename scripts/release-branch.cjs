#!/usr/bin/env node
const { execFileSync } = require('node:child_process')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const [version, mode, ...extra] = process.argv.slice(2)
if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) ||
    (mode !== undefined && mode !== '--create') || extra.length) {
  throw Error('Usage: node scripts/release-branch.cjs X.Y.Z [--create]')
}
const branch = 'release-' + version
const head = git('rev-parse', 'HEAD')
const config = git('show', head + ':version.xcconfig')
if (config.match(/^MARKETING_VERSION\s*=\s*(\S+)\s*$/m)?.[1] !== version) {
  throw Error('Version does not match the selected commit')
}
if (mode === '--create') {
  if (git('branch', '--show-current') !== 'main' || git('status', '--porcelain')) {
    throw Error('Start from a clean main checkout')
  }
  const refs = git('ls-remote', '--heads', 'origin', 'refs/heads/main', 'refs/heads/' + branch)
  if (refs !== head + '\trefs/heads/main') {
    throw Error('Check that main matches origin and the remote release branch is new')
  }
  git('branch', branch, head)
}
console.log(mode === '--create' ? 'Created locally' : 'Preview', branch, head)
