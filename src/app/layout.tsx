import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

/**
 * 全站根布局：只负责 <html>、语言、默认 metadata 与全局样式。
 * 店铺外壳（公告条 / header / footer）不在这里，而在 `_components/store-shell`：
 * 同一套外壳要在「默认」与「单据」两种密度之间切换，由页面显式选择。
 */
export const metadata: Metadata = {
  title: 'SHEPHERD',
  description: 'SHEPHERD 商店',
};

/** 与 globals.css 的 --color-brand-orange 同源（v3 <meta name="theme-color">）。 */
export const viewport: Viewport = {
  themeColor: '#FF9E1B',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-Hant">
      <body>{children}</body>
    </html>
  );
}
