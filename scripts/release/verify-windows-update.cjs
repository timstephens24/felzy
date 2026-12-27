// Run from a trusted checkout. The detached signature covers the exact installer bytes.
const {createPublicKey, verify} = require('node:crypto');
const {readFileSync} = require('node:fs');
const key = createPublicKey({
  type: 'spki', format: 'der',
  key: Buffer.from('MCowBQYDK2VwAyEAEF+pZU+OBBNS12Qiq84XpoU7zMXlGyEZKpEdx24v5Fc=', 'base64')
});

function verifyUpdate(bytes, signature) {
  const text = signature.trim();
  if (!/^[A-Za-z0-9+/]{86}==$/.test(text)) return false;
  const raw = Buffer.from(text, 'base64');
  return raw.toString('base64') === text && verify(null, bytes, key, raw);
}

if (require.main === module) {
  const file = process.argv[2];
  if (!file || process.argv.length !== 3) throw Error('Pass the Windows installer path');
  const signature = readFileSync(file + '.sig', 'utf8');
  if (!verifyUpdate(readFileSync(file), signature)) throw Error('Invalid Felzy update signature');
  console.log('Felzy update signature verified');
}
module.exports = {verifyUpdate};
