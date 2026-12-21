import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import {
  formatSanitizedConfigSummaryLines,
  validateServerConfiguration,
} from '../src/server/envConfig';

const localEnvPath = path.resolve(process.cwd(), '.env.local');
if (fs.existsSync(localEnvPath)) {
  dotenv.config({ path: localEnvPath, quiet: true });
}
dotenv.config({ quiet: true });

const args = new Set(process.argv.slice(2));
const strictProduction = args.has('--strict-production');
const jsonOutput = args.has('--json');

const envForCheck: NodeJS.ProcessEnv = strictProduction
  ? { ...process.env, NODE_ENV: 'production' }
  : process.env;

const report = validateServerConfiguration(envForCheck);

if (jsonOutput) {
  console.log(JSON.stringify(report, null, 2));
} else {
  for (const line of formatSanitizedConfigSummaryLines(report)) {
    console.log(line);
  }
  console.log('');
  console.log(`Development ready: ${report.validForDevelopment}`);
  console.log(`Production ready:  ${report.validForProduction}`);
}

const hasInvalid = report.items.some((item) => item.status === 'INVALID');
if (hasInvalid || (strictProduction && !report.validForProduction)) {
  process.exit(1);
}
