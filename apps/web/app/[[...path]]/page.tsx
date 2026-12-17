import { KitchenApp } from "@/components/kitchen-app";
export default async function Page({
  params,
}: {
  params: Promise<{ path?: string[] }>;
}) {
  const { path = [] } = await params;
  return <KitchenApp path={path} />;
}
