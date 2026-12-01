/**
 * What an invite or password-reset link brought to /welcome. The page may only offer to set a
 * password for the user the link itself signs in, never for a session the browser already had.
 */
export type WelcomeLink =
    | { kind: 'error' }
    | { kind: 'tokens'; userId: string }
    | { kind: 'code'; code: string }
    | { kind: 'none' };

/** The user id (`sub`) inside a Supabase access token. The client checks the token itself; this only names whose it is. */
function tokenUser(token: string): string {
    try {
        const part = token.split('.')[1] || '';
        const json = atob(part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '='));
        const sub = JSON.parse(json).sub;
        return typeof sub === 'string' ? sub : '';
    } catch {
        return '';
    }
}

export function readWelcomeLink(hash: string, search: string): WelcomeLink {
    const fragment = new URLSearchParams(hash.replace(/^#/, '')), query = new URLSearchParams(search.replace(/^\?/, ''));
    if (fragment.has('error') || fragment.has('error_code') || query.has('error') || query.has('error_code')) return { kind: 'error' };
    const token = fragment.get('access_token');
    if (token) {
        const userId = tokenUser(token);
        return userId ? { kind: 'tokens', userId } : { kind: 'error' };
    }
    const code = query.get('code');
    return code ? { kind: 'code', code } : { kind: 'none' };
}
