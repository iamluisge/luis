import { preload } from "react-dom";
import Storefront from "@/components/storefront";

export default function Home() {
  // Los productos se empiezan a bajar con la página, sin esperar a que arranque la tienda.
  preload("/api/store-catalog", { as: "fetch", crossOrigin: "anonymous" });
  return <Storefront />;
}
