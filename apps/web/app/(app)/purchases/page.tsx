import { redirect } from "next/navigation";

export default function Page() {
  redirect("/shelf?tab=bought");
}
