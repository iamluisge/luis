const drawings = {
  truck: "M2.5 6.5h11v10h-11ZM13.5 10h4l4 3.6v2.9h-8M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17.5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
  cash: "M2.5 6.5h19v11h-19ZM12 14.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6ZM5.8 9.5v0M18.2 14.5v0",
  bank: "M3 9.5 12 4l9 5.5ZM5.5 10v7M10 10v7M14 10v7M18.5 10v7M3 20h18",
  invoice: "M6 3h12v18l-3-2-3 2-3-2-3 2ZM9 8h6M9 12h6",
  map: "M12 21s7-6.2 7-11.3A7 7 0 0 0 5 9.7C5 14.8 12 21 12 21ZM12 12.3a2.6 2.6 0 1 0 0-5.2 2.6 2.6 0 0 0 0 5.2Z",
  back: "M9 5 4 10l5 5M4 10h10a6 6 0 0 1 0 12h-3",
  failed: "M12 21.5a9.5 9.5 0 1 0 0-19 9.5 9.5 0 0 0 0 19ZM8.5 8.5l7 7M15.5 8.5l-7 7",
  box: "M12 3l8 4.5v9L12 21l-8-4.5v-9ZM4 7.5l8 4.5 8-4.5M12 12v9",
} as const;

/** Los dibujos de los botones de «Mis entregas». */
export default function TripIcon({ name }: { name: keyof typeof drawings }) {
  return <svg className="trip-icon" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={drawings[name]} /></svg>;
}
