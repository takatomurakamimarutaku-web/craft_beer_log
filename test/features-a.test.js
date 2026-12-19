// 1.36.0 の追加機能：ブリュワー候補・前回と同じ内容・銘柄の統合・CSV
import { test } from 'node:test';
import assert from 'node:assert/strict';
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { openDB } from '../js/db.js';
import { createBeer, createCheckin, mergeBeerFields } from '../js/models.js';
import { brewerySuggestItems } from '../js/breweries.js';
import { suggest, mergeCandidates, looseNameKey } from '../js/search.js';
import { csvCell, checkinsToCsv, CSV_HEADERS, csvFileName } from '../js/csv.js';
import { repeatFields, repeatSummary } from '../js/views/checkin-form.js';

const DIRECTORY = [
  { id: 'a', name: '月と太陽BREWING', nameKana: 'つきとたいようぶるーいんぐ', nameEn: 'Moon & Sun Brewing', aliases: [], prefCode: '01', city: '札幌市中央区', status: 'active' },
  { id: 'b', name: 'ベアレン醸造所', nameKana: 'べあれんじょうぞうしょ', aliases: ['ベアレン'], prefCode: '03', city: '盛岡市', status: 'active' },
  { id: 'c', name: 'やめたブルワリー', nameKana: 'やめたぶるわりー', prefCode: '13', city: '港区', status: 'closed' },
];

test('ブリュワー候補：自分の入力が先、ブリュワー情報は県と市を添える', () => {
  const own = [{ value: 'ベアレン醸造所', key: 'ベアレン醸造所', count: 3 }];
  const items = brewerySuggestItems(own, DIRECTORY);
  assert.deepEqual(items.map((i) => i.label), ['ベアレン醸造所', '月と太陽BREWING']);
  assert.equal(items[0].sub, '3件');
  assert.equal(items[1].sub, '北海道 札幌市中央区');
});

test('ブリュワー候補：よみがな・英語名・別名でも見つかり、やめた所は出ない', () => {
  const items = brewerySuggestItems([], DIRECTORY);
  const find = (q) => suggest(items, q, (it) => it.key, 6).map((i) => i.value);
  assert.deepEqual(find('つきと'), ['月と太陽BREWING']);
  assert.deepEqual(find('moon'), ['月と太陽BREWING']);
  assert.deepEqual(find('ベアレン'), ['ベアレン醸造所']);
  assert.deepEqual(find('やめた'), []);
  assert.deepEqual(brewerySuggestItems(null, null), []);
});

test('前回と同じ内容：場所・提供形態・容量・価格だけ引き継ぐ', () => {
  const prev = createCheckin({ place: { type: 'bought', name: '酒屋A' }, serving: 'can', volumeMl: 350, price: 1200, rating: 5, memo: 'うまい' });
  const f = repeatFields(prev);
  assert.deepEqual(f, { place: { type: 'bought', name: '酒屋A' }, serving: 'can', volumeMl: 350, price: 1200 });
  assert.equal(repeatSummary(f), '缶・350ml・1,200円・酒屋A');
  const next = createCheckin(f);
  assert.equal(next.rating, null);
  assert.equal(next.memo, '');
});

test('前回と同じ内容：イベントでの記録は場所を引き継がない／引き継ぐものが無ければ空', () => {
  const f = repeatFields(createCheckin({ place: { type: 'drank', name: 'ビアフェス', eventId: 'ev1' }, serving: 'draft' }));
  assert.equal(f.place.name, '');
  assert.equal(f.place.eventId, undefined);
  assert.equal(repeatSummary(f), '樽生');
  assert.equal(repeatSummary(repeatFields(createCheckin())), '');
  assert.equal(repeatFields(null), null);
  assert.equal(repeatSummary(null), '');
});

test('統合の候補：空白・記号・長音の違いは同じ、含む名前は近い順', () => {
  assert.equal(looseNameKey('よなよな エール'), looseNameKey('ヨナヨナ・エール'));
  const me = createBeer({ name: 'よなよなエール' });
  const beers = [me, createBeer({ name: 'ヨナヨナ エール' }), createBeer({ name: 'よなよなエール 缶 350ml' }), createBeer({ name: '水曜日のネコ' }), createBeer({ name: 'よなよな' })];
  assert.deepEqual(mergeCandidates(me, beers).map((b) => b.name), ['ヨナヨナ エール', 'よなよな', 'よなよなエール 缶 350ml']);
  assert.deepEqual(mergeCandidates(createBeer({ name: '' }), beers), []);
});

