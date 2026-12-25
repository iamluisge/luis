import AdminProducts from "@/components/admin-products";
import Link from "next/link";

export default function AdminProductsPage() {
  return (
    <AdminProducts
      signInLink={
        <Link className="inventory-secondary-button" href="/?account=login">
          Ir a iniciar sesión
        </Link>
      }
    />
  );
}
