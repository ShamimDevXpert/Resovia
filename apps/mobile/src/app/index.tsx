import { Redirect } from "expo-router";
import { SECTION_PATH } from "../lib/sections";
import { useSession } from "../lib/session";

/** Start where the person's work is: their role's home section. */
export default function Index() {
  const { status, sections } = useSession();
  if (status === "signedOut") return <Redirect href="/sign-in" />;
  const home = sections[0];
  return <Redirect href={(home ? SECTION_PATH[home] : "/more") as never} />;
}
