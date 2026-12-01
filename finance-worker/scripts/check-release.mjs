import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const root = fileURLToPath(new URL('..', import.meta.url));
const files = [];
async function visit(folder) {
  for (const entry of await readdir(path.join(root, folder), { withFileTypes: true })) {
    const relative = path.posix.join(folder, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Release sources must not contain symlinks');
    if (entry.isDirectory()) await visit(relative);
    else files.push(relative);
  }
}
for (const folder of ['src','public','migrations','scripts','test']) await visit(folder);
// Public creditor artwork requested by the owner, downloaded from official sites.
const creditorLogos = new Map([
  ['public/creditor-logos/shopee.png','26b67120cbdf3123fe70f747d42ba6adeedc59cdf9c66085afa0343930ef0897'],
  ['public/creditor-logos/line-bk.svg','de583df2c33af0686e1feb09c2a86eff7689f0392f12ba392496a769ce7feea1'],
  ['public/creditor-logos/umayplus.png','e5c8ac98d7ecf5bbba168f9da68812fdb8ab1618db3d965a477158f50198951c'],
  ['public/creditor-logos/tiktok.ico','d0d48654b83875f95e62ef0744e31de50aa9913c031eeee4a20f407485be3595'],
]);
for (const name of files) {
  if (creditorLogos.has(name)) {
    if (createHash('sha256').update(await readFile(path.join(root,name))).digest('hex') !== creditorLogos.get(name))
      throw new Error('Approved creditor artwork changed');
    continue;
  }
  // The owner explicitly requested the same already-public portrait icon.
  // Permit only this exact file; all other image/data artifacts remain blocked.
  if (name === 'public/personal-finance-portrait-icon.png') {
    const digest = createHash('sha256').update(await readFile(path.join(root, name))).digest('hex');
    if (digest !== 'df88910d951ecd2298568555b42fa6a5a347fd5d5f42a696fe07755a52488d40') throw new Error('The approved public app icon has changed');
    continue;
  }
  if (/\.(pdf|xlsx?|csv|sqlite|db|png|jpe?g)$/i.test(name)) throw new Error('Private/binary artifact in release sources');
  const content = await readFile(path.join(root, name), 'utf8');
  if (/-----BEGIN [A-Z ]*PRIVATE KEY-----|\bya29\.[A-Za-z0-9_-]{12,}|\bAIza[A-Za-z0-9_-]{25,}|\bgh[pousr]_[A-Za-z0-9]{20,}/.test(content))
    throw new Error('Potential credential detected; release stopped');
  if (name.startsWith('public/') && /google\.script\.run|<\?!=|SPREADSHEET_ID/.test(content)) throw new Error('Legacy server template in public assets');
}
if (process.argv.includes('--deploy')) {
  const databaseId = process.env.FINANCE_D1_DATABASE_ID;
  const appOrigin = process.env.FINANCE_APP_ORIGIN;
  if (!databaseId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(databaseId)
    || /^0{8}-/.test(databaseId)) throw new Error('Set FINANCE_D1_DATABASE_ID for the separate preview database');
  const url = new URL(appOrigin || '');
  if (url.protocol !== 'https:' || url.origin !== appOrigin || !url.hostname.endsWith('.workers.dev'))
    throw new Error('Set FINANCE_APP_ORIGIN to the approved HTTPS workers.dev preview origin');
  const config = JSON.parse(await readFile(path.join(root, 'wrangler.jsonc'), 'utf8'));
  config.vars = { APP_ID: 'finance-aaa-preview', AUTH_MODE: 'public', APP_ENV: 'preview', APP_ORIGIN: appOrigin, DEBT_PAYMENTS_ENABLED: 'true' };
  config.d1_databases[0].database_id = databaseId;
  await writeFile(path.join(root, 'wrangler.deploy.json'), JSON.stringify(config, null, 2) + '\n');
}
console.log(`Release check passed: ${files.length} source files; no private imports or secrets included.`);
