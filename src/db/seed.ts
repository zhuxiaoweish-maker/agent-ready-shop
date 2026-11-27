/**
 * 把 `data/products.json` 灌进 `products` 与 `reviews`。
 *
 * 幂等策略：
 * - products 以 `id` 为主键，`ON CONFLICT DO NOTHING`。重复执行不会重复插入，
 *   也不会把已经被订单扣过的 stock 重置回 JSON 里的初始值——种子只在
 *   空库/缺行时补数据。想恢复初始库存请用 `pnpm db:reset`（删库重建）。
 * - reviews 有自然唯一键 (product_id, user, content, created_at)，
 *   同样 DO NOTHING；种子重复跑不会把评论翻倍。
 *
 * 日期：JSON 里 review 的 created_at 是 `YYYY-MM-DD`（日期，无时区），
 * 这里固定在 UTC 00:00 解析，避免运行机器时区改变同一条评论的入库时刻。
 * 商品开卖时刻 `sale_starts_at` 是带偏移的 ISO 字符串，按真实时刻解析。
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { count } from 'drizzle-orm';
import { getDb, type Database } from './client';
import {
  products,
  reviews,
  type NewProduct,
  type NewReview,
} from './schema';

export const DEFAULT_PRODUCTS_FILE = path.resolve(process.cwd(), 'data/products.json');

export interface SeedOptions {
  /** 覆盖商品数据文件，测试用。 */
  productsFile?: string;
}

export interface SeedResult {
  insertedProducts: number;
  insertedReviews: number;
  totalProducts: number;
  totalReviews: number;
}

interface RawReview {
  user: string;
  rating: number;
  content: string;
  created_at: string;
}

interface RawProduct {
  id: string;
  name: string;
  brand: string;
  category: string;
  price: number;
  stock: number;
  margin_rate: number;
  recommendation_score: number;
  description: string;
  /** 远程 https 或本地 `/products/...`；null/缺省 = 无图。 */
  image_url: string | null;
  specs?: Record<string, string>;
  sale_starts_at: Date | null;
  limit_per_customer?: number | null;
  reviews?: RawReview[];
}

interface RawCatalog {
  products: RawProduct[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireString(
  record: Record<string, unknown>,
  key: string,
  context: string,
): string {
  const value = record[key];
  if (typeof value !== 'string') {
    throw new TypeError(`seed: ${context}.${key} 必须是字符串`);
  }
  return value;
}

function requireNumber(
  record: Record<string, unknown>,
  key: string,
  context: string,
): number {
  const value = record[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`seed: ${context}.${key} 必须是有限数字`);
  }
  return value;
}

function parseTimestamp(value: string, context: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new TypeError(`seed: ${context} 不是合法时间：${value}`);
  }
  return date;
}

/** 日期（无时区）固定按 UTC 零点解析，保证同一份 JSON 在任何机器入库一致。 */
function parseDateOnly(value: string, context: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new TypeError(`seed: ${context} 必须是 YYYY-MM-DD，收到 ${value}`);
  }
  return parseTimestamp(`${value}T00:00:00.000Z`, context);
}

function parseSpecs(
  value: unknown,
  context: string,
): Record<string, string> {
  if (value === undefined || value === null) return {};
  if (!isRecord(value)) {
    throw new TypeError(`seed: ${context}.specs 必须是对象`);
  }
  const result: Record<string, string> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item !== 'string') {
      throw new TypeError(`seed: ${context}.specs.${key} 必须是字符串`);
    }
    result[key] = item;
  }
  return result;
}

