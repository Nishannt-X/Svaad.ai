import { Auth } from "@/components/spaces";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ signup?: string }>;
}) {
  return (
    <Auth onboard={false} initialSignup={(await searchParams).signup === "1"} />
  );
}
