/** Input checks for the invite-staff Edge Function. No imports, so the Node tests can load it. */
export interface InviteInput { email: string; full_name: string; role: string; redirect_to?: string }

export function readInvite(body: unknown): InviteInput {
    const value = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
    const email = String(value.email ?? '').trim().toLowerCase();
    const full_name = String(value.full_name ?? '').trim().replace(/\s+/g, ' ');
    const role = String(value.role ?? '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) throw new Error('Enter a valid email address.');
    if (full_name.length < 2 || full_name.length > 80) throw new Error("Enter the staff member's name.");
    if (!/^[a-z][a-z0-9_]{1,39}$/.test(role)) throw new Error('Choose a role from the list.');
    const redirect = typeof value.redirect_to === 'string' ? value.redirect_to : '';
    return { email, full_name, role, redirect_to: /^https?:\/\/[^\s]+\/welcome$/.test(redirect) ? redirect : undefined };
}

/** Auth reports an existing account in a few wordings; treat them all as one message for staff. */
export const alreadyRegistered = (message: string) => /already (been )?registered|already exists|email_exists/i.test(message);
