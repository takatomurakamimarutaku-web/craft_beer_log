// 設定・バックアップ（#/settings）
import { h, formatBytes, confirmDialog, showToast } from '../ui.js';
import { createBackupBlob, backupFileName, parseBackup, BackupError, backupReminder, backupReminderText } from '../backup.js';
import { errorText } from '../errors.js';
import { checkinsToCsv, csvFileName } from '../csv.js';
import { APP_VERSION } from '../version.js';
import { currentInstallState } from '../install.js';
import { showInstallGuide } from './welcome.js';

export async function render({ app, outlet }) {
  const [counts, lastBackupAt, estimate, persisted, cacheName, checkins, changelog, beers, knowledge] = await Promise.all([
    app.db.counts(),
    app.db.getMeta('lastBackupAt'),
    navigator.storage?.estimate ? navigator.storage.estimate().catch(() => null) : null,
    navigator.storage?.persisted ? navigator.storage.persisted().catch(() => null) : null,
    currentCacheName(),
    app.db.listCheckins(),
    fetch('data/changelog.json').then((r) => (r.ok ? r.json() : []), () => []),
    // CSV 用。iOS は共有をタップ直後に呼ぶ必要があるため、先に読み込んでおく
    app.db.listBeers(),
    app.loadKnowledge().catch(() => ({ flavorTags: [] })),
  ]);

  const row = (label, value) => h('div', { class: 'kv' }, h('span', { class: 'muted', text: label }), h('span', { text: value }));

  const usage = h(
    'section',
    { class: 'panel' },
    h('h3', { class: 'section-title', text: 'データ' }),
    row('銘柄', `${counts.beers}件`),
    row('記録', `${counts.checkins}件`),
    row('写真', `${counts.photos}枚`),
    counts.breweryNotes ? row('ブリュワーのメモ', `${counts.breweryNotes}件`) : null,
    row('使用容量', estimate ? `${formatBytes(estimate.usage)}${estimate.quota ? ` / 上限の目安 ${formatBytes(estimate.quota)}` : ''}` : '取得できません'),
    row('データの永続化', persisted === null ? 'この環境では未対応' : persisted ? '有効' : '未許可（ブラウザが容量不足時に削除する可能性があります）'),
  );

  const remind = backupReminder({ lastBackupAt, checkins });
  const exportBtn = h('button', { type: 'button', class: 'btn btn-primary btn-block', text: 'バックアップを作成', onclick: () => doExport() });
  const backup = h(
    'section',
    { class: 'panel' },
    h('h3', { class: 'section-title', text: 'バックアップ' }),
    row('最終バックアップ', lastBackupAt ? new Date(lastBackupAt).toLocaleString('ja-JP') : 'まだありません'),
    remind ? h('p', { class: 'field-hint warn', role: 'status', text: backupReminderText(remind) }) : null,
    h('p', { class: 'field-hint', text: '写真を含む全データを1つのファイル（JSON）に書き出します。iPhoneでは共有メニューから「ファイルに保存」を選んでください。' }),
    exportBtn,
  );

  const csvBtn = h('button', { type: 'button', class: 'btn btn-block', text: 'CSVで書き出す', disabled: !checkins.length, onclick: () => doCsv() });
  const csv = h(
    'section',
    { class: 'panel' },
    h('h3', { class: 'section-title', text: '表計算ソフト用の書き出し' }),
    h('p', {
      class: 'field-hint',
      text: checkins.length
        ? `記録${checkins.length}件を、1件1行のCSVファイルに書き出します（Excel・Numbers・Googleスプレッドシートで開けます）。写真は含みません。復元には使えないので、バックアップは上のボタンで作成してください。`
        : '記録があると、1件1行のCSVファイルに書き出せます。',
    }),
    csvBtn,
  );

  let mode = 'merge';
  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', class: 'visually-hidden', id: 'import-file', onchange: () => doImport() });
  const modeRadios = h(
    'div',
    { class: 'radio-list', role: 'radiogroup' },
    [
      ['merge', '既存のデータに追加', '同じIDのデータは追加しません（重複しません）'],
      ['replace', '置き換え', '現在のデータをすべて削除してから読み込みます'],
    ].map(([value, label, note]) =>
      h(
        'label',
        { class: 'radio' },
        h('input', { type: 'radio', name: 'import-mode', value, checked: value === mode, onchange: () => (mode = value) }),
        h('span', {}, h('strong', { text: label }), h('span', { class: 'small muted block', text: note })),
      ),
    ),
  );
  const restore = h(
    'section',
    { class: 'panel' },
    h('h3', { class: 'section-title', text: '復元' }),
    modeRadios,
    fileInput,
    h('label', { class: 'btn btn-block', for: 'import-file', text: 'バックアップファイルを選ぶ' }),
  );

  const install = currentInstallState();
  const latest = Array.isArray(changelog) ? changelog[0] : null;
  const about = h(
    'section',
    { class: 'panel' },
    h('h3', { class: 'section-title', text: 'このアプリについて' }),
    row('バージョン', `${APP_VERSION}${cacheName ? `（${cacheName.replace('craft-beer-log-', '')}）` : ''}`),
    row('起動方法', install === 'installed' ? 'ホーム画面のアプリ' : 'ブラウザ'),
    install === 'ios-browser'
      ? h('p', { class: 'field-hint warn' }, 'Safari で開いています。記録はホーム画面のアプリとは別に保存されます。', h('button', { type: 'button', class: 'link', text: '追加の手順', onclick: () => showInstallGuide() }))
      : null,
    h('p', { class: 'field-hint', text: 'データはこの端末のブラウザ内にのみ保存され、外部へ送信されません。' }),
    h('p', { class: 'field-hint', text: 'ブリュワーの地図を開いたときだけ、地図の画像を国土地理院から読み込みます。そのとき、表示している範囲と通信元のIPアドレスが国土地理院のサーバーに伝わります。現在地は「現在地」ボタンを押したときだけ使い、保存・送信しません。' }),
    latest
      ? h(
          'details',
          { class: 'changelog' },
          h('summary', { text: `更新内容（${latest.version}）` }),
          changelog.slice(0, 5).map((v) =>
            h('div', { class: 'changelog-entry' }, h('strong', { text: `${v.version}（${v.date.replaceAll('-', '/')}）` }), h('ul', { class: 'plain-list small' }, v.items.map((t) => h('li', { text: t })))),
          ),
        )
      : null,
  );

  outlet.replaceChildren(usage, backup, csv, restore, about);

  /** ファイルを共有シート（無ければダウンロード）で渡す。利用者が共有を取り消したら false */
  async function deliverFile(blob, name, type) {
    const file = new File([blob], name, { type });
    // iOS のホーム画面アプリではダウンロードリンクが使いにくいため、共有シートを優先する
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: name });
        return true;
      } catch (e) {
        if (e.name === 'AbortError') return false;
        console.warn(e);
      }
    }
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
  }

  async function doCsv() {
    csvBtn.disabled = true;
    try {
      const text = checkinsToCsv({ beers, checkins, styles: app.styles, flavorTags: knowledge.flavorTags || [] });
      const blob = new Blob([text], { type: 'text/csv' });
      const ok = await deliverFile(blob, csvFileName(), 'text/csv');
      showToast(ok ? `CSVを書き出しました（記録${checkins.length}件）` : 'CSVの書き出しを中止しました');
    } catch (e) {
      console.error(e);
      showToast(errorText(e, 'CSVを書き出し'), { duration: 8000 });
    } finally {
      csvBtn.disabled = false;
    }
  }

  async function doExport() {
    exportBtn.disabled = true;
    exportBtn.textContent = '作成中…';
    try {
      const data = await app.db.dumpAll();
      const blob = await createBackupBlob(data);
      const name = backupFileName();
      if (!(await deliverFile(blob, name, 'application/json'))) {
        showToast('バックアップを中止しました');
        return;
      }
      await app.db.setMeta('lastBackupAt', new Date().toISOString());
      showToast(`バックアップを作成しました（${formatBytes(blob.size)}）`);
      app.refresh();
    } catch (e) {
      console.error(e);
      showToast(errorText(e, 'バックアップを作成'), { duration: 8000 });
    } finally {
      exportBtn.disabled = false;
      exportBtn.textContent = 'バックアップを作成';
    }
  }

  async function doImport() {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) return;
    let data;
    try {
      data = parseBackup(await file.text());
    } catch (e) {
      const msg = e instanceof BackupError ? e.message : errorText(e, 'ファイルを読み込み');
      await confirmDialog({ title: '読み込めませんでした', message: msg, buttons: [{ label: 'OK', value: true, variant: 'primary' }] });
      return;
    }
    const summary = `銘柄${data.beers.length}件・記録${data.checkins.length}件・写真${data.photos.length}枚${data.breweryNotes.length ? `・ブリュワーのメモ${data.breweryNotes.length}件` : ''}${data.exportedAt ? `（${new Date(data.exportedAt).toLocaleString('ja-JP')} 作成）` : ''}`;
    const ok = await confirmDialog(
      mode === 'replace'
        ? {
            title: '現在のデータを置き換えますか？',
            message: `現在の銘柄${counts.beers}件・記録${counts.checkins}件・写真${counts.photos}枚はすべて削除され、${summary}に置き換わります。元に戻せません。`,
            buttons: [
              { label: 'キャンセル', value: false },
              { label: '置き換える', value: true, variant: 'danger' },
            ],
          }
        : {
            title: 'データを追加しますか？',
            message: `${summary}を既存のデータに追加します。同じIDのデータは追加しません。`,
            buttons: [
              { label: 'キャンセル', value: false },
              { label: '追加する', value: true, variant: 'primary' },
            ],
          },
    );
    if (!ok) return;
    try {
      const r = await app.db.importData(data, mode);
      await app.migrateStyles(); // 古いバックアップの暫定スタイルを現在の一覧に合わせる
      const skipped = Object.values(r.skipped).reduce((a, b) => a + b, 0);
      showToast(`読み込みました：銘柄${r.added.beers}件・記録${r.added.checkins}件・写真${r.added.photos}枚${skipped ? `（重複${skipped}件はスキップ）` : ''}`, { duration: 6000 });
      app.refresh();
    } catch (e) {
      console.error(e);
      showToast(errorText(e, 'データを読み込み'), { duration: 8000 });
    }
  }
}

async function currentCacheName() {
  try {
    const keys = await caches.keys();
    return keys.find((k) => k.startsWith('craft-beer-log-')) || null;
  } catch {
    return null;
  }
}
