/**
 * Coordinates typed or pasted by a person, in the usual spellings:
 *
 *   46.7546, 7.6296            decimal degrees, latitude first
 *   46,7546 7,6296             with decimal commas
 *   -33.86 151.21              south and west as negative numbers
 *   46.75460 N · 007.62960 E   the app's own format (paste from the screen)
 *   N 46.7546 E 7.6296         letters before the numbers
 *   46°45'16.6"N 7°37'46.6"E   degrees, minutes, seconds (or 46° 45.277' N)
 *
 * The letters decide which is latitude; without letters the first number
 * is, unless only the second one can be (then they are swapped).
 */
export type ParsedCoords = { lat: number; lon: number; swapped: boolean };

type Part = { value: number; hemi: string | null };

function hemiSign(value: number, hemi: string | null): number {
  return hemi === "S" || hemi === "W" ? -Math.abs(value) : value;
}

function parts(input: string): Part[] | string {
  let s = input
    .toUpperCase()
    .replace(/[′’‘`´]/g, "'")
    .replace(/[″“”]|''/g, '"')
    .replace(/º/g, "°")
    .replace(/[·;|/]/g, " ")
    .trim();
  if (!s) return "Enter coordinates, e.g. 46.7546, 7.6296.";

  // degrees (minutes (seconds)) with symbols
  if (/[°'"]/.test(s)) {
    const re = /([NSEW])?\s*(-?\d+(?:[.,]\d+)?)\s*°\s*(?:(\d+(?:[.,]\d+)?)\s*'\s*)?(?:(\d+(?:[.,]\d+)?)\s*"\s*)?([NSEW])?/g;
    const out: Part[] = [];
    for (const m of s.matchAll(re)) {
      const n = (x: string | undefined) => (x ? Number(x.replace(",", ".")) : 0);
      const deg = n(m[2]);
      const min = n(m[3]);
      const sec = n(m[4]);
      if (min >= 60 || sec >= 60) return "Minutes and seconds must be below 60.";
      const abs = Math.abs(deg) + min / 60 + sec / 3600;
      out.push({ value: deg < 0 ? -abs : abs, hemi: m[1] ?? m[5] ?? null });
    }
    return out;
  }

  // decimal commas: "46,7546 7,6296" (two numbers, each with a comma, apart by spaces)
  if (/^-?\d+,\d+\s+[NSEW]?\s*-?\d+,\d+\s*[NSEW]?$|^[NSEW]?\s*-?\d+,\d+\s*[NSEW]?\s+[NSEW]?\s*-?\d+,\d+\s*[NSEW]?$/.test(s)) {
    s = s.replace(/(\d),(\d)/g, "$1.$2");
  }
  s = s.replace(/,/g, " ");
  // letters before the numbers ("N 46.7 E 7.6") or after them ("46.7 N 7.6 E")
  const before = /^[NSEW]/.test(s);
  const re = before ? /([NSEW])\s*(-?\d+(?:\.\d+)?)/g : /(-?\d+(?:\.\d+)?)\s*°?\s*([NSEW])?/g;
  const out: Part[] = [];
  for (const m of s.matchAll(re)) {
    out.push(before ? { value: Number(m[2]), hemi: m[1]! } : { value: Number(m[1]), hemi: m[2] ?? null });
  }
  const leftover = s.replace(re, "").replace(/[\s°]/g, "");
  if (leftover) return `"${input.trim()}" doesn't look like coordinates.`;
  return out;
}

export function parseCoords(input: string): ParsedCoords | { error: string } {
  const p = parts(input);
  if (typeof p === "string") return { error: p };
  if (p.length !== 2) return { error: "Enter two numbers: latitude and longitude." };
  const [a, b] = p as [Part, Part];
  const isLat = (x: Part) => x.hemi === "N" || x.hemi === "S";
  const isLon = (x: Part) => x.hemi === "E" || x.hemi === "W";
  if ((isLat(a) && isLat(b)) || (isLon(a) && isLon(b))) return { error: "One latitude (N/S) and one longitude (E/W), please." };
  let lat: Part;
  let lon: Part;
  let swapped = false;
  if (isLon(a) || isLat(b)) {
    [lat, lon] = [b, a];
  } else if (!a.hemi && !b.hemi && Math.abs(a.value) > 90 && Math.abs(b.value) <= 90) {
    [lat, lon] = [b, a];
    swapped = true;
  } else {
    [lat, lon] = [a, b];
  }
  const la = hemiSign(lat.value, lat.hemi);
  const lo = hemiSign(lon.value, lon.hemi);
  if (!Number.isFinite(la) || !Number.isFinite(lo)) return { error: "Those numbers can't be read." };
  if (Math.abs(la) > 90) return { error: "The latitude must be between -90 and 90." };
  if (Math.abs(lo) > 180) return { error: "The longitude must be between -180 and 180." };
  return { lat: la, lon: lo, swapped };
}
