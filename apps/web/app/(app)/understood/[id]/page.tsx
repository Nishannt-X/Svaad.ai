import { Understood } from "@/components/session/understood";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Understood id={id} />;
}
