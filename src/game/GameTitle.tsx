export function GameTitle() {
  return (
    <h1 id="title" className="wordmark">
      <span>Santa</span>{" "}<span>Claws</span>
      <svg viewBox="0 0 300 30" aria-hidden="true">
        <path d="M0 15 116 14 127 15 116 16Z M300 15 184 14 173 15 184 16Z" />
        <path d="M150 0Q151 14 164 15Q151 16 150 30Q149 16 136 15Q149 14 150 0" />
        <path d="m130 11 3 4-3 4-3-4zm40 0 3 4-3 4-3-4z" />
      </svg>
    </h1>
  );
}
