/** Facebook "f" logo (lucide no longer ships brand icons). Sized like lucide icons. */
export default function Facebook({ size = 16, color = 'currentColor', ...rest }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={color} aria-hidden="true" {...rest}>
      <path d="M13.5 21v-7.5h2.53l.38-2.94H13.5V8.69c0-.85.24-1.43 1.46-1.43h1.56V4.63A20.9 20.9 0 0 0 14.25 4.5c-2.25 0-3.79 1.37-3.79 3.9v2.16H7.92v2.94h2.54V21h3.04z" />
    </svg>
  );
}
