'use client';
import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Brand from '@/components/brand';
import { browserDatabase } from '@/lib/supabase';

/** Invited staff land here from their email link and choose a password. */
export default function Welcome() {
    const router = useRouter();
    const db = useMemo(() => browserDatabase(), []);
    const [state, setState] = useState<'checking' | 'ready' | 'expired'>(db ? 'checking' : 'expired');
    const [email, setEmail] = useState('');
    const [error, setError] = useState(''), [busy, setBusy] = useState(false);
    useEffect(() => {
        if (!db) return;
        // The client reads the invite tokens from the link; give it a moment, then check for a session.
        const { data } = db.auth.onAuthStateChange((_event, session) => { if (session) { setEmail(session.user.email || ''); setState('ready'); } });
        const timer = setTimeout(async () => { const { data: { session } } = await db.auth.getSession(); if (session) { setEmail(session.user.email || ''); setState('ready'); } else setState(current => current === 'checking' ? 'expired' : current); }, 1200);
        return () => { clearTimeout(timer); data.subscription.unsubscribe(); };
    }, [db]);
    return <main className="login"><section><Brand/><small className="login-workspace-label">STAFF WORKSPACE</small><small className="eyebrow">WELCOME TO KINGA ASILI</small>
        {state === 'checking' && <p role="status">Opening your invitation…</p>}
        {state === 'expired' && <><h2>This link has expired.</h2><p>Invitation links work once and expire after a day. Ask the owner to send a new invitation, or sign in if you have already set a password.</p><a className="primary" href="/login">Go to sign in</a></>}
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
