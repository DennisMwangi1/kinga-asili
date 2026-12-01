import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {loadTs} from './load.mjs';
const {welcomeHandoff,welcomeHandoffScript}=await loadTs('../storefront/lib/auth-handoff.ts');

test('invite and recovery links on the shop go on to /welcome with their tokens', () => {
  const hash='#access_token=abc&expires_in=3600&refresh_token=r&token_type=bearer&type=invite';
  assert.equal(welcomeHandoff(hash),'/welcome'+hash);
  assert.equal(welcomeHandoff('#access_token=abc&type=recovery'),'/welcome#access_token=abc&type=recovery');
});

test('expired or failed links go to /welcome so it can say so', () => {
  const hash='#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired';
  assert.equal(welcomeHandoff(hash),'/welcome'+hash);
});

test('ordinary shop anchors stay on the shop', () => {
  for(const hash of ['','#shop','#story','#type=invite','#access_token=abc']) assert.equal(welcomeHandoff(hash),null,hash);
});

test('the inlined head script redirects on its own', () => {
  const calls=[];
  vm.runInNewContext(welcomeHandoffScript,{URLSearchParams,location:{hash:'#access_token=a&type=invite',replace:to=>calls.push(to)}});
  assert.deepEqual(calls,['/welcome#access_token=a&type=invite']);
  vm.runInNewContext(welcomeHandoffScript,{URLSearchParams,location:{hash:'#shop',replace:to=>calls.push(to)}});
  assert.equal(calls.length,1);
});
