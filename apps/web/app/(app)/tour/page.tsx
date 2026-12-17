import { redirect } from "next/navigation";

export default function Page() {
  redirect("/kitchen?tour=1");
}
