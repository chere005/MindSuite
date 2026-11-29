import { fixture, password } from './fixture.mjs';
import { rmSync } from 'node:fs';
const preview = await fixture(Number(process.env.PLANMIND_PORT || 5187));
console.log(`Local: ${preview.url}\nSigns in through the site's real /account/ page (the shared sign-in, a scratch store). Disposable accounts: ${preview.people.owner} / ${preview.people.partner}. Password: ${password}`);
// The scratch world goes with the preview however it ends: a signal to this process, or PHP stopped first (Playwright signals the whole group).
const clean = () => { try { rmSync(preview.dir, { recursive: true, force: true, maxRetries: 5 }); } catch {} };
const stop = () => { preview.server.kill(); clean(); process.exit(); };
process.on('SIGINT', stop); process.on('SIGTERM', stop); process.on('SIGHUP', stop);
preview.server.on('exit', code => { clean(); process.exit(code ?? 0); });
