// trip pages draw their own head with the trip's tabs (components/TripTabs.tsx), so the tabs sit on the same
// line as the trip's name
export default function TripLayout({ children }: LayoutProps<"/trips/[id]">) {
    return children;
}
