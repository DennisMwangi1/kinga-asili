import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {loadTs} from './load.mjs';
const nav=await loadTs('../lib/workspace-navigation.ts');
const {readInvite,alreadyRegistered}=await loadTs('../supabase/functions/invite-staff/validate.ts');
const {can,canOpen,availableCreationActions,contextualTabs,visibleSettingsSections,systemPermissions,permissionCatalogue}=nav;

test('the permission list matches the database catalogue in migration 011',async()=>{
 const sql=await readFile(new URL('../supabase/migrations/011_staff_roles_and_product_images.sql',import.meta.url),'utf8');
 const listed=sql.match(/kinga_permissions\(\) RETURNS text\[\][^$]*\$\$\s*SELECT ARRAY\[([^\]]+)\]/)[1].match(/'([^']+)'/g).map(v=>v.slice(1,-1));
 assert.deepEqual(listed,permissionCatalogue.map(p=>p.id));
 for(const role of ['sales','cashier'])assert.match(sql,new RegExp(`\\('${role}',[^;]*?ARRAY\\[${systemPermissions[role].map(p=>`'${p}'`).join(',')}\\]`));
});
test('default roles open the same pages as before',()=>{
 const pages=role=>['Overview','Orders','Check-ins','Customers','Settings'].filter(label=>canOpen(role,label,[]));
 assert.deepEqual(pages('admin'),['Overview','Orders','Check-ins','Customers','Settings']);
 assert.deepEqual(pages('sales'),['Orders','Check-ins','Customers']);
 assert.deepEqual(pages('cashier'),['Orders','Check-ins','Customers']);
 assert.deepEqual(pages('driver'),[]);
 assert.equal(canOpen('stock_keeper','Production',['admin','stock_keeper']),true);
 assert.equal(can('sales','payments.record'),false);assert.equal(can('cashier','payments.record'),true);
});
test('a custom role sees only what its permissions allow',()=>{
 const caller={role:'role_abc123',permissions:['check_ins.manage']};
 assert.deepEqual(['Overview','Orders','Check-ins','Customers','Settings'].filter(label=>canOpen(caller,label,['admin','sales','cashier'])),['Orders','Check-ins']);
 assert.equal(canOpen(caller,'Production',['admin','stock_keeper']),false);
 assert.deepEqual(availableCreationActions(caller),[]);
 assert.deepEqual(contextualTabs(caller).map(t=>t.label),['Orders','Check-ins']);
 const manager={role:'role_def456',permissions:['staff.manage','customers.manage']};
 assert.deepEqual(visibleSettingsSections(manager).map(s=>s.label),['Staff','Roles']);
 assert.deepEqual(availableCreationActions(manager).map(a=>a.id),['customer']);
 assert.deepEqual(contextualTabs(manager).map(t=>t.label),['Customers','Settings']);
 assert.deepEqual(visibleSettingsSections('admin').map(s=>s.label),['Catalogue & prices','Bundles','Staff','Roles']);
});
test('invitations normalise input and refuse bad emails, names, roles and redirects',()=>{
 assert.deepEqual(readInvite({email:'  Amina@Example.COM ',full_name:' Amina   Hassan ',role:'sales',redirect_to:'https://kinga.example/welcome'}),{email:'amina@example.com',full_name:'Amina Hassan',role:'sales',redirect_to:'https://kinga.example/welcome'});
 assert.equal(readInvite({email:'a@b.co',full_name:'Al',role:'role_x1',redirect_to:'https://evil.example/steal'}).redirect_to,undefined);
 assert.throws(()=>readInvite({email:'not-an-email',full_name:'Amina',role:'sales'}),/email/);
 assert.throws(()=>readInvite({email:'a@b.co',full_name:'A',role:'sales'}),/name/);
 assert.throws(()=>readInvite({email:'a@b.co',full_name:'Amina',role:"admin'; drop"}),/role/);
 assert.throws(()=>readInvite(null),/email/);
 assert.equal(alreadyRegistered('A user with this email address has already been registered'),true);
 assert.equal(alreadyRegistered('Rate limit exceeded'),false);
});
