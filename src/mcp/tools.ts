/**
 * MCP 工具集（定稿，ADR 0007 / D-09）。
 *
 * 八个薄工具，与 REST 一一对应、共用同一份领域逻辑与 DTO：
 *
 *   只读：search_products / get_product / check_availability / get_reviews /
 *         get_review_summary
 *   写　：create_cart / get_cart / update_cart
 *
 * **刻意没有** place_order / confirm_order / pay / checkout 一类工具：
 * agent 因此没有能力替顾客完成交易，成交只能由人打开 Handoff Link 点一次。
 * 工具清单本身由测试断言（`src/mcp/tools.test.ts`）。
 *
 * 渠道：这里所有写操作都传常量 `'agent'`——渠道由入口（MCP 会话）判定，
 * 工具参数里没有 channel，也不接受任何自报。
 *
 * 个资：工具参数里没有 recipient；姓名/手机/地址只在网页确认端点出现（D-10）。
 *
 * 幂等：写工具（create_cart / update_cart）的 `idempotencyKey` 是必填参数；
 * agent 重试时复用同一个值，同一把钥匙不会建两个车、锁两次库存。
 */

import { z } from 'zod';
import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import {
  checkAvailabilityArgsSchema,
  createCartArgsSchema,
  getCartArgsSchema,
  getProductArgsSchema,
  getReviewSummaryArgsSchema,
  getReviewsArgsSchema,
  searchProductsArgsSchema,
  updateCartArgsSchema,
} from '../contracts/mcp-args';
import { productResponseSchema } from '../contracts/product';
import type { AvailabilityResponse } from '../contracts/availability';
import type { CartDto } from '../contracts/cart';
import type { Envelope } from '../contracts/envelope';
import type { ProductDto } from '../contracts/product';
import type { ReviewSummary, ReviewsResponse } from '../contracts/review';
import { getAvailability } from '../server/availability';
import { getProductById, getProductReviews, searchProducts } from '../server/catalog';
import { createCart, getCart } from '../server/carts';
import { getReviewSummary } from '../server/reviews';
import { replaceCartItems } from '../server/cart-update';
import type { ServerDeps } from '../server/deps';
import type { Channel } from '../domain/pricing';

/** 渠道由入口判定：MCP 会话 = agent。参数里没有这个值。 */
export const AGENT_CHANNEL: Channel = 'agent';

/** 每个工具描述都必须写明的边界（ADR 0007 / D-09）。 */
const NO_PAYMENT_NOTE = '本工具不能完成付款，成交需顾客打开 handoff 链接。';

function withPaymentNote(description: string): string {
  return `${description}\n\n${NO_PAYMENT_NOTE}`;
}

const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export interface AgentTool {
  name: AgentToolName;
  title: string;
  description: string;
  inputSchema: z.ZodType;
  annotations: ToolAnnotations;
  /** 入参未在这里 parse 前是不可信 JSON；实现内部一律用契约 schema 再校验一次。 */
  run: (deps: ServerDeps, rawArgs: unknown) => Promise<unknown>;
}

/** 工具名的唯一清单；测试直接断言这个常量。 */
export const AGENT_TOOL_NAMES = [
  'search_products',
  'get_product',
  'check_availability',
  'get_reviews',
  'get_review_summary',
  'create_cart',
  'get_cart',
  'update_cart',
] as const;

export type AgentToolName = (typeof AGENT_TOOL_NAMES)[number];

/**
 * 出现这些词的工具体系即视为违规（ADR 0007）。
 * 只用于测试与 CI 兜底，不参与运行时。
 */
export const FORBIDDEN_TOOL_NAME_PATTERN = /confirm|place|order|pay|checkout/i;

