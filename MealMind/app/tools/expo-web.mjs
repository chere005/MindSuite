import '../../tools/stage-ort-web.mjs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const expo = require.resolve('expo/bin/cli');
process.env.MEALMIND_WEB = '1';
process.argv[1] = expo;
require(expo);
