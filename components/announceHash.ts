// Next's links change the address with history.pushState, which fires no hashchange, so a card already on the page
// that opens from an anchor (#flights, #choose-base, #day-2) never hears the click. this tells it, once the address
// has the anchor; a card that mounts later reads the anchor itself
export function announceHash(href: string) {
    const at = href.indexOf("#");
    if (at < 0) return;
    const hash = href.slice(at);
    const until = Date.now() + 3000;
    const tick = () => {
        if (window.location.hash === hash) window.dispatchEvent(new HashChangeEvent("hashchange"));
        else if (Date.now() < until) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
}
