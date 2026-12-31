// 銘柄の編集（#/beer/:id/edit）と飲みたい銘柄の追加（#/wishlist/new）
import { h, field, attachSuggest, showErrors, showToast, confirmDialog } from '../ui.js';
import { createBeer } from '../models.js';
import { validateBeer } from '../validate.js';
import { normalize, mergeCandidates } from '../search.js';
import { beerFields } from './beer-fields.js';
import { errorText } from '../errors.js';

export async function render({ app, outlet, params }) {
  const editing = Boolean(params.id);
  const [beers, breweries, directory] = await Promise.all([
    app.db.listBeers(),
    app.db.listDistinctValues('brewery'),
    app.loadBreweries().then((d) => d.list, () => []),
  ]);
  const beer = editing ? beers.find((b) => b.id === params.id) : createBeer({ status: 'want' });
  if (!beer) {
    outlet.replaceChildren(h('p', { class: 'empty', text: 'この銘柄は見つかりませんでした。' }));
    return;
  }

  const form = h('form', { class: 'form', novalidate: true, onsubmit: (e) => (e.preventDefault(), save()) });
  const name = h('input', { id: 'e-name', type: 'text', value: beer.name, placeholder: '銘柄名' });
  const fields = beerFields({ beer, styles: app.styles, breweries, directory, withMemo: true, idPrefix: 'e' });
  const nameField = field('銘柄名（必須）', name, { name: 'name' });
  form.append(
    h('section', { class: 'form-section' }, editing ? null : h('p', { class: 'field-hint', text: '飲みたいリストに追加します。分かる項目だけ入力してください。' }), nameField, fields.el),
    h('div', { class: 'form-footer' }, h('button', { type: 'submit', class: 'btn btn-primary btn-block', text: editing ? '保存する' : '飲みたいリストに追加' })),
  );
  outlet.replaceChildren(...[form, editing ? mergeSection() : null].filter(Boolean));

  if (!editing) {
    // 既に登録済みの銘柄を候補に出す
    attachSuggest(name, {
      items: () =>
        beers.map((b) => ({ label: b.name, sub: [b.brewery, b.status === 'want' ? '飲みたい' : '飲んだ'].filter(Boolean).join(' · '), key: b.nameKey, value: b.id })),
      onSelect: (it) => app.navigate(`#/beer/${encodeURIComponent(it.value)}`),
    });
  }

  /** 表記ゆれなどで別々に登録した銘柄を、この銘柄にまとめる */
  function mergeSection() {
    const others = beers.filter((b) => b.id !== beer.id);
    if (!others.length) return null;
    const sub = (b) => [b.brewery, b.status === 'want' ? '飲みたい' : '飲んだ'].filter(Boolean).join(' · ');
    const candidates = mergeCandidates(beer, others);
    const pick = h('input', { id: 'e-merge', type: 'text', placeholder: 'まとめる銘柄の名前', enterkeyhint: 'search' });
    const sec = h(
      'section',
      { class: 'form-section merge-section' },
      h('h3', { class: 'section-title', text: '別の銘柄をまとめる' }),
      h('p', { class: 'field-hint', text: `同じビールを別の名前で登録してしまったときに使います。選んだ銘柄の記録を「${beer.name}」に移し、選んだ銘柄は削除します。` }),
      candidates.length
        ? h(
            'div',
            { class: 'merge-candidates' },
            h('p', { class: 'field-label', text: '名前が似ている銘柄' }),
            ...candidates.map((b) =>
              h('button', { type: 'button', class: 'btn btn-block merge-candidate', onclick: () => merge(b) }, h('strong', { text: b.name }), sub(b) ? h('span', { class: 'muted small', text: sub(b) }) : null),
            ),
          )
        : null,
      field('銘柄を探す', pick, { name: 'merge' }),
    );
    attachSuggest(pick, {
      limit: 8,
      items: () => others.map((b) => ({ label: b.name, sub: sub(b), key: b.nameKey, value: b.id })),
      onSelect: (it) => {
        pick.value = '';
        merge(others.find((b) => b.id === it.value));
      },
    });
    return sec;
  }

  async function merge(from) {
    if (!from || saving) return;
    const n = await app.db.countRelated(from.id);
    const ok = await confirmDialog({
      title: `「${from.name}」を「${beer.name}」にまとめますか？`,
      message: `「${from.name}」の記録${n.checkins}件を「${beer.name}」に移し、「${from.name}」は削除します。「${beer.name}」で空いている項目（ブリュワー・スタイル・度数・メモ）は「${from.name}」の内容で埋めます。この画面で保存していない変更は反映されません。`,
      buttons: [
        { label: 'キャンセル', value: false },
        { label: 'まとめる', value: true, variant: 'primary' },
      ],
    });
    if (!ok) return;
    saving = true;
    try {
      const r = await app.db.mergeBeers(from.id, beer.id);
      app.goBack(`#/beer/${encodeURIComponent(beer.id)}`);
      showToast(`「${from.name}」をまとめました（記録${r.moved}件を移動）`, {
        actionLabel: '元に戻す',
        duration: 10000,
        onAction: async () => {
          await app.db.restoreSnapshot(r.snapshot);
          app.refresh();
        },
      });
    } catch (e) {
      console.error(e);
      showToast(errorText(e, '銘柄の統合'), { duration: 8000 });
      saving = false;
    }
  }

  let saving = false;
  async function save() {
    if (saving) return;
    const r = validateBeer({ name: name.value, ...fields.read(), status: beer.status });
    if (!showErrors(form, r.errors)) return;
    const key = normalize(r.value.name);
    const dup = beers.find((b) => b.id !== beer.id && b.nameKey === key);
    if (dup) {
      const ok = await confirmDialog({
        title: `「${dup.name}」は登録済みです`,
        message: '同じ名前の銘柄を別に登録しますか？',
        buttons: [
          { label: 'キャンセル', value: false },
          { label: '登録する', value: true, variant: 'primary' },
        ],
      });
      if (!ok) return;
    }
    saving = true;
    try {
      const saved = await app.db.saveBeer({ ...beer, ...r.value });
      showToast(editing ? '保存しました' : '飲みたいリストに追加しました');
      // 編集前の画面（銘柄詳細・飲みたいリスト）へ戻る。同じ画面が履歴に重ならないようにするため
      app.goBack(editing ? `#/beer/${encodeURIComponent(saved.id)}` : '#/wishlist');
    } catch (e) {
      console.error(e);
      showToast(errorText(e, '保存'), { duration: 8000 });
      saving = false;
    }
  }
}
