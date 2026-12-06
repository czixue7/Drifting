import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostedSecurityOverride } from './hosted-environment.mjs';
import { packageBinInvocation } from './package-bin.mjs';
import { createMobileEnvironment } from './run-mobile-dev.mjs';

export function createAndroidHostedBuildConfig(environment, config) {
  const origin = environment.DRIFTING_HOSTED_ORIGIN;
  if (new URL(origin).protocol !== 'https:') {
    throw new Error('Android Hosted builds require an HTTPS DRIFTING_HOSTED_ORIGIN.');
  }
  return { app: { security: hostedSecurityOverride(config, origin) } };
}

function main() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const env = createMobileEnvironment('android', { mode: 'online' });
  const config = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  const override = createAndroidHostedBuildConfig(env, config);
  const args = process.argv.slice(2);
  if (args[0] === '--') args.shift();
  const invocation = packageBinInvocation('tauri', { root });
  const child = spawn(invocation.executable, [
    ...invocation.arguments, 'android', 'build', '--config', JSON.stringify(override), ...args,
  ], { cwd: root, env, stdio: 'inherit' });
  child.on('error', (error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
  child.on('exit', (code) => { process.exitCode = code ?? 1; });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
}