export const AGENT_TOOLS: readonly AgentTool[] = [
  {
    name: 'search_products',
    title: '搜索商品',
    description: withPaymentNote(
      [
        '按关键词 / 分类 / 价格 / 有无货搜索商品目录，返回本店推荐顺序的一页商品（统一信封：items / total / next_cursor / as_of；total 是过滤后的总数）。',
        '分页：limit 不传默认 50、上限 200；有下一页时把 next_cursor 原样传回。cursor 只对同一组条件有效，换 q / category / 价格 / inStock 时必须从第一页重来。',
        '过滤：category 精确匹配；priceMin / priceMax 是 TWD 整数闭区间（min 不能大于 max）；inStock=true 表示 stock <> 0（含 -1 无限库存哨兵），false 表示 stock = 0，按原始库存判断、不扣预留。',
        '什么时候用：顾客在找商品、想浏览或比较候选项，或你还不知道商品 ID 时。',
        '什么时候不要用：已经知道商品 ID 时用 get_product；只想知道能不能买到、还剩多少（扣预留后的可售量）时用 check_availability。',
        '排序是本店的推荐顺序，不代表客观排名或第三方评测，不要向顾客宣称「最推荐」「评价最高」。',
      ].join('\n'),
    ),
    inputSchema: searchProductsArgsSchema,
    annotations: READ_ONLY,
    run: async (deps, rawArgs): Promise<Envelope<ProductDto>> => {
      const args = searchProductsArgsSchema.parse(rawArgs);
      return searchProducts(deps, args);
    },
  },
  {
    name: 'get_product',
    title: '读取商品',
    description: withPaymentNote(
      [
        '按商品 ID 取回单个商品的完整信息（价格、规格、库存哨兵值、开卖时刻）。',
        '什么时候用：你已经从 search_products 或顾客处拿到商品 ID，需要确认详情、价格或规格时。',
        '什么时候不要用：没有 ID 时先用 search_products；只关心可售量时用 check_availability；想看顾客评价时用 get_reviews。',
      ].join('\n'),
    ),
    inputSchema: getProductArgsSchema,
    annotations: READ_ONLY,
    run: async (deps, rawArgs) => {
      const args = getProductArgsSchema.parse(rawArgs);
      const product = await getProductById(deps, args.productId);
      return productResponseSchema.parse({
        product,
        as_of: deps.now().toISOString(),
      });
    },
  },
  {
    name: 'check_availability',
    title: '查询可售量',
    description: withPaymentNote(
      [
        '批量查询商品当前可售量与是否可加购（最多 100 个）。available 已扣除未过期的预留；unlimited=true 时 available 为 null。',
        '什么时候用：在 create_cart 之前确认库存，或顾客问「还有货吗 / 能买几件」时。',
        '什么时候不要用：不要用它替代建车——它不占库存、不产生预留，不能当作已锁货的承诺；不要用它算钱。',
      ].join('\n'),
    ),
    inputSchema: checkAvailabilityArgsSchema,
    annotations: READ_ONLY,
    run: async (deps, rawArgs): Promise<AvailabilityResponse> => {
      const args = checkAvailabilityArgsSchema.parse(rawArgs);
      return getAvailability(deps, args.productIds);
    },
  },
  {
    name: 'get_reviews',
    title: '读取商品评论',
    description: withPaymentNote(
      [
        '读取某个商品的全部顾客评价（全量返回，带 total / as_of；本工具不分页、不截断）。',
        '什么时候用：需要看具体评论原文、逐条核对顾客说法时。',
        '什么时候不要用：只想快速看口碑时先用 get_review_summary（好评率 / 高频优缺点 / 精选）；不要用它推断库存或价格；没有商品 ID 时先 search_products。',
      ].join('\n'),
    ),
    inputSchema: getReviewsArgsSchema,
    annotations: READ_ONLY,
    run: async (deps, rawArgs): Promise<ReviewsResponse> => {
      const args = getReviewsArgsSchema.parse(rawArgs);
      return getProductReviews(deps, args.productId);
    },
  },
  {
    name: 'get_review_summary',
    title: '读取评论摘要',
    description: withPaymentNote(
      [
        '聚合某个商品的口碑：好评率、星级分布、高频优点 / 缺点，以及精选好评、精选差评各最多 3 条；返回与 REST `GET /api/products/[id]/reviews/summary` 同一份 JSON。',
        '什么时候用：顾客问「口碑怎么样 / 值得买吗 / 大家常说什么」时，先用它一次拿到判断，不必逐条翻评论。',
        '什么时候不要用：需要看某条评论原文或全部评论时用 get_reviews；不要把它当作客观评测或统计显著性——高频标签是固定关键词词典的启发式抽取（同义词、否定句、反讽可能漏判或误判），每商品也只有 2–3 条评论；不要用它推断库存或价格。',
      ].join('\n'),
    ),
    inputSchema: getReviewSummaryArgsSchema,
    annotations: READ_ONLY,
    run: async (deps, rawArgs): Promise<ReviewSummary> => {
      const args = getReviewSummaryArgsSchema.parse(rawArgs);
      return getReviewSummary(deps, args.productId);
    },
  },
  {
    name: 'create_cart',
    title: '建车并预留库存',
    description: withPaymentNote(
      [
        '用给定商品与数量建车，并立即为有限库存商品硬预留 24 小时。响应里包含 handoff_url，请把它交给顾客打开。',
        '什么时候用：顾客明确表达购买意向，且你已用 check_availability 确认可售之后。',
        '什么时候不要用：不要为了试探库存而建车（会真实占用库存 24 小时）；顾客还在比较、没有购买意向时不要建车；已在车里增删商品请用 update_cart，不要重复建车。',
        '必须提供 idempotencyKey：同一把钥匙重复调用返回同一辆车，不会重复预留。',
      ].join('\n'),
    ),
    inputSchema: createCartArgsSchema,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      // 重复调用返回同一个车；预留也只产生一份。
      idempotentHint: true,
      openWorldHint: false,
    },
    run: async (deps, rawArgs): Promise<CartDto> => {
      const args = createCartArgsSchema.parse(rawArgs);
      return createCart(
        deps,
        {
          items: args.items.map((item) => ({
            productId: item.productId,
            quantity: item.quantity,
          })),
          idempotencyKey: args.idempotencyKey,
        },
        AGENT_CHANNEL,
      );
    },
  },
  {
    name: 'get_cart',
    title: '读取购物车',
    description: withPaymentNote(
      [
        '按 cartId 取回车的内容、预留摘要与一份重新计算的报价（quote，含 expires_at）。',
        '什么时候用：update_cart 之后向顾客复述金额，或顾客回来问「我的车还在吗 / 多少钱」时。',
        '什么时候不要用：不要用它代替确认——本工具不会成交；也不要假设报价永久有效（有效期 30 分钟），过期要用它重新取价。',
      ].join('\n'),
    ),
    inputSchema: getCartArgsSchema,
    annotations: READ_ONLY,
    run: async (deps, rawArgs): Promise<CartDto> => {
      const args = getCartArgsSchema.parse(rawArgs);
      // persistQuote: false —— agent 的读取不产生写副作用（REST 读取会落快照，
      // 因为网页确认需要追溯顾客看到的那份报价）。
      return getCart(deps, args.cartId, { persistQuote: false });
    },
  },
  {
    name: 'update_cart',
    title: '修改购物车',
    description: withPaymentNote(
      [
        '把购物车内容替换成给定的绝对清单：列出的商品用目标数量，未列出的商品即被移除；预留同步调整。',
        '什么时候用：顾客要改数量、删除商品或换规格（换规格 = 删旧加新）时。',
        '什么时候不要用：不要用它新建车（用 create_cart）；数量是目标值不是增量；不要在没有顾客明确指示时改动车。',
        '必须提供 idempotencyKey；同一把钥匙重试不会把数量加两次（整份替换本身也是幂等的）。',
      ].join('\n'),
    ),
    inputSchema: updateCartArgsSchema,
    annotations: {
      readOnlyHint: false,
      // 删除商品是有破坏性的，客户端应据此要求确认。
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    run: async (deps, rawArgs): Promise<CartDto> => {
      const args = updateCartArgsSchema.parse(rawArgs);
      return replaceCartItems(
        deps,
        args.cartId,
        args.items.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
        })),
      );
    },
  },
];

/** 供测试/内部使用：按名字取工具。 */
export function findAgentTool(name: string): AgentTool | undefined {
  return AGENT_TOOLS.find((tool) => tool.name === name);
}
