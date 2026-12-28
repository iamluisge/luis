import type { OrderStatus } from "@/lib/orders";

const paths: Record<OrderStatus, string> = {
  reserved: "M7 4h10v16l-5-4-5 4z",
  payment_review: "M3 7h18v10H3zM3 11h18M7 14.5h3",
  payment_rejected: "M12 3l9.5 17h-19zM12 10v4M12 17v.1",
  confirmed: "M4 12.5l5 5L20 6.5",
  collecting: "M4 5h2l2.5 10h9L20 8H7M9.5 19v.1M16.5 19v.1",
  preparing: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 9v6M12 9v6M16 9v6",
  packed: "M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8",
  shipped: "M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19v.1M17 19v.1",
  received: "M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11zM9.5 10l2 2 3.5-3.5",
  delivered: "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
  voided: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM6.5 6.5l11 11",
  cancelled: "M6 6l12 12M18 6L6 18",
  expired: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4.5l3 2",
};

export default function StatusIcon({ status }: { status: OrderStatus }) {
  return <i aria-hidden="true"><svg viewBox="0 0 24 24"><path d={paths[status]} /></svg></i>;
}