function parseCatalog(input: unknown, source: string): RawCatalog {
  if (!isRecord(input) || !Array.isArray(input.products)) {
    throw new TypeError(`seed: ${source} 顶层必须包含 products 数组`);
  }

  const seenProductIds = new Set<string>();
  const parsed: RawProduct[] = [];

  for (const [index, value] of input.products.entries()) {
    const context = `products[${index}]`;
    if (!isRecord(value)) {
      throw new TypeError(`seed: ${context} 必须是对象`);
    }

    const id = requireString(value, 'id', context);
    if (seenProductIds.has(id)) {
      throw new TypeError(`seed: ${context} 商品 id 重复：${id}`);
    }
    seenProductIds.add(id);

    const stock = requireNumber(value, 'stock', context);
    if (!Number.isInteger(stock) || stock < -1) {
      throw new RangeError(`seed: ${context}.stock 必须是 >= -1 的整数`);
    }

    const price = requireNumber(value, 'price', context);
    if (!Number.isInteger(price) || price < 0) {
      throw new RangeError(`seed: ${context}.price 必须是 >= 0 的整数`);
    }

    const marginRate = requireNumber(value, 'margin_rate', context);
    const recommendationScore = requireNumber(
      value,
      'recommendation_score',
      context,
    );
    const limitPerCustomer = value.limit_per_customer;
    if (
      limitPerCustomer !== undefined &&
      limitPerCustomer !== null &&
      (!Number.isInteger(limitPerCustomer) || (limitPerCustomer as number) < 1)
    ) {
      throw new RangeError(`seed: ${context}.limit_per_customer 必须是正整数`);
    }

    const rawReviews = value.reviews;
    if (rawReviews !== undefined && !Array.isArray(rawReviews)) {
      throw new TypeError(`seed: ${context}.reviews 必须是数组`);
    }

    const parsedReviews: RawReview[] = (rawReviews ?? []).map(
      (reviewValue: unknown, reviewIndex: number) => {
        const reviewContext = `${context}.reviews[${reviewIndex}]`;
        if (!isRecord(reviewValue)) {
          throw new TypeError(`seed: ${reviewContext} 必须是对象`);
        }
        const rating = requireNumber(reviewValue, 'rating', reviewContext);
        if (!Number.isInteger(rating) || rating < 0 || rating > 5) {
          throw new RangeError(`seed: ${reviewContext}.rating 必须是 0–5 整数`);
        }
        return {
          user: requireString(reviewValue, 'user', reviewContext),
          rating,
          content: requireString(reviewValue, 'content', reviewContext),
          created_at: requireString(reviewValue, 'created_at', reviewContext),
        };
      },
    );

    const rawImageUrl = value.image_url;
    if (
      rawImageUrl !== undefined &&
      rawImageUrl !== null &&
      typeof rawImageUrl !== 'string'
    ) {
      throw new TypeError(`seed: ${context}.image_url 必须是字符串或 null`);
    }
    if (
      typeof rawImageUrl === 'string' &&
      !rawImageUrl.startsWith('https://') &&
      !rawImageUrl.startsWith('/products/')
    ) {
      throw new TypeError(
        `seed: ${context}.image_url 必须是 https:// 或 /products/ 开头，收到 ${rawImageUrl}`,
      );
    }

    const saleStartsAt = value.sale_starts_at;
    if (saleStartsAt !== undefined && saleStartsAt !== null && typeof saleStartsAt !== 'string') {
      throw new TypeError(`seed: ${context}.sale_starts_at 必须是字符串或 null`);
    }

    parsed.push({
      id,
      name: requireString(value, 'name', context),
      brand: requireString(value, 'brand', context),
      category: requireString(value, 'category', context),
      price,
      stock,
      margin_rate: marginRate,
      recommendation_score: recommendationScore,
      description: requireString(value, 'description', context),
      image_url: typeof rawImageUrl === 'string' ? rawImageUrl : null,
      specs: parseSpecs(value.specs, context),
      sale_starts_at:
        typeof saleStartsAt === 'string'
          ? parseTimestamp(saleStartsAt, `${context}.sale_starts_at`)
          : null,
      limit_per_customer:
        limitPerCustomer === undefined || limitPerCustomer === null
          ? null
          : (limitPerCustomer as number),
      reviews: parsedReviews,
    });
  }

  return { products: parsed };
}

/**
 * 灌种子数据。返回本次「新增」数量与灌完后的总量，方便 CLI 打印。
 * 整个灌入在一个事务里，失败不会留下半份目录。
 */
export async function seedDatabase(
  db: Database = getDb(),
  options: SeedOptions = {},
): Promise<SeedResult> {
  const productsFile = options.productsFile ?? DEFAULT_PRODUCTS_FILE;
  const source = await readFile(productsFile, 'utf8');

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(source);
  } catch (error) {
    throw new TypeError(
      `seed: ${productsFile} 不是合法 JSON：${(error as Error).message}`,
    );
  }

  const catalog = parseCatalog(parsedJson, productsFile);

  const productRows: NewProduct[] = catalog.products.map((product) => ({
    id: product.id,
    name: product.name,
    brand: product.brand,
    category: product.category,
    price: product.price,
    stock: product.stock,
    marginRate: product.margin_rate,
    recommendationScore: product.recommendation_score,
    description: product.description,
    imageUrl: product.image_url,
    specsJson: product.specs ?? {},
    saleStartsAt: product.sale_starts_at,
    limitPerCustomer: product.limit_per_customer ?? null,
  }));

  const reviewRows: NewReview[] = catalog.products.flatMap((product) =>
    (product.reviews ?? []).map((review, index) => ({
      // 商品内序号做稳定 id；自然唯一索引仍负责拦截重复内容。
      id: `review_${product.id}_${index}`,
      productId: product.id,
      user: review.user,
      rating: review.rating,
      content: review.content,
      createdAt: parseDateOnly(
        review.created_at,
        `${product.id}.reviews[${index}].created_at`,
      ),
    })),
  );

  return db.transaction(async (tx) => {
    const [productBefore] = await tx.select({ value: count() }).from(products);
    const [reviewBefore] = await tx.select({ value: count() }).from(reviews);

    if (productRows.length > 0) {
      await tx.insert(products).values(productRows).onConflictDoNothing();
    }
    if (reviewRows.length > 0) {
      await tx.insert(reviews).values(reviewRows).onConflictDoNothing();
    }

    const [productAfter] = await tx.select({ value: count() }).from(products);
    const [reviewAfter] = await tx.select({ value: count() }).from(reviews);

    const totalProducts = Number(productAfter?.value ?? 0);
    const totalReviews = Number(reviewAfter?.value ?? 0);

    return {
      insertedProducts: totalProducts - Number(productBefore?.value ?? 0),
      insertedReviews: totalReviews - Number(reviewBefore?.value ?? 0),
      totalProducts,
      totalReviews,
    };
  });
}
