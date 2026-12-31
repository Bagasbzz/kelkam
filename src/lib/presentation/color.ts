/** Utilitas warna bersama renderer desain (kontras dihitung sendiri, warna dari AI tidak dipercaya mentah). */

/** Hasil dihitung sekali per warna: keterbacaan diperiksa di banyak titik setiap kali slide dirender. */
function remember<T>(compute: (key: string) => T) {
  const known = new Map<string, T>();
  return (key: string) => {
    let value = known.get(key);
    if (value === undefined) {
      if (known.size > 20_000) known.clear();
      known.set(key, value = compute(key));
    }
    return value;
  };
}

const rgb = remember((hex) => { const n = parseInt(hex, 16); return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255] as const; });
const channel = (value: number) => value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

export const luminance = remember((hex) => {
  const [r, g, b] = rgb(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
});

export function contrast(a: string, b: string) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

export function mix(a: string, b: string, amount: number) {
  const x = rgb(a), y = rgb(b);
  const part = (i: number) => Math.round((x[i] + (y[i] - x[i]) * amount) * 255);
  return ((part(0) << 16) | (part(1) << 8) | part(2)).toString(16).padStart(6, "0").toUpperCase();
}

/** Warna teks yang terbaca di atas `fill`: `preferred` bila kontras cukup, selain itu putih atau hampir hitam. */
export const readableOn = (fill: string, preferred: string) => contrast(preferred, fill) >= 4.5 ? preferred : contrast("FFFFFF", fill) >= contrast("151515", fill) ? "FFFFFF" : "151515";
