// the Voyagent mark: a V cut by a flight path that ends in a paper plane. drawn in currentColor, so it is ink on
// paper and paper on the ink masthead. the same paths are in app/icon.svg for the browser tab
export const LOGO_VIEWBOX = "170 292 913 748";

export const LOGO_PATHS = [
    // left arm, its foot cut off by the top edge of the flight path
    "M180 302H447L627 690C540 742 465 770 390 783Z",
    // right arm and base, with the flight path's lower edge and the plane cut out
    "M806 302H1073L753 1030H499L443 902C640 805 800 640 872 470C800 580 720 645 627 690ZM803 444L950 388L904 534L872 470Z",
];

export default function Logo({ className, title }: { className?: string; title?: string }) {
    return (
        <svg
            className={className}
            viewBox={LOGO_VIEWBOX}
            fill="currentColor"
            fillRule="evenodd"
            role={title ? "img" : undefined}
            aria-hidden={title ? undefined : true}
            aria-label={title}
        >
            {LOGO_PATHS.map((d) => (
                <path key={d} d={d} />
            ))}
        </svg>
    );
}
