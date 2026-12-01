// what a trip's tabs last showed, so going back to a tab shows it at once while it loads again. pages keep it
// current with their own changes. memory only: a change of signed-in user reloads the whole page (startOver),
// which empties it

const last = new Map<string, unknown>();

export function remembered<T>(key: string): T | undefined {
    return last.get(key) as T | undefined;
}

export function remember<T>(key: string, value: T) {
    last.set(key, value);
}
