'use client';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Brand from '@/components/brand';
import { browserDatabase } from '@/lib/supabase';
import { readWelcomeLink } from '@/lib/welcome-link';

type State = 'checking' | 'ready' | 'expired' | 'nolink';

/**
 * Invited staff land here from their email link and choose a password.
 * Only the account the link signs in may set a password here. A session the browser already had
 * (someone else signed in on this device) is never offered, even when the link has expired.
 */
export default function Welcome() {
    const router = useRouter();
    const db = useMemo(() => browserDatabase(), []);
    const [state, setState] = useState<State>(db ? 'checking' : 'expired');
    const [email, setEmail] = useState('');
    const [error, setError] = useState(''), [busy, setBusy] = useState(false);
    useEffect(() => {
        if (!db) return;
        let active = true;
        const link = readWelcomeLink(window.location.hash, window.location.search);
        const accept = (session: { user: { id: string; email?: string } } | null, expectedId: string) => {
            if (!active || !session || session.user.id !== expectedId) return false;
            setEmail(session.user.email || ''); setState('ready'); return true;
        };
        const fail = (next: State) => { if (active) setState(current => current === 'checking' ? next : current); };
        let unsubscribe = () => {};
        const timers: ReturnType<typeof setTimeout>[] = [];
        if (link.kind === 'tokens') {
            // The client reads the tokens from the link and replaces any existing session; wait for the link's user.
            const { data } = db.auth.onAuthStateChange((_event, session) => { accept(session, link.userId); });
            unsubscribe = () => data.subscription.unsubscribe();
            timers.push(setTimeout(async () => {
                const { data: { session } } = await db.auth.getSession();
                if (!accept(session, link.userId)) fail('expired');
            }, 1500));
        } else if (link.kind === 'code') {
            void db.auth.exchangeCodeForSession(link.code).then(({ data, error }) => {
                if (error || !data.session || !accept(data.session, data.session.user.id)) fail('expired');
            });
        } else {
            timers.push(setTimeout(() => fail(link.kind === 'error' ? 'expired' : 'nolink'), 0));
        }
        return () => { active = false; timers.forEach(clearTimeout); unsubscribe(); };
    }, [db]);
    return <main className="login"><section><Brand/><small className="login-workspace-label">STAFF WORKSPACE</small><small className="eyebrow">WELCOME TO KINGA ASILI</small>
        {state === 'checking' && <p role="status">Opening your invitation…</p>}
        {state === 'expired' && <><h2>This link has expired.</h2><p>Invitation links work once and expire after a day. Ask the owner to send a new invitation, or sign in if you have already set a password.</p><a className="primary" href="/login">Go to sign in</a></>}
        {state === 'nolink' && <><h2>Open your invitation email.</h2><p>To set your password, use the button in the invitation email from Kinga Asili.</p><a className="primary" href="/login">Go to sign in</a></>}
        {state === 'ready' && <><h2>Choose your password.</h2><p>{email ? <>You&apos;re signing in as <strong>{email}</strong>.</> : 'Set a password to finish joining the workspace.'}</p>
            <form onSubmit={async event => {
                event.preventDefault(); setError('');
                const form = new FormData(event.currentTarget), password = String(form.get('password')), confirm = String(form.get('confirm'));
                if (password.length < 8) { setError('Use at least 8 characters.'); return; }
                if (password !== confirm) { setError('The passwords do not match.'); return; }
                setBusy(true);
                const { error } = await db!.auth.updateUser({ password });
                if (error) { setError(error.message); setBusy(false); return; }
                router.replace('/dashboard');
            }}>
                <label>New password<input name="password" type="password" required minLength={8} autoComplete="new-password"/></label>
                <label>Confirm password<input name="confirm" type="password" required minLength={8} autoComplete="new-password"/></label>
                {error && <p role="alert" className="error">{error}</p>}
                <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save and open the workspace →'}</button>
            </form></>}
    </section></main>;
}
