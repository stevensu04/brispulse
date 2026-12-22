import logo from "../assets/logo.webp";

/** The dolphin and the name. The picture is decorative: the name beside it says it all. */
export function Brand({ href, label }: { href: string; label?: string }) {
  return (
    <a className="brand" href={href} aria-label={label}>
      <img className="brand-logo" src={logo} alt="" width={40} height={40} />
      BrisPulse
    </a>
  );
}
