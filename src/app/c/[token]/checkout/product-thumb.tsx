'use client';

/**
 * 商品缩略图的唯一呈现：有图显示 1:1 图片，无图或破图退回品类色块。
 *
 * 三处共用（下单页明细、购物车行、收据行），所以放在 checkout 目录而不是各页
 * 各抄一份 `<img>` + fallback。图片是装饰性的：旁边永远有商品名，容器标
 * `aria-hidden`，`alt` 留空，读屏不会重复念一遍商品名。
 *
 * 破图处理只能在客户端：`onError` 把失败的 URL 记下来，URL 变化时自动复位
 * （另一个商品的图不会继承上一次的失败状态）。
 */

import { useState } from 'react';

export interface ProductThumbProps {
  imageUrl: string | null;
  /** 无图/破图时色块里的短文字（品类；订单快照没有品类时用名称首字）。 */
  label: string;
  /** 尺寸与栅格位置由调用方给；容器固定 1:1。 */
  className?: string;
}

export function ProductThumb({
  imageUrl,
  label,
  className = '',
}: ProductThumbProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const showImage = imageUrl !== null && failedUrl !== imageUrl;
  // 与原型一致：有品类时是 11px 的短标签；只剩名称首字时放大到 15px。
  const shortLabel = Array.from(label).length <= 1;

  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center overflow-hidden border border-brown-ink/[0.06] bg-tile ${className}`}
    >
      {showImage ? (
        <img
          src={imageUrl}
          alt=""
          referrerPolicy="no-referrer"
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrl(imageUrl)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span
          className={
            shortLabel
              ? 'text-base font-semibold text-brown-ink'
              : 'text-label tracking-[0.08em] text-brown-ink'
          }
        >
          {label}
        </span>
      )}
    </span>
  );
}
