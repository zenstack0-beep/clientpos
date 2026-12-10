#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

const username = 'admin@gmail.com';
const targets = {
  local: { label: 'local', defaultUrl: 'http://localhost:3000', token: process.env.INITIAL_ADMIN_SETUP_TOKEN },
  live: { label: 'live', defaultUrl: 'https://clientpos.vercel.app', token: process.env.BW_LIVE_INITIAL_ADMIN_SETUP_TOKEN }
};

function readLine(prompt) {
  const terminal = createInterface({ input: stdin, output: stdout });
  return terminal.question(prompt).finally(() => terminal.close());
}

function readHidden(prompt) {
  if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') throw new Error('Run this script in an interactive terminal so passwords and setup tokens can be entered without echo.');
  stdout.write(prompt);
  stdin.setRawMode(true);
  stdin.resume();
  return new Promise((resolve, reject) => {
    let value = '';
    const finish = (error) => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdout.write('\n');
      error ? reject(error) : resolve(value);
    };
    const onData = buffer => {
      for (const char of buffer.toString('utf8')) {
        if (char === '\u0003') return finish(new Error('Cancelled.'));
        if (char === '\r' || char === '\n') return finish();
        if (char === '\u007f' || char === '\b') value = Array.from(value).slice(0, -1).join('');
        else value += char;
      }
    };
    stdin.on('data', onData);
  });
}

function parseTarget(args) {
  const flag = args.find(value => value.startsWith('--target='));
  const selected = flag?.split('=', 2)[1] || 'both';
  if (!['local', 'live', 'both'].includes(selected)) throw new Error('Use --target=local, --target=live, or --target=both.');
  if (args.includes('--help')) {
    stdout.write('Usage: node scripts/create-super-admin.mjs [--target=local|live|both]\n');
    stdout.write('Creates the first owner through the protected setup API. Password and setup tokens are entered privately and never saved.\n');
    process.exit(0);
  }
  return selected === 'both' ? ['local', 'live'] : [selected];
}

function validateTargetUrl(name, input) {
  let url;
  try { url = new URL(input); } catch { throw new Error(`The ${name} app URL is invalid.`); }
  if (name === 'local' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('The local target URL must use localhost or a loopback address.');
  if (name === 'live' && url.hostname !== 'clientpos.vercel.app') throw new Error('The live target must be clientpos.vercel.app.');
  if (name === 'live' && url.protocol !== 'https:') throw new Error('The live target must use HTTPS.');
  return url;
}

async function main() {
  if (process.argv.includes('--help')) { parseTarget(process.argv.slice(2)); return; }
  const selectedTargets = parseTarget(process.argv.slice(2));
  stdout.write(`This creates the first Blue Water owner account (${username}) using the protected setup API. The account receives the owner role.\n`);
  stdout.write('If setup is already complete in an environment, that environment will not be changed.\n');
  const password = await readHidden('Enter the admin password (hidden): ');
  const confirmation = await readHidden('Confirm the admin password (hidden): ');
  if (password !== confirmation) throw new Error('The passwords do not match.');
  if (password.length < 12 || password.length > 256) throw new Error('Password must be between 12 and 256 characters.');

  for (const name of selectedTargets) {
    const target = targets[name];
    const enteredUrl = await readLine(`${target.label} app URL [${target.defaultUrl}]: `);
    const url = validateTargetUrl(name, enteredUrl.trim() || target.defaultUrl);
    const environmentToken = target.token;
    const setupToken = environmentToken || await readHidden(`${target.label} one-time setup token (hidden): `);
    if (setupToken.length < 32) throw new Error(`The ${target.label} setup token must be at least 32 characters.`);

    let response;
    try {
      response = await fetch(new URL('/api/auth/setup', url), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Origin': url.origin },
        body: JSON.stringify({ setupToken, businessName: 'Blue Water Aquarium', ownerName: 'Super Admin', username, password }),
        signal: AbortSignal.timeout(30_000)
      });
    } catch {
      stdout.write(`${target.label}: could not reach the app. No account was created by this request.\n`);
      continue;
    }
    const result = await response.json().catch(() => ({}));
    if (response.status === 201) stdout.write(`${target.label}: owner account created successfully.\n`);
    else if (response.status === 409) stdout.write(`${target.label}: setup is already complete; no account was changed. Use an existing owner account to add another owner.\n`);
    else if (response.status === 403) stdout.write(`${target.label}: setup token was rejected; no account was created.\n`);
    else if (response.status === 404) stdout.write(`${target.label}: protected setup is not enabled on this deployment; no account was created.\n`);
    else if (response.status === 400) {
      const fields = Array.isArray(result.invalidFields) ? result.invalidFields.filter(value => typeof value === 'string').join(', ') : '';
      stdout.write(`${target.label}: setup details were rejected${fields ? ` (check fields: ${fields})` : ''}; no account was created. Redeploy the latest email-username setup fix if username is listed.\n`);
    } else stdout.write(`${target.label}: setup returned HTTP ${response.status}; no success was confirmed. Check the deployment logs without sharing credentials.\n`);
  }
}

main().catch(error => {
  stdout.write(`${error instanceof Error ? error.message : 'Setup could not be completed.'}\n`);
  process.exitCode = 1;
});
