import AdminPrepare from "@/components/admin-prepare";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <AdminPrepare id={(await params).id} />;
}
