import type { ImageLoaderProps } from "next/image";

// city photos for the landing carousel and the new trip header. they come straight from Unsplash's image server,
// sized there, so they skip Next's image optimizer. focus is the object-position that keeps the subject in frame
export interface CityPhoto {
    city: string;
    country: string;
    photo: string;
    focus: string;
    // other ways people write the city, matched against the destination
    aliases?: string[];
}

// the seven the landing rotates through, in order
export const CAROUSEL: (CityPhoto & { at: string })[] = [
    { city: "Kyoto", country: "Japan", at: "34.998° N  135.779° E", photo: "1493976040374-85c8e12f0c0e", focus: "50% 60%" },
    { city: "Paris", country: "France", at: "48.858° N  2.294° E", photo: "1502602898657-3e91760cbb34", focus: "60% 50%" },
    { city: "Lisbon", country: "Portugal", at: "38.711° N  9.139° W", photo: "1585208798174-6cedd86e019a", focus: "55% 55%", aliases: ["lisboa"] },
    { city: "Bangkok", country: "Thailand", at: "13.750° N  100.491° E", photo: "1563492065599-3520f775eeed", focus: "50% 100%" },
    { city: "Santorini", country: "Greece", at: "36.461° N  25.376° E", photo: "1570077188670-e3a8d69ac5ff", focus: "50% 55%", aliases: ["oia", "thira"] },
    { city: "Venice", country: "Italy", at: "45.431° N  12.334° E", photo: "1514890547357-a9ee288728e0", focus: "50% 80%", aliases: ["venezia"] },
    // a photo kept in public/photos rather than on Unsplash
    { city: "Reykjavík", country: "Iceland", at: "64.147° N  21.940° W", photo: "/photos/reykjavik.jpg", focus: "50% 60%", aliases: ["reykjavik"] },
];

const MORE: CityPhoto[] = [
    { city: "Tokyo", country: "Japan", photo: "1536098561742-ca998e48cbcc", focus: "50% 40%" },
    { city: "London", country: "United Kingdom", photo: "1513635269975-59663e0ac1ad", focus: "50% 60%" },
    { city: "Rome", country: "Italy", photo: "1552832230-c0197dd311b5", focus: "50% 55%", aliases: ["roma"] },
    { city: "Barcelona", country: "Spain", photo: "1583422409516-2895a77efded", focus: "50% 50%" },
    { city: "Madrid", country: "Spain", photo: "1539037116277-4db20889f2d4", focus: "50% 60%" },
    { city: "New York", country: "United States", photo: "1534430480872-3498386e7856", focus: "50% 60%", aliases: ["nyc", "manhattan"] },
    { city: "Chicago", country: "United States", photo: "1477959858617-67f85cf4f1df", focus: "50% 60%" },
    { city: "San Francisco", country: "United States", photo: "1501594907352-04cda38ebc29", focus: "50% 50%" },
];

// for anywhere else: a wing over the clouds
export const ANYWHERE: CityPhoto = { city: "", country: "", photo: "1436491865332-7a61a109cc05", focus: "50% 45%" };

export const ALL_PHOTOS = [...CAROUSEL, ...MORE, ANYWHERE];

// the photo for what was typed as the destination, or the wing when the city is not one we have
export function photoFor(destination: string): CityPhoto {
    const typed = destination.toLowerCase();
    if (!typed.trim()) return ANYWHERE;
    return [...CAROUSEL, ...MORE].find((p) => [p.city, ...(p.aliases ?? [])].some((name) => typed.includes(name.toLowerCase()))) ?? ANYWHERE;
}

// an Unsplash photo id, sized by Unsplash; a path of our own (public/photos) is served as it is
export function unsplash({ src, width, quality }: ImageLoaderProps) {
    if (src.startsWith("/")) return `${src}?w=${width}`;
    return `https://images.unsplash.com/photo-${src}?auto=format&fit=crop&w=${width}&q=${quality ?? 72}`;
}
