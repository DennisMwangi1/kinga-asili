import test from 'node:test';
import assert from 'node:assert/strict';
import {loadTs} from './load.mjs';
const {readWelcomeLink}=await loadTs('../lib/welcome-link.ts');
const token=sub=>['e30',Buffer.from(JSON.stringify({sub,aud:'authenticated'})).toString('base64url'),'sig'].join('.');

test('an invite link names the user it signs in', () => {
  assert.deepEqual(readWelcomeLink(`#access_token=${token('user-1')}&type=invite`,''),{kind:'tokens',userId:'user-1'});
});

test('expired or failed links are errors, even if the browser is signed in as someone else', () => {
  assert.deepEqual(readWelcomeLink('#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',''),{kind:'error'});
  assert.deepEqual(readWelcomeLink('','?error=access_denied&error_code=otp_expired'),{kind:'error'});
  assert.deepEqual(readWelcomeLink('#access_token=not-a-token&type=invite',''),{kind:'error'});
});

test('visiting /welcome without a link offers nothing', () => {
  assert.deepEqual(readWelcomeLink('',''),{kind:'none'});
  assert.deepEqual(readWelcomeLink('#type=invite',''),{kind:'none'});
});

test('a code link is exchanged rather than trusting an existing session', () => {
  assert.deepEqual(readWelcomeLink('','?code=abc'),{kind:'code',code:'abc'});
});
