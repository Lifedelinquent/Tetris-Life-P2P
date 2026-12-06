// Minimal browser stubs so the game modules run under Node's test runner.
// The engine only touches the DOM for rendering + the danger-mode class,
// which is irrelevant to the rules under test.
const classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
globalThis.window = globalThis.window || { innerWidth: 1280, innerHeight: 800 };
globalThis.document = globalThis.document || { getElementById: () => null, querySelector: () => null };

export function fakeCanvas() {
    const ctx = new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {} })), set: (t, k, v) => { t[k] = v; return true; } });
    return { width: 480, height: 800, getContext: () => ctx, parentElement: { classList } };
}
