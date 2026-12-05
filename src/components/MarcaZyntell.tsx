/* Marca de Zyntell reconstruida en el mundo del rotulista:
   roredel de esmalte azul, filete de oro y rayo de lámina con sombra roja.
   Conserva el símbolo original; reemplaza el degradado azul-morado.        */
export default function MarcaZyntell({
  size = 40,
  className = "",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={className}
      role="img"
      aria-label="Zyntell"
    >
      <circle cx="32" cy="32" r="30" fill="#123b6b" />
      <circle
        cx="32"
        cy="32"
        r="30"
        fill="none"
        stroke="#e4b62c"
        strokeWidth="3.5"
      />
      <path
        d="M36.5 12 L20 35.5 h9.5 L26 52 l17.5-24 h-10.2 z"
        fill="#c4392b"
        transform="translate(2.1,2.1)"
      />
      <path
        d="M36.5 12 L20 35.5 h9.5 L26 52 l17.5-24 h-10.2 z"
        fill="#f2ece0"
      />
    </svg>
  );
}
