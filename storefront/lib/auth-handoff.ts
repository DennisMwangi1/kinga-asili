/**
 * Supabase sends invite and password-reset links to the Site URL (the shop) when the requested
 * /welcome address is not on the project's Redirect URLs list. Pass those links on to the staff
 * workspace's /welcome page, keeping the hash, which holds the sign-in tokens or the error.
 * Self-contained: it is also inlined into the page head as a script.
 */
export function welcomeHandoff(hash: string): string | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const type = params.get('type') || '';
  const authLink = ['invite', 'recovery', 'signup', 'magiclink'].includes(type) && params.has('access_token');
  const failedLink = params.has('error_code') && params.has('error_description');
  return authLink || failedLink ? '/welcome' + (hash.startsWith('#') ? hash : '#' + hash) : null;
}

export const welcomeHandoffScript = `(function(){try{var to=(${welcomeHandoff.toString()})(location.hash);if(to)location.replace(to);}catch(e){}})();`;
