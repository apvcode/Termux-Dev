import { runForegroundServe } from './cli.js';

const code = await runForegroundServe(process.argv.slice(2));
if (code !== 0) process.exit(code);
