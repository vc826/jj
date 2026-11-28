export const ADMIN_USERNAME = 'Allianze';
// Set this before the first admin sign-in. The initial value is compiled into
// the static client, so replace it with server-side authentication for production.
export const DEFAULT_ADMIN_PASSWORD = (import.meta.env.VITE_ADMIN_PASSWORD as string | undefined)?.trim() || '';
export const ADMIN_STORAGE = 'agb_admin_session';
