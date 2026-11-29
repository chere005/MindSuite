import { accounts, fixture, password } from './fixture.mjs';
import { rmSync } from 'node:fs';
const preview = await fixture(Number(process.env.TASKMIND_PORT || 8870));
console.log(`Local: ${preview.url}\nSign in on the shared account page it sends you to. Disposable accounts: ${accounts.join(', ')} (alex owner, sam admin, outsider not on the team). Password: ${password}`);
// The scratch world goes with the server, however it ends (a signal, or PHP exiting on its own).
process.once('exit', () => { preview.server.kill(); rmSync(preview.dir, { recursive: true, force: true }); });
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit());
preview.server.on('exit', code => process.exit(code ?? 0));
