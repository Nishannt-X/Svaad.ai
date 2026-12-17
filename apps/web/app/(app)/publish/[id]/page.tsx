import { Publish } from "@/components/book/publish";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Publish id={id} />;
}
