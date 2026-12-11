#!/usr/bin/env node
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';

const username = 'admin@gmail.com';
const targets = {
  local: { label: 'local', defaultUrl: 'http://localhost:3000' },
  live: { label: 'live', defaultUrl: 'https://clientpos.vercel.app' }
};

function readLine(prompt) {
  const terminal = createInterface({ input: stdin, output: stdout });
  return terminal.question(prompt).finally(() => terminal.close());
}

function readHidden(prompt) {
  if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') throw new Error('Run this script in an interactive terminal so passwords can be entered without echo.');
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
    stdout.write('Signs in as the configured owner. If the target has no workspace data, matching BW_INITIAL_ADMIN_USERNAME and BW_INITIAL_ADMIN_PASSWORD server variables create it on the first login.\n');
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
  stdout.write(`This signs in as ${username}. On an empty target, matching BW_INITIAL_ADMIN_USERNAME and BW_INITIAL_ADMIN_PASSWORD server variables create the initial owner and workspace.\n`);
  stdout.write('Existing workspace data and existing account passwords are never changed.\n');
  const password = await readHidden('Enter the owner password (hidden): ');
  const confirmation = await readHidden('Confirm the owner password (hidden): ');
  if (password !== confirmation) throw new Error('The passwords do not match.');
  if (password.length < 12 || password.length > 256) throw new Error('Password must be between 12 and 256 characters.');

  let failed = false;
  for (const name of selectedTargets) {
    const target = targets[name];
    const enteredUrl = await readLine(`${target.label} app URL [${target.defaultUrl}]: `);
    const url = validateTargetUrl(name, enteredUrl.trim() || target.defaultUrl);
    let response;
    try {
      response = await fetch(new URL('/api/auth/login', url), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Origin': url.origin },
        body: JSON.stringify({ username, password }),
        signal: AbortSignal.timeout(30_000)
      });
    } catch {
      stdout.write(`${target.label}: could not reach the app. No account was created by this request.\n`);
      failed = true;
      continue;
    }
    const result = await response.json().catch(() => ({}));
    if (response.status === 200 && result.user?.role === 'owner') stdout.write(`${target.label}: owner login succeeded.\n`);
    else {
      failed = true;
      if (response.status === 200) stdout.write(`${target.label}: login succeeded, but this account is not an owner.\n`);
      else if (response.status === 401) stdout.write(`${target.label}: login was rejected. For first-owner setup, configure matching BW_INITIAL_ADMIN_USERNAME and BW_INITIAL_ADMIN_PASSWORD variables on an empty target.\n`);
      else if (response.status === 429) stdout.write(`${target.label}: too many attempts; wait before trying again.\n`);
      else if (response.status === 503) stdout.write(`${target.label}: first-owner setup could not be completed; no success was confirmed. Check server configuration without sharing credentials.\n`);
      else stdout.write(`${target.label}: login returned HTTP ${response.status}; no success was confirmed.\n`);
    }
  }
  if (failed) process.exitCode = 1;
}

main().catch(error => {
  stdout.write(`${error instanceof Error ? error.message : 'Setup could not be completed.'}\n`);
  process.exitCode = 1;
});
