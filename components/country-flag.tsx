import type { RegionCode } from "@/lib/i18n";

export default function CountryFlag({ country }: { country: RegionCode }) {
  return (
    <svg className="country-flag" viewBox="0 0 24 16" aria-hidden="true" focusable="false">
      {country === "do" ? (
        <>
          <rect width="24" height="16" fill="#fff" />
          <path d="M0 0h10.4v6.4H0zM13.6 9.6H24V16H13.6z" fill="#002d62" />
          <path d="M13.6 0H24v6.4H13.6zM0 9.6h10.4V16H0z" fill="#ce1126" />
          <circle cx="12" cy="8" r="1.1" fill="#00763d" />
        </>
      ) : country === "ht" ? (
        <>
          <rect width="24" height="8" fill="#00209f" />
          <rect y="8" width="24" height="8" fill="#d21034" />
          <rect x="9" y="5" width="6" height="6" rx="1" fill="#fff" />
          <path d="M10 6h4v4h-4z" fill="#008751" />
        </>
      ) : (
        <>
          <rect width="24" height="16" fill="#fff" />
          <path d="M0 .615h24M0 3.077h24M0 5.538h24M0 8h24M0 10.462h24M0 12.923h24M0 15.385h24" stroke="#b22234" strokeWidth="1.231" />
          <rect width="10.4" height="8.615" fill="#3c3b6e" />
          <path d="M1.7 1.6h8M3.2 3.4h5M1.7 5.2h8M3.2 7h5" stroke="#fff" strokeWidth=".9" strokeLinecap="round" strokeDasharray="0 2.3" />
        </>
      )}
      <rect x=".25" y=".25" width="23.5" height="15.5" rx="1.5" fill="none" stroke="rgba(0,0,0,.16)" strokeWidth=".5" />
    </svg>
  );
}
