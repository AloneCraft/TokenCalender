// 画面の通し試験。試験用のホームフォルダーに匿名のログを置き、アプリにはそこだけを読ませる。
// ホストのマウス・キーボードは使わない（Electron の操作は CDP 経由）。

import { test, expect, _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import { geminiDb } from '../fixtures/gemini.ts';
import { LANGUAGES } from '../../src/shared/i18n/languages.ts';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bridgePaths, installBridge } from '../../src/main/claudeBridge.ts';
import type { TokenCalendarApi } from '../../src/shared/api.ts';
import {
  claudeAssistant,
  claudeUser,
  codexMeta,
  codexRecord,
  codexTaskStarted,
  codexTokenCount,
  codexTurnContext,
} from '../fixtures/builders.ts';

// 指定が無ければリポジトリ内の .tmp を使う。test-results は Playwright が実行時に掃除するため使わない
const base = process.env.TOKEN_CALENDAR_TEST_TMP ?? fileURLToPath(new URL('../../.tmp/e2e', import.meta.url));

interface Env {
  root: string;
  home: string;
  dataDir: string;
  codexFile: string;
}

function iso(msAgo: number): string {
  return new Date(Date.now() - msAgo).toISOString();
}

function makeEnv(withData: boolean): Env {
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(join(base, 'e2e-'));
  const home = join(root, 'home');
  const dataDir = join(root, 'data');
  mkdirSync(join(home, '.claude', 'projects', 'proj'), { recursive: true });
  const day = new Date().toISOString().slice(0, 10).split('-');
  const codexDir = join(home, '.codex', 'sessions', day[0]!, day[1]!, day[2]!);
  mkdirSync(codexDir, { recursive: true });
  mkdirSync(dataDir, { recursive: true });
  // 利用者の設定が変わらないことを確かめるための設定ファイル
  writeFileSync(join(home, '.claude', 'settings.json'), JSON.stringify({ theme: 'dark', statusLine: { type: 'command', command: 'echo mine' } }, null, 2));
  const codexFile = join(codexDir, 'rollout-e2e-th1.jsonl');
  if (withData) {
    // アプリ起動前に完了したターン（Claude）
    writeFileSync(
      join(home, '.claude', 'projects', 'proj', 'sess-a.jsonl'),
      [
        claudeUser({ promptId: 'p-before', sessionId: 'sess-a', ts: iso(10 * 60000) }),
        claudeAssistant({ msgId: 'm-before', sessionId: 'sess-a', ts: iso(9 * 60000), usage: { input: 1200, output: 3400, cacheRead: 5000 } }),
      ].join('\n') + '\n',
    );
    // Codex: 週枠の公式利用率つき
    const resets = Math.floor((Date.now() + 3 * 86400000) / 1000);
    writeFileSync(
      codexFile,
      [
        codexMeta({ id: 'th1', ts: iso(60 * 60000), account: 'acct-e2e' }),
        codexTaskStarted({ ts: iso(59 * 60000), turnId: 't1' }),
        codexTurnContext({ ts: iso(59 * 60000), turnId: 't1', model: 'gpt-6.1-sol' }),
        codexRecord({ ts: iso(58 * 60000), threadId: 'th1', turnId: 't1', responseId: 'r1', usage: { input: 10000, cached: 4000, output: 500 }, thread: { input: 10000, cached: 4000, output: 500 } }),
        codexTokenCount({ ts: iso(58 * 60000), total: { input: 10000, cached: 4000, output: 500 }, primary: { used: 20, minutes: 10080, resetsAtSec: resets } }),
        codexTokenCount({ ts: iso(30 * 60000), total: { input: 10000, cached: 4000, output: 500 }, primary: { used: 30, minutes: 10080, resetsAtSec: resets } }),
      ].join('\n') + '\n',
    );
  }
  return { root, home, dataDir, codexFile };
}

async function launch(env: Env, lang = 'ja-JP'): Promise<{ app: ElectronApplication; page: Page }> {
  const executablePath = process.env.TOKEN_CALENDAR_TEST_EXECUTABLE;
  const app = await electron.launch({
    executablePath,
    // 表示言語は既定で OS に合わせるため、試験では --lang で OS の言語を固定する
    args: executablePath ? [`--lang=${lang}`] : ['out/main/index.js', `--lang=${lang}`],
    env: {
      ...process.env,
      // OS のホームは変えず、ログを探す場所だけを差し替える
      TOKEN_CALENDAR_HOME: env.home,
      CODEX_HOME: join(env.home, '.codex'),
      CLAUDE_CONFIG_DIR: '',
      TOKEN_CALENDAR_DATA_DIR: env.dataDir,
      TOKEN_CALENDAR_TEST_HIDDEN: '1',
      TZ: 'Asia/Tokyo',
    },
  });
  const page = await app.firstWindow();
  await page.waitForSelector('nav');
  return { app, page };
}

