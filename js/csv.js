// 記録の CSV 書き出し（DOM に依存しない純粋関数）
import { SERVING_LABELS, PLACE_TYPE_LABELS, styleLabel } from './models.js';
import { TASTE_AXES, tasteLabels, flavorLabels } from './tasting.js';

export const CSV_HEADERS = [
  '日付', '銘柄', 'ブリュワー', 'スタイル', '度数(%)', '飲んだ／買った', 'お店', '提供形態', '容量(ml)', '価格(円)', '評価',
  ...TASTE_AXES.map((a) => `${a.label}(1-5)`),
  '味', '香り', 'メモ', '銘柄のメモ', '写真(枚)',
];

/**
 * 1セルを CSV の値にする。
 * 文字列が = + - @ で始まると表計算ソフトが数式として実行することがあるため、先頭に ' を付けて文字として扱わせる。
 */
export function csvCell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * 記録1件を1行にした CSV を作る（新しい順）。
 * Excel で文字化けしないよう先頭に BOM を付け、改行は CRLF にする。
 * @param {{ beers: object[], checkins: object[], styles?: object[], flavorTags?: Array<{id,label}> }} data
 */
export function checkinsToCsv({ beers, checkins, styles = [], flavorTags = [] }) {
  const byId = new Map(beers.map((b) => [b.id, b]));
  const tagLabels = Object.fromEntries(flavorTags.map((t) => [t.id, t.label]));
  const sorted = [...checkins].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (a.createdAt || '') < (b.createdAt || '') ? 1 : -1));
  const rows = sorted.map((c) => {
    const beer = byId.get(c.beerId) || {};
    const t = c.tasting || {};
    return [
      c.date,
      beer.name ?? '',
      beer.brewery ?? '',
      beer.id ? styleLabel(beer, styles) : '',
      beer.abv ?? null,
      PLACE_TYPE_LABELS[c.place?.type] || '',
      c.place?.name || '',
      c.serving ? SERVING_LABELS[c.serving] || c.serving : '',
      c.volumeMl ?? null,
      c.price ?? null,
      c.rating ?? null,
      ...TASTE_AXES.map((a) => t[a.key] ?? null),
      tasteLabels(t).join('、'),
      flavorLabels(t, tagLabels).join('、'),
      c.memo || '',
      beer.memo || '',
      (c.photoIds || []).length,
    ];
  });
  return '\uFEFF' + [CSV_HEADERS, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function csvFileName(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `hop-techo-records-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}.csv`;
}
