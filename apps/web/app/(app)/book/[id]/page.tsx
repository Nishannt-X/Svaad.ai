import { BookReader } from "@/components/book/reader";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <BookReader id={id} />;
}
