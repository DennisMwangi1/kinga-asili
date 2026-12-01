// Invite a staff member by email. Deploy with: supabase functions deploy invite-staff
// The caller must hold the staff.manage permission; the database checks that (kinga_check_invite)
// as the caller before the Auth admin API is used. The service role key never leaves Supabase.
import { createClient } from 'npm:@supabase/supabase-js@2.100.0';
import { alreadyRegistered, readInvite } from './validate.ts';

const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

Deno.serve(async (request) => {
    if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
    if (request.method !== 'POST') return reply(405, { error: 'Use POST.' });
    const authorization = request.headers.get('Authorization');
    if (!authorization) return reply(401, { error: 'Sign in again to invite staff.' });
    const url = Deno.env.get('SUPABASE_URL')!, anon = Deno.env.get('SUPABASE_ANON_KEY')!, service = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    let input;
    try { input = readInvite(await request.json()); } catch (error) { return reply(422, { error: (error as Error).message }); }

    const caller = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
    const { data: checked, error: checkError } = await caller.rpc('kinga_check_invite', { p_data: { email: input.email, role: input.role } });
    if (checkError) return reply(checkError.code === '42501' ? 403 : 422, { error: checkError.message });

    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(checked.email, { data: { full_name: input.full_name }, redirectTo: input.redirect_to });
    if (inviteError || !invited?.user) {
        const message = inviteError?.message || 'The invitation could not be sent.';
        return reply(alreadyRegistered(message) ? 409 : 502, { error: alreadyRegistered(message) ? 'This email already has an account. If they were removed, restore them from the staff list.' : message });
    }

    const { error: profileError } = await admin.from('profiles').upsert({ id: invited.user.id, full_name: input.full_name, role: checked.role, email: checked.email, active: true, invited_at: new Date().toISOString(), invited_by: checked.invited_by });
    if (profileError) {
        await admin.auth.admin.deleteUser(invited.user.id);
        return reply(500, { error: 'The staff record could not be saved, so the invitation was withdrawn. Try again.' });
    }
    await admin.from('audit').insert({ action: 'invite_staff', record_id: invited.user.id, actor: checked.invited_by, details: { email: checked.email, role: checked.role } });
    return reply(200, { id: invited.user.id, email: checked.email });
});
