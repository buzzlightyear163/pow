// Local run of the built site against the real server code with FAKE chain data. Run: npm run mock
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeDb, call } from './db.mjs';
const root = fileURLToPath(new URL('../dist', import.meta.url));
const db = await makeDb();
const A = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM', B = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
await db.exec(`update pow.config set val='18' where key='difficulty';
 insert into pow.config values ('mint','${B}'),('vault','${A}'),('keeper_on','1');
 insert into pow.rounds (blockhash) values ('GHtXQBsoZHVnNFa9YevAzFr17DJjgHXk3ycTKD5xD3Zi');
 insert into pow.miners values (pow.today(),'${A}',412,120),(pow.today(),'${B}',900,300);
 insert into pow.holders values ('${A}',250000); insert into pow.fees values (pow.today(),4200000000);
 insert into pow.days values (pow.today()-1,1000000000,900000000); insert into pow.payouts values (pow.today()-1,'${A}',10,250000,900000000);`);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const port = Number(process.env.PORT || 5174);
http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path.startsWith('/rest/v1/rpc/')) {
    const chunks = []; for await (const c of req) chunks.push(c);
    res.setHeader('Content-Type', 'application/json');
    return res.end(JSON.stringify(await call(db, path.split('/').pop(), JSON.parse(Buffer.concat(chunks).toString() || '{}'))));
  }
  const file = join(root, path === '/' ? 'index.html' : path);
  try { const b = await readFile(file); res.setHeader('Content-Type', types[extname(file)] || 'application/octet-stream');
    res.end(b); }
  catch { res.statusCode = 404; res.end('not found'); }
}).listen(port, () => console.log(`Fake-data site on http://localhost:${port}`));