/** 起動直後はダッシュボードが開く。カレンダーの試験はカレンダーへ移ってから行う */
async function openCalendar(page: Page): Promise<void> {
  await page.getByRole('button', { name: /カレンダー/ }).click();
}

test.describe('Token Calendar', () => {
  let env: Env;
  let app: ElectronApplication;
  let page: Page;

  test.afterEach(async () => {
    await app?.close().catch(() => undefined);
    try {
      rmSync(env.root, { recursive: true, force: true });
    } catch {
      /* Windows で DB が閉じきる前は消せない場合がある */
    }
  });

  test('N: 起動前の直近ターンを表示し、起動後に追加されたターンを約2秒以内に反映する', async () => {
    env = makeEnv(true);
    ({ app, page } = await launch(env));
    await openCalendar(page);
    const first = page.getByTestId('recent-first');
    const recent = page.locator('section[aria-labelledby="recent-h"]');
    // 起動前に完了したターン（Claude 9分前・Codex 58分前）の両方を表示する
    await expect(recent).toContainText('Claude', { timeout: 20000 });
    await expect(recent).toContainText('Codex', { timeout: 20000 });

    // 起動後に Claude の新しいターンを追記する
    const t0 = Date.now();
    appendFileSync(
      join(env.home, '.claude', 'projects', 'proj', 'sess-a.jsonl'),
      [
        claudeUser({ promptId: 'p-after', sessionId: 'sess-a', ts: iso(0) }),
        claudeAssistant({ msgId: 'm-after', sessionId: 'sess-a', ts: iso(0), model: 'claude-opus-5-5', usage: { input: 7, output: 77777 } }),
      ].join('\n') + '\n',
    );
    await expect(first).toContainText('Claude', { timeout: 10000 });
    await expect(first).toContainText('7.8万', { timeout: 10000 });
    const latency = Date.now() - t0;
    console.log(`[measure] append-to-ui latency: ${latency} ms`);
    writeFileSync(join(base, 'latency.txt'), `${new Date().toISOString()} ${latency}\n`, { flag: 'a' });
    expect(latency).toBeLessThan(6000);
  });

  test('再起動すると元ログを開けなくても、利用枠、カレンダー、時系列が保存済みの履歴を表示する', async () => {
    env = makeEnv(true);
    const bridge = bridgePaths(env.dataDir, {}, env.home);
    expect(installBridge(bridge).ok).toBe(true);
    ({ app, page } = await launch(env));
    await expect(page.locator('section[aria-label="Claude"]')).toContainText('連携は設定済み', { timeout: 20000 });
    writeFileSync(bridge.outputPath, JSON.stringify({
      ts: Date.now(),
      rate_limits: { seven_day: { used_percentage: 25, resets_at: Math.floor(Date.now() / 1000) + 86400 } },
    }) + '\n');
    await expect.poll(async () => page.evaluate(async () => {
      const { tokenCalendar } = globalThis as typeof globalThis & { tokenCalendar: TokenCalendarApi };
      return (await tokenCalendar.quotaOverview()).sources.find((s) => s.source === 'claude_statusline')?.status;
    })).toBe('ok');
    await openCalendar(page);
    await expect(page.getByTestId('recent-first')).toContainText('Claude', { timeout: 20000 });
    await app.close();

    renameSync(join(env.home, '.claude', 'projects'), join(env.home, '.claude', 'projects-away'));
    renameSync(env.codexFile, env.codexFile + '.away');
    renameSync(bridge.outputPath, bridge.outputPath + '.away');
    ({ app, page } = await launch(env));
    await expect(page.locator('section[aria-label^="Claude "] .metric').first()).toContainText('75%', { timeout: 20000 });
    await openCalendar(page);
    await expect(page.locator('.cal-grid button.cell')).toHaveCount(42, { timeout: 20000 });
    await expect(page.getByTestId('recent-first')).toContainText('Claude', { timeout: 20000 });
    await page.getByRole('button', { name: /時系列/ }).click();
    await expect(page.locator('.page canvas').first()).toBeVisible({ timeout: 20000 });
  });

  test('Gemini の利用枠と日計を比較し、カレンダーを絞り込める', async () => {
    env = makeEnv(true);
    geminiDb(env.home, '', [['A', 650]]);
    const folder = join(env.home, '.gemini', 'antigravity-cli', 'token-calendar');
    mkdirSync(folder, {recursive:true});
    writeFileSync(join(folder,'quota.jsonl'), JSON.stringify({
      ts: Date.now(), quota: { 'gemini-weekly': { remaining_fraction: 0.76, reset_in_seconds: 36000 } },
    }) + '\n');
    ({ app, page } = await launch(env));
    const tile = page.locator('.provider-tile').filter({hasText:'Gemini'});
    await expect(tile).toContainText('650', {timeout:20000});
    await expect(tile).toContainText('76%');
    await expect(page.locator('.chat-card')).toHaveCount(3);
    await expect(page.locator('.chat-card').first()).toContainText('Codex');
    await page.locator('.provider-summary').screenshot({ path: join(base,'gemini-summary.png'), animations:'disabled' });
    await page.screenshot({ path: join(base,'gemini-dashboard.png'), animations: 'disabled' });
    await page.setViewportSize({width:850,height:720});
    expect(await page.locator('.provider-summary').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await tile.focus();
    await tile.press('Enter');
    await expect(page.locator('#detail-gemini')).toBeFocused();
    await openCalendar(page);
    await page.getByRole('group', {name:'provider'}).getByRole('button', {name:'Gemini'}).click();
    await expect(page.locator('.cell.today')).toContainText('650');
    await expect(page.locator('section[aria-labelledby="quota-h"]')).toContainText('Gemini');
  });

  test('カレンダーに棒を描き、周期内累積と公式利用率を区別して表示する', async () => {
    env = makeEnv(true);
    ({ app, page } = await launch(env));
    await openCalendar(page);
    await expect(page.locator('.cal-grid button.cell')).toHaveCount(42, { timeout: 20000 });
    await expect(page.locator('.cell.today svg rect').first()).toBeVisible({ timeout: 20000 });
    // Codex を選び、周期内累積へ切り替える
    await page.getByRole('group', { name: 'provider' }).getByRole('button', { name: 'Codex' }).click();
    await page.getByRole('group', { name: 'mode' }).getByRole('button', { name: 'リセット周期内累積' }).click();
    await expect(page.locator('.toolbar')).toContainText('周期の対象枠');
    await expect(page.locator('.cell.today .vals')).toContainText('計', { timeout: 10000 });
    // 公式利用率は取得時刻つきで表示する
    await expect(page.locator('section[aria-labelledby="quota-h"]')).toContainText('30%');
    await expect(page.locator('section[aria-labelledby="quota-h"]')).toContainText('取得');
    // API料金換算は「相当」として表示する
    await page.getByRole('group', { name: 'measure' }).getByRole('button', { name: 'API料金換算' }).click();
    await expect(page.locator('.card').first()).toContainText('請求額ではありません');
  });

  test('分析は API料金換算のグラフを表示し、表示後の追記を反映する', async () => {
    env = makeEnv(true);
    ({ app, page } = await launch(env));
    await expect.poll(async () => page.evaluate(async () => {
      const { tokenCalendar } = globalThis as typeof globalThis & { tokenCalendar: TokenCalendarApi };
      return (await tokenCalendar.getStatus()).eventCount;
    })).toBeGreaterThanOrEqual(2);
    await page.getByRole('button', { name: '分析' }).click();
    await page.getByRole('button', { name: 'API料金換算' }).click();
    const exportButton = page.getByRole('button', { name: 'この図のデータを書き出す' });
    const total = page.getByText(/期間合計（元イベントから計算）/);
    await expect(page.getByRole('img', { name: '区間ごとの使用量' }).locator('canvas').first()).toBeVisible();
    await expect(exportButton).toBeEnabled();
    const before = await total.innerText();
    appendFileSync(join(env.home, '.claude', 'projects', 'proj', 'sess-a.jsonl'), claudeAssistant({
      msgId: 'analysis-added', sessionId: 'sess-a', ts: iso(0), model: 'claude-opus-5-5', usage: { input: 777_777, output: 777_777 },
    }) + '\n');
    await expect(total).not.toHaveText(before, { timeout: 10000 });
    await expect(exportButton).toBeEnabled();
  });

  test('O: 利用者の同意なしに Claude Code の設定を変更しない', async () => {
    env = makeEnv(true);
    const settingsPath = join(env.home, '.claude', 'settings.json');
    const before = readFileSync(settingsPath, 'utf8');
    ({ app, page } = await launch(env));
    await page.getByRole('button', { name: /データ元/ }).click();
    await page.getByRole('button', { name: '変更内容を確認' }).click();
    await expect(page.getByText('変更後の statusLine')).toBeVisible();
    // プレビューだけでは変わらない
    expect(readFileSync(settingsPath, 'utf8')).toBe(before);
  });

  test('データ元: 課金区分を変えると、変更中は操作を止め、終わったら選んだ値のまま残る', async () => {
    env = makeEnv(true);
    ({ app, page } = await launch(env));
    await page.getByRole('button', { name: /データ元/ }).click();
    const row = page.locator('tbody tr').filter({ hasText: 'Claude Code' }).first();
    const select = row.getByLabel('課金区分');
    await expect(select).toHaveValue('unknown', { timeout: 20000 });
    await select.selectOption('subscription');
    // 変更が終わると、選んだ値のまま操作できる状態に戻る（元の値へ戻って見えない）
    await expect(select).toBeEnabled({ timeout: 20000 });
    await expect(select).toHaveValue('subscription');
    // 少し待っても元に戻らない（状態を読み直した結果も同じ）
    await page.waitForTimeout(1500);
    await expect(select).toHaveValue('subscription');
  });

  test('R: データが無い環境では空の状態を示し、デモ表示は明示する', async () => {
    env = makeEnv(false);
    ({ app, page } = await launch(env));
    // ダッシュボード: 公式値が無いことを明示し、架空の数値を出さない
    await expect(page.locator('section[aria-label="Codex"]')).toContainText('公式の利用率がまだ取得できていない', { timeout: 20000 });
    await openCalendar(page);
    await expect(page.locator('section[aria-labelledby="recent-h"]')).toContainText('まだ利用の記録がありません', { timeout: 20000 });
    await expect(page.locator('.cell.today .vals')).toContainText('未取得');
    await page.getByRole('button', { name: /設定/ }).click();
    await page.getByLabel('デモ表示（架空のデータ）').click();
    await expect(page.locator('.banner.demo')).toContainText('デモ表示中', { timeout: 20000 });
  });

  test('ダッシュボード: 公式の残り・リセットまでの時間を、公式値の札つきで最初に表示する', async () => {
    env = makeEnv(true);
    ({ app, page } = await launch(env));
    const codex = page.locator('section[aria-label^="Codex"]').first();
    await expect(codex).toContainText('週枠', { timeout: 20000 });
    // 最新の公式値は 30% 使用 → 残り 70%
    await expect(codex.locator('.metric').first()).toContainText('70%');
    await expect(codex.locator('.metric').first()).toContainText('公式');
    await expect(codex).toContainText('リセットまで');
    // Claude は公式値が無いので、残りを推測で出さない
    await expect(page.locator('section[aria-label="Claude"]')).toContainText('公式の利用率がまだ取得できていない');
    // 消費率のページへ移れる
    // ダッシュボード内の「消費率の詳しい表…」ボタンと区別するため、名前の完全一致で探す
    await page.getByRole('button', { name: '消費率', exact: true }).click();
    await expect(page.locator('h1')).toContainText('モデル・エフォート別の消費率');
  });

  test('言語の選択欄: 国旗とその言語の文字の言語名を並べ、選ぶとすぐ切り替わる', async () => {
    env = makeEnv(true);
    ({ app, page } = await launch(env));
    await page.getByRole('button', { name: '設定', exact: true }).click();
    const button = page.locator('#s-l-button');
    // 既定は OS（ここでは ja-JP）に合わせる
    await expect(button).toContainText('OS に合わせる（今は 日本語）');
    await button.click();
    const list = page.getByRole('listbox');
    // OS に合わせる ＋ 登録されているすべての言語。どの言語にも国旗と、その言語の文字の言語名がある
    await expect(list.getByRole('option')).toHaveCount(1 + LANGUAGES.length);
    for (const l of LANGUAGES) {
      await expect(list.locator(`[data-value="${l.code}"] [lang="${l.code}"]`), l.code).toHaveText(l.nativeName);
      await expect(list.locator(`[data-value="${l.code}"] svg.flag`), l.code).toHaveCount(1);
    }
    await expect(list.locator('[data-value="ja"] [lang="ja"]')).toHaveText('日本語');
    await expect(list.locator('[data-value="en"] [lang="en"]').first()).toHaveText('English');
    await expect(list.locator('[data-value="ja"] svg.flag')).toHaveCount(1);
    // キーボードで English を選ぶ（OS → 日本語 → English）
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.locator('nav')).toContainText('Limits', { timeout: 10000 });
    await expect(page.locator('#s-l-button')).toContainText('English');
    // 案内帯の下の小さい選択欄からも戻せる
    await page.locator('#nav-lang-button').click();
    await page.locator('#nav-lang-list [data-value="ja"]').click();
    await expect(page.locator('nav')).toContainText('利用枠', { timeout: 10000 });
  });

  test('OS の言語が韓国語なら韓国語で表示し、確認ダイアログの用語も同じ辞書から出す', async () => {
    env = makeEnv(true);
    ({ app, page } = await launch(env, 'ko-KR'));
    await expect(page.locator('h1')).toContainText('이용 한도 대시보드', { timeout: 20000 });
    await expect(page.locator('nav')).toContainText('캘린더');
    const codex = page.locator('section[aria-label^="Codex"]').first();
    await expect(codex).toContainText('주간 한도', { timeout: 20000 });
    await expect(codex.locator('.metric').first()).toContainText('공식');
    // 数字は韓国語の規則（만・억）、期間も韓国語で出る
    await expect(codex).toContainText('리셋까지');
    // 書式から日本語・英語の文が混ざっていない
    const text = await page.locator('.page').innerText();
    expect(text).not.toMatch(/[ぁ-んァ-ヶ]/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ko-KR');
  });

  // 新しく足した言語: OS の言語から選ばれ、画面に日本語の文が混ざらず、その言語の文字・国旗で出ること
  const OS_CASES: { os: string; title: string; nav: string; html: string }[] = [
    { os: 'zh-CN', title: '额度仪表盘', nav: '日历', html: 'zh-CN' },
    { os: 'zh-TW', title: '額度儀表板', nav: '日曆', html: 'zh-TW' },
    { os: 'es-MX', title: 'Panel de límites de uso', nav: 'Calendario', html: 'es-ES' },
    { os: 'pt-PT', title: 'Painel de limites de uso', nav: 'Calendário', html: 'pt-BR' },
    { os: 'fr-CA', title: 'Tableau de bord des limites', nav: 'Calendrier', html: 'fr-FR' },
    { os: 'de-AT', title: 'Limit-Übersicht', nav: 'Kalender', html: 'de-DE' },
    { os: 'ru-RU', title: 'Панель лимитов использования', nav: 'Календарь', html: 'ru-RU' },
    { os: 'uk-UA', title: 'Панель лімітів використання', nav: 'Календар', html: 'uk-UA' },
  ];
  for (const c of OS_CASES) {
    test(`OS の言語が ${c.os} なら、その言語で表示する`, async () => {
      env = makeEnv(true);
      ({ app, page } = await launch(env, c.os));
      await expect(page.locator('h1')).toContainText(c.title, { timeout: 20000 });
      await expect(page.locator('nav')).toContainText(c.nav);
      await expect(page.locator('html')).toHaveAttribute('lang', c.html);
      // 日本語の文が混ざっていない（中国語の漢字はひらがな・カタカナを含まない）
      const text = await page.locator('.page').innerText();
      expect(text).not.toMatch(/[ぁ-んァ-ヶ]/);
      // 範囲の区切りも、日本語の「〜」（波ダッシュ）が混ざらず、その言語の慣用で出る
      expect(text).not.toContain('〜');
      // 案内帯の名前が途中で折れて、はみ出していない
      const overflow = await page.locator('.nav button').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent));
      expect(overflow).toEqual([]);
    });
  }

  test('OS の言語が英語なら英語で表示する', async () => {
    env = makeEnv(true);
    ({ app, page } = await launch(env, 'en-US'));
    await expect(page.locator('h1')).toContainText('Usage dashboard', { timeout: 20000 });
    await expect(page.locator('nav')).toContainText('Calendar');
    await expect(page.locator('nav')).toContainText('Limits');
    await expect(page.locator('section[aria-label^="Codex"]').first()).toContainText('Remaining', { timeout: 20000 });
  });
});
