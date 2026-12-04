import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const expo = require.resolve('expo/bin/cli');
process.env.PLANMIND_WEB = '1';
process.argv[1] = expo;
require(expo);
