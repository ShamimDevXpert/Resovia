import { router } from "expo-router";

export type Next = {
  next?: string;
  checkIn?: string;
  nights?: string;
  adults?: string;
  children?: string;
};

/** After signing in, go back where the guest was (a property with their dates), else My bookings. */
export const continueTo = (p: Next) => {
  if (p.next?.startsWith("/property/")) {
    const { next, ...stay } = p;
    router.replace({ pathname: "/property/[slug]", params: { slug: next.slice(10), ...stay } });
  } else router.replace("/trips");
};
