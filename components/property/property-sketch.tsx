export type SketchGeometry = { points: [number, number][]; label?: string };

export interface PropertySketchProps {
  geometry?: unknown;
  className?: string;
}

function isPointTuple(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    typeof value[0] === "number" &&
    typeof value[1] === "number"
  );
}

function normalizeGeometry(value: unknown): SketchGeometry | null {
  if (!value) return null;
  if (Array.isArray(value) && value.every(isPointTuple)) {
    return { points: value as [number, number][] };
  }
  if (typeof value === "object" && value !== null) {
    const obj = value as { points?: unknown; coordinates?: unknown };
    if (Array.isArray(obj.points) && obj.points.every(isPointTuple)) {
      return { points: obj.points as [number, number][] };
    }
    if (Array.isArray(obj.coordinates) && obj.coordinates.every(isPointTuple)) {
      return { points: obj.coordinates as [number, number][] };
    }
  }
  return null;
}

/**
 * Property sketch: renders a real cadastral polygon if the property record
 * carries one (map_polygon). If the geometry is missing or malformed, renders
 * a restrained decorative placeholder that clearly does not claim to be survey
 * geometry.
 */
export function PropertySketch({ geometry, className }: PropertySketchProps) {
  const real = normalizeGeometry(geometry);

  if (real && real.points.length >= 3) {
    const xs = real.points.map((p) => p[0]);
    const ys = real.points.map((p) => p[1]);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const w = maxX - minX || 1;
    const h = maxY - minY || 1;
    const padding = 6;
    const projected = real.points
      .map(([x, y]) => {
        const px = padding + ((x - minX) / w) * (100 - padding * 2);
        const py = padding + ((y - minY) / h) * (100 - padding * 2);
        return `${px.toFixed(2)},${py.toFixed(2)}`;
      })
      .join(" ");
    return (
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="xMidYMid meet"
        className={className ?? "h-20 w-full"}
        style={{ color: "var(--grid-line)" }}
        aria-hidden
      >
        <defs>
          <pattern id="psk-grid" width="10" height="10" patternUnits="userSpaceOnUse">
            <path d="M 10 0 L 0 0 0 10" fill="none" stroke="currentColor" strokeWidth="0.3" />
          </pattern>
        </defs>
        <rect width="100" height="100" fill="url(#psk-grid)" />
        <polygon
          points={projected}
          fill="currentColor"
          fillOpacity="0.10"
          stroke="currentColor"
          strokeWidth="0.8"
          strokeLinejoin="round"
          className="text-accent"
        />
        {/* Cardinal direction marks */}
        <line x1="0" y1="50" x2="100" y2="50" stroke="currentColor" strokeWidth="0.2" />
        <line x1="50" y1="0" x2="50" y2="100" stroke="currentColor" strokeWidth="0.2" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="xMidYMid meet"
      className={className ?? "h-20 w-full"}
      style={{ color: "var(--grid-line)" }}
      aria-hidden
    >
      <defs>
        <pattern id="psk-grid-fb" width="10" height="10" patternUnits="userSpaceOnUse">
          <path d="M 10 0 L 0 0 0 10" fill="none" stroke="currentColor" strokeWidth="0.3" />
        </pattern>
      </defs>
      <rect width="100" height="100" fill="url(#psk-grid-fb)" />
      {/* Decorative placeholder polygon */}
      <polygon
        points="20,20 78,18 82,62 60,82 22,78"
        fill="currentColor"
        fillOpacity="0.08"
        stroke="currentColor"
        strokeWidth="0.6"
        strokeDasharray="2 2"
        className="text-subtle"
      />
      <line x1="0" y1="50" x2="100" y2="50" stroke="currentColor" strokeWidth="0.2" />
      <line x1="50" y1="0" x2="50" y2="100" stroke="currentColor" strokeWidth="0.2" />
    </svg>
  );
}
