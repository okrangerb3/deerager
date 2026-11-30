// Copies the live web app (../public/index.html) into www/ for the app, pointing it at the real server.
// The page is bundled inside the app so it opens instantly; every call goes to the API over HTTPS with a Bearer token.
import fs from 'fs'; import path from 'path'; import { fileURLToPath } from 'url';
const here = path.dirname(fileURLToPath(import.meta.url)), pub = path.join(here, '..', 'public'), out = path.join(here, 'www');
const API = process.env.DA_API || 'https://deerager.com';
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
let html = fs.readFileSync(path.join(pub, 'index.html'), 'utf8');
const boot = `<script>window.DA_NATIVE=true;window.DA_API=${JSON.stringify(API)}</script>`;
html = html.replace('<head>', '<head>' + boot);
if (!html.includes('DA_NATIVE')) throw new Error('could not inject native flags');
fs.writeFileSync(path.join(out, 'index.html'), html);
for (const f of fs.readdirSync(pub)) { if (f === 'index.html' || f === 'bizplan.js') continue; const s = path.join(pub, f); if (fs.statSync(s).isFile()) fs.copyFileSync(s, path.join(out, f)); } // bizplan.js is admin-only and served by the API
console.log('web build ->', out, '| API', API);
