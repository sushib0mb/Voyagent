// the user's own anthropic api key, kept only in this browser's local storage. it leaves the browser only with
// plan requests to this app (components/planClient.ts), and only over https or on localhost

const STORAGE_KEY = "voyagent.anthropicKey";

export function savedKey(): string | null {
    try {
        return localStorage.getItem(STORAGE_KEY);
    } catch {
        // private window or blocked storage
        return null;
    }
}

// false when the browser would not store it
export function saveKey(key: string): boolean {
    try {
        localStorage.setItem(STORAGE_KEY, key);
        return true;
    } catch {
        return false;
    }
}

export function forgetKey() {
    try {
        localStorage.removeItem(STORAGE_KEY);
    } catch {
        // nothing was stored
    }
}
