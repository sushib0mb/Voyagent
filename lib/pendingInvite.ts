// an invite link opened by a guest, kept in this browser until they have an account and can join. local storage
// only: the link's secret never goes anywhere but back to /join

const KEY = "voyagent.invite";

export function rememberInvite(token: string) {
    try {
        localStorage.setItem(KEY, token);
    } catch {
        // private mode: the guest opens the link again after signing in
    }
}

export function pendingInvite(): string | null {
    try {
        return localStorage.getItem(KEY);
    } catch {
        return null;
    }
}

export function forgetInvite() {
    try {
        localStorage.removeItem(KEY);
    } catch {
        // nothing to forget
    }
}