test('mergeBeerFields：空欄だけ埋め、メモはつなぐ', () => {
  const into = createBeer({ name: 'A', brewery: '', styleId: null, abv: null, memo: 'メモ1', status: 'want' });
  const from = createBeer({ name: 'a', brewery: 'X醸造', styleId: 'ipa', abv: 6.5, memo: 'メモ2', status: 'tried' });
  const m = mergeBeerFields(into, from);
  assert.equal(m.id, into.id);
  assert.equal(m.name, 'A');
  assert.equal(m.brewery, 'X醸造');
  assert.equal(m.breweryKey, 'x醸造');
  assert.equal(m.styleId, 'ipa');
  assert.equal(m.abv, 6.5);
  assert.equal(m.memo, 'メモ1\nメモ2');
  assert.equal(m.status, 'tried');
  const keep = mergeBeerFields(createBeer({ name: 'A', brewery: 'Y', styleId: 'stout', abv: 0, memo: '同じ' }), { ...from, memo: '同じ' });
  assert.equal(keep.brewery, 'Y');
  assert.equal(keep.styleId, 'stout');
  assert.equal(keep.abv, 0);
  assert.equal(keep.memo, '同じ');
});

async function repo() {
  return openDB({ indexedDB: new IDBFactory(), name: 'merge-test' });
}

test('mergeBeers：記録を付け替え、元の銘柄を消し、元に戻せる', async () => {
  const db = await repo();
  const into = await db.saveBeer(createBeer({ name: 'よなよなエール', status: 'want' }));
  const from = await db.saveBeer(createBeer({ name: 'ヨナヨナ エール', brewery: 'ヤッホー', styleId: 'pale-ale', abv: 5.5 }));
  const c1 = await db.saveCheckin(createCheckin({ beerId: from.id, date: '2026-01-01', rating: 4 }));
  const c2 = await db.saveCheckin(createCheckin({ beerId: from.id, date: '2026-02-01' }));
  const r = await db.mergeBeers(from.id, into.id);
  assert.equal(r.moved, 2);
  assert.equal(await db.getBeer(from.id), undefined);
  const merged = await db.getBeer(into.id);
  assert.equal(merged.brewery, 'ヤッホー');
  assert.equal(merged.status, 'tried');
  const list = await db.listCheckinsByBeer(into.id);
  assert.deepEqual(list.map((c) => c.id).sort(), [c1.id, c2.id].sort());
  assert.ok(list.every((c) => c.incomplete === false));
  assert.equal((await db.listBeers()).length, 1);

  await db.restoreSnapshot(r.snapshot);
  assert.equal((await db.getBeer(into.id)).status, 'want');
  assert.equal((await db.getBeer(into.id)).brewery, '');
  assert.equal((await db.listCheckinsByBeer(from.id)).length, 2);
  assert.equal((await db.listCheckinsByBeer(into.id)).length, 0);
  db.close();
});

test('mergeBeers：同じ銘柄・存在しない銘柄は失敗し、何も変えない', async () => {
  const db = await repo();
  const a = await db.saveBeer(createBeer({ name: 'A' }));
  await assert.rejects(() => db.mergeBeers(a.id, a.id));
  await assert.rejects(() => db.mergeBeers('none', a.id));
  assert.equal((await db.listBeers()).length, 1);
  db.close();
});

test('csvCell：引用符・改行・数式の無害化', () => {
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(5.5), '5.5');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('彼は"うまい"と言った'), '"彼は""うまい""と言った"');
  assert.equal(csvCell('1行目\n2行目'), '"1行目\n2行目"');
  assert.equal(csvCell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(csvCell('+81'), "'+81");
  assert.equal(csvCell('@home'), "'@home");
});

test('checkinsToCsv：BOM・見出し・新しい順・ラベル', () => {
  const beer = createBeer({ name: 'インドの青鬼', brewery: 'ヤッホー', styleId: 'ipa', abv: 7 });
  const old = createCheckin({ beerId: beer.id, date: '2026-01-01', place: { type: 'bought', name: '酒屋' }, serving: 'can', volumeMl: 350, price: 300, rating: 4 });
  const recent = createCheckin({
    beerId: beer.id,
    date: '2026-03-01',
    serving: 'draft',
    memo: '苦い, でも好き',
    tasting: { bitter: 5, flavorTags: ['citrus'], flavorCustom: ['ぶどう'], tasteTags: ['bitter'] },
    photoIds: ['p1', 'p2'],
  });
  const csv = checkinsToCsv({ beers: [beer], checkins: [old, recent], styles: [{ id: 'ipa', name: 'IPA' }], flavorTags: [{ id: 'citrus', label: '柑橘' }] });
  assert.ok(csv.startsWith('\uFEFF'));
  const lines = csv.slice(1).trimEnd().split('\r\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], CSV_HEADERS.join(','));
  assert.equal(lines[1], '2026-03-01,インドの青鬼,ヤッホー,IPA,7,飲んだ,,樽生,,,,5,,,,,苦い,柑橘、ぶどう,"苦い, でも好き",,2');
  assert.equal(lines[2], '2026-01-01,インドの青鬼,ヤッホー,IPA,7,買った,酒屋,缶,350,300,4,,,,,,,,,,0');
  assert.equal(csvFileName(new Date(2026, 11, 19)), 'hop-techo-records-20261219.csv');
});
