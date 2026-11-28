/**
 * Path data for LogoTraceLoader.
 *
 * The B-Auth mark only exists as a PNG (public/icons/logo-mark.png), so its "B" curves cannot be extracted cleanly.
 * Until the mark's SVG is available, the loader traces the padlock at its centre, which is simple geometry and drawn
 * exactly. To use the full mark: paste its viewBox, one clean outline for TRACE_PATH and the filled shapes for
 * FILL_PATHS (transforms flattened, holes kept as compound paths with even-odd fill).
 */
export const LOGO_VIEW_BOX = "0 0 64 64";

/** One continuous route: shackle up and over, then around the body. */
export const TRACE_PATH =
  "M19 30 V21 A13 13 0 0 1 45 21 V30 H50 A4 4 0 0 1 54 34 V54 A4 4 0 0 1 50 58 H14 A4 4 0 0 1 10 54 V34 A4 4 0 0 1 14 30 Z";

/** The filled padlock: shackle ring, then the body with its keyhole cut out (even-odd). */
export const FILL_PATHS = [
  "M17 30 V21 A15 15 0 0 1 47 21 V30 H42 V21 A10 10 0 0 0 22 21 V30 Z",
  "M14 30 H50 A4 4 0 0 1 54 34 V54 A4 4 0 0 1 50 58 H14 A4 4 0 0 1 10 54 V34 A4 4 0 0 1 14 30 Z " +
    "M32 37 A4.5 4.5 0 0 0 29.5 45.2 L28.5 51 H35.5 L34.5 45.2 A4.5 4.5 0 0 0 32 37 Z",
] as const;
