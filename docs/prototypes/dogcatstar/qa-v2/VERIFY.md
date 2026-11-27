# 驗證報告 · dogcatstar-cart.html v2

> 日期：2026-11-27
> 目標檔：`docs/prototypes/dogcatstar/dogcatstar-cart.html`（與 Open Design 專案 `cart-opt-20261127` 的設計檔同步，md5 一致）
> 方法：本機 Chrome headless + CDP；WCAG 2.2 AA 對比以相對亮度公式實算；截圖 390×844（DPR 2）與 1280×900（DPR 2）。
> 合約：`docs/design-contract-dogcatstar-cart.md`

## 1. 自動化檢查（15/15）

| # | 檢查 | 結果 | 實測 |
|---|---|---|---|
| 1 | 390px 無橫向溢出 | ✅ | `docW = 390` |
| 2 | 固定條高度 ≤ body 底部預留 | ✅ | 65px ≤ 72px |
| 3 | 公告是可點連結 | ✅ | `A → #quote` |
| 4 | 公告跳到報價區 | ✅ | hash `#quote`，報價區進入視窗 |
| 5 | 數量變動重算總額 | ✅ | 2,574 → 2,973（mug 2→3） |
| 6 | 重算膠囊出現 | ✅ | `已重新報價` |
| 7 | 重算對 AT 宣告 | ✅ | `已重新報價：共 3 件，訂購總額 NT$2,973` |
| 8 | 膠囊 1.6s 後消失 | ✅ | hidden |
| 9 | 移除一項後焦點移動 | ✅ | 焦點到下一筆「移除陶瓷馬克杯」 |
| 10 | 空車隱藏固定條 | ✅ | `display:none` |
| 11 | 空車移除底部預留 | ✅ | `padding-bottom: 0` |
| 12 | 空車焦點到標題 | ✅ | `#emptyTitle` |
| 13 | 1280px 無溢出 | ✅ | `docW = 1280` |
| 14 | 桌面導覽置中 | ✅ | 偏移 0px（原 −18.8px） |
| 15 | `prefers-contrast: more` 全頁文字對比 | ✅ | 0 失敗（停用態「−」除外） |

Console error：0。

## 2. 對比度（WCAG 2.2 AA）

| 狀態 | 失敗組數 | 說明 |
|---|---|---|
| 改前 | 17 | 橙底白字 3 處、促銷紅 3.17、成功綠 3.12、灰字 3.13–4.48 |
| 改後（預設） | 4 + 1 | 4 組為已聲明的品牌例外（公告、CTA、角標、公告箭頭）；1 組為停用態（WCAG 豁免） |
| 改後（`prefers-contrast: more`） | 0 | 橙底文字切深棕 `#42362A`（5.67:1） |

品牌例外明細：白字 `#FFFFFF` on 橙 `#FF9E1B` = **2.07:1**，低於 AA 4.5。這是參照站原樣，依 brief 保留；若品牌方不接受，改成深棕字即全頁 AA（見最終回覆的 A/B 選項）。

## 3. 版面與狀態

| 項目 | 改前 | 改後 |
|---|---|---|
| 320–1440px 橫向溢出 | 0 | 0 |
| 可點元素 < 24×24 | 3（商品名連結） | 0 |
| 手機固定條遮擋 | 1px | 7px 淨空 |
| 空車固定條 | 顯示 NT$0、焦點掉到 body | 隱藏、焦點到空態標題 |
| 空車時公告報價連結 | 指向不存在的內容 | 整條公告隱藏（沒有報價就沒有期限） |
| 金額欄對齊 | 表頭右緣 523 / 小計 743 | 不變（單價右緣 523、數量中心 589、小計右緣 743） |
| 報價有效期位置 | 僅頂部公告 | 金額卡內、CTA 前（12:39 / 剩 28 分 + 2px 進度 + 到期規則） |

## 4. 狀態矩陣

| 狀態 | 入口 | 已驗證 |
|---|---|---|
| 滿車 | 預設 | ✅ |
| 數量變動（重新報價） | +/− | ✅ |
| 部分移除 | 移除 ×1 | ✅ |
| 空車 | 移除全部 | ✅ |
| 鍵盤 | Tab 第一下 = 跳至主要內容；第二下 = 公告；focus ring 可見 | ✅ |
| 減少動效 | `prefers-reduced-motion: reduce` → 動畫 0.01ms | ✅ |
| 增強對比 | `prefers-contrast: more` → 全頁 AA | ✅ |

## 5. 截圖

| 檔案 | 說明 |
|---|---|
| `before-desktop-1280.png` / `before-mobile-390.png` | 改前（舊原型輸出） |
| `desktop-1280-full.png` | 改後桌面全頁 |
| `desktop-1280-top.png` | 改後桌面首屏（2x） |
| `desktop-1280-contrast-mode.png` | 增強對比模式（橙底深棕字） |
| `mobile-390-top.png` | 手機首屏（固定條與內容淨空） |
| `mobile-390-quote.png` | 手機金額卡：報價有效區塊 |
| `mobile-390-requote.png` | 改數量後：`已重新報價` + 總額重算 |
| `mobile-390-empty.png` | 空車：無固定條、無公告、焦點在標題 |

## 6. 已知未處理（P2，需產品/品牌決定）

1. 「選擇優惠券」點下去是 toast「已自動套用最優惠券」——affordance 與行為不一致；要做真正的選擇器還是改成「已套用」狀態，需產品決定。
2. 平板 768–1023px 沒有導覽（只有 logo + 三個動作）；需要抽屜或底部工具列，屬 IA 決策。
3. 報價到期後的完整狀態（重新報價、價格變動提示）未畫；目前只有「到期後將以最新價格重新報價」的文案與預留樣式。
4. 商品名連結到 `#`（原型慣例）；正式串接時要換成 PDP URL。

## 7. 可重跑方式

```bash
CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
"$CHROME" --headless=new --no-sandbox --hide-scrollbars \
  --user-data-dir=/tmp/chrome-qa --window-size=390,844 \
  --screenshot=/tmp/cart-390.png \
  "file://$PWD/docs/prototypes/dogcatstar/dogcatstar-cart.html"
```

對比度/狀態/焦點檢查用 Chrome DevTools Protocol 的 `Runtime.evaluate` 與 `Emulation.setEmulatedMedia`（`prefers-contrast` / `prefers-reduced-motion`）；本輪腳本未入庫，避免把測試工具混進設計交付。
