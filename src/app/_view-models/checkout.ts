/**
 * 下单页（`/c/<token>/checkout`）的纯视图模型：HandoffPreview + 商品 + now →
 * 三态渲染模型（可填写 / 提交后报价过期 / 不可成交）。
 *
 * 边界（spec 0001「类型与模块边界」「金额与格式化」）：
 * - 不读时钟：`now` 由页面传入，报价有效期的剩余分钟才可复现、可单测；
 * - 不碰数据库、不发网络请求：输入只用契约类型（HandoffPreview / ProductDto）；
 * - 零金额运算：五段金额不在这里拼，直接复用购物车页的 `buildSummary()`
 *   （同一份 Quote 快照；运费取 `-shipping`、折扣加负号、格式化只走 `formatTWD`）；
 * - 报价有效期复用 `buildValidity()`，不在下单页另造一套「还剩多久」的算法。
 *
 * 三态（spec 0001 Implementation Decisions）：
 * - `form`：车可成交，渲染收货信息 + 金额摘要 +「確認付款」；
 * - `refreshed_after_expiry`：**只在提交后拿到 `QUOTE_EXPIRED` 时出现**。服务端
 *   首屏恒为 `form`——每次读交接预览都会重新报价，「打开即过期」在结构上不存在。
 *   这个状态给客户端岛与测试用同一份模型，提示语不散落在 JSX 里；
 * - `rejected`：车不可成交（已成交 / 已作废 / 空车 / 状态异常），页面层据此
 *   `redirect('/c/<token>')`，不渲染输入框。
 *
 * 表单只做「必填 + 长度」校验（story 47）：三个必填非空、全部字段不超过契约
 * `RECIPIENT_MAX_LENGTHS`，不猜手机号格式。长度上限从契约派生，不另立规则。
 *
 * 文案全部集中产出于 `CHECKOUT_COPY`：页面 JSX 不写死中文字符串，D-12 的
 * 白名单守卫测试（除折扣行与说明外不得出现 `AI` / `助理`）因此能扫到全部。
 */

import type { HandoffPreview } from '../../contracts/handoff';
import type { ProductDto } from '../../contracts/product';
import type { RecipientDto } from '../../contracts/recipient';
import { RECIPIENT_MAX_LENGTHS } from '../../contracts/recipient';
import type { AddressBook, AddressBookEntry } from '../../lib/address-book';
import { formatTWD } from '../../lib/money';
import {
  buildSummary,
  buildValidity,
  HANDOFF_COPY,
  specLabelOf,
  type HandoffCta,
  type HandoffSummary,
  type HandoffValidity,
} from './handoff';

export type CheckoutFieldId = 'name' | 'phone' | 'address' | 'email';

/** 表单字段的渲染模型；输入类型只服务键盘/自动填充，不引入格式校验。 */
export interface CheckoutFieldViewModel {
  id: CheckoutFieldId;
  label: string;
  /** 「必填」/「選填」。 */
  requirement: string;
  required: boolean;
  type: 'text' | 'tel' | 'email';
  inputMode: 'text' | 'tel' | 'email';
  autoComplete: 'name' | 'tel' | 'street-address' | 'email';
  placeholder: string;
  /** 与 `RECIPIENT_MAX_LENGTHS` 同源，页面不另立上限。 */
  maxLength: number;
}

export interface CheckoutItemViewModel {
  productId: string;
  name: string;
  /** 规格值以「・」连接；没有规格时为 null。 */
  specLabel: string | null;
  /** 商品目录主图（D-21 下单前用实时图）；null = 无图，渲染品类色块。 */
  imageUrl: string | null;
  /** 无图/破图时色块里的品类文字；商品缺失时为空串。 */
  thumbLabel: string;
  unitPriceLabel: string;
  /** 「× 2」；刻意不渲染行小计（单价 × 数量是金额运算）。 */
  quantityLabel: string;
}

export interface CheckoutItemsViewModel {
  title: string;
  /** 「共 3 件」：明细常显时仍保留的计数。 */
  countLabel: string;
  /** 行内「單價」「數量」两个小标签（不显示行小计，D-16）。 */
  columns: { unitPrice: string; quantity: string };
  lines: CheckoutItemViewModel[];
}

export interface CheckoutCtaViewModel {
  label: string;
  /** 请求进行中（含 409 后正在刷新报价）。 */
  busyLabel: string;
  /** `QUOTE_EXPIRED` 刷新报价后，再按一次时的文案。 */
  expiredLabel: string;
  note: string;
}

export interface CheckoutFormState {
  kind: 'form';
  /** 交接链接 token；只用于拼提交/返回路径，不渲染成可见文本。 */
  token: string;
  /**
   * 页面渲染时那份报价的 id，原样带回确认端点。
   * `null` 只可能出现在「即时计算、尚未落库」的报价上；提交侧此时省略该字段。
   */
  quoteId: string | null;
  /** 成交成功后回同一条链接（收据态），不新增成功页。 */
  receiptHref: string;
  title: string;
  back: HandoffCta;
  fieldsTitle: string;
  fields: CheckoutFieldViewModel[];
  items: CheckoutItemsViewModel;
  summary: HandoffSummary;
  validity: HandoffValidity;
  /** 公告条：报价有效期（与购物车页同一句）。 */
  announce: string;
  cta: CheckoutCtaViewModel;
  mobileBar: { label: string; totalLabel: string };
  /** 首屏恒为 null；`QUOTE_EXPIRED` 后由 refreshed 态给出提示。 */
  notice: null;
}

/** 提交后 409：报价已就地刷新，顾客需要再确认一次（金额与 quote id 来自新渲染）。 */
export interface CheckoutRefreshedState
  extends Omit<CheckoutFormState, 'kind' | 'notice'> {
  kind: 'refreshed_after_expiry';
  notice: string;
}

/** 车不可成交：页面层 302 回购物车页（已成交落地即收据），不渲染输入框。 */
export interface CheckoutRejectedState {
  kind: 'rejected';
  /** 不可成交的人话原因；页面不渲染（直接跳转），但模型与测试需要它。 */
  reason: string;
  /** 恒为 `/c/<token>`。 */
  redirectTo: string;
}

export type CheckoutPageState =
  | CheckoutFormState
  | CheckoutRefreshedState
  | CheckoutRejectedState;

/**
 * 收货信息的两种来源：本地地址簿里选中的一条，或手动填写。
 *
 * `manual` 是地址簿不可用（浏览器禁存储）与「我不想存」两条路径的共同出口；
 * 两条路径最终都只经 `toConfirmRecipient()` 产出一个 `recipient`。
 */
export type CheckoutAddressMode = 'address_book' | 'manual';

export interface CheckoutAddressCardSelected {
  id: string;
  name: string;
  /** 10 码手机号按 4-3-3 分段；不足 10 码原样显示（不做格式校验）。 */
  phoneLabel: string;
  address: string;
  email: string | null;
  isDefault: boolean;
}

/**
 * 地址卡的渲染模型。
 *
 * 服务端首屏不知道 localStorage 里有什么，因此 `loading` 是首屏唯一状态；
 * 客户端在 `useEffect` 载入地址簿后才切成 `empty` / `selected`。
 */
export interface CheckoutAddressCardViewModel {
  kind: 'loading' | 'empty' | 'selected';
  label: string;
  /** loading / empty 态的标题；selected 态为 null。 */
  title: string | null;
  /** empty 态的一句说明；其余为 null。 */
  description: string | null;
  /** 空态的「新增收貨地址」或选中态的「切換」。 */
  actionLabel: string | null;
  /** 卡片底部「僅儲存在此裝置」。 */
  foot: string;
  selected: CheckoutAddressCardSelected | null;
}

/** 新增/编辑地址表单的逐字段错误；`null` = 这个字段没问题。 */
export type CheckoutAddressFormErrors = Record<CheckoutFieldId, string | null>;

/** 成交按钮的可用性与请求体：页面只按这个模型渲染/提交。 */
export interface CheckoutSubmissionViewModel {
  /** null = 还没有可提交的收货信息；此时按钮禁用。 */
  recipient: RecipientDto | null;
  canSubmit: boolean;
  /** 没地址时 CTA 下的一句提示；其余情况为 null。 */
  hint: string | null;
}

export interface CheckoutViewModelInput {
  token: string;
  preview: HandoffPreview;
  /** 明细常显时展示的名称/规格/图片；取不到商品时退回 product_id。 */
  products: readonly ProductDto[];
  /** 页面请求时刻；用于报价有效期剩余分钟，不读系统时钟。 */
  now: Date;
  /**
   * 提交后收到 `QUOTE_EXPIRED` 才置真；服务端首屏不传（默认 false）。
   * 这不是 URL 参数：刷新报价后仍由同一个 URL 渲染，见 `checkout-form.tsx`。
   */
  refreshedAfterExpiry?: boolean | undefined;
}

/** 页面可见文案集中在这里产出，D-12 的守卫测试才能扫到全部字符串。 */
const QUOTE_EXPIRED_NOTICE = '報價已過期，已為你刷新，請再確認一次';

export const CHECKOUT_COPY = {
  metaTitle: '結帳｜SHEPHERD',
  title: '結帳',
  backToCart: '← 回到購物車',
  fieldsTitle: '收貨資訊',
  fields: {
    name: {
      label: '收件人姓名',
      requirement: '必填',
      placeholder: '王小明',
      autoComplete: 'name',
      type: 'text',
      inputMode: 'text',
    },
    phone: {
      label: '手機',
      requirement: '必填',
      placeholder: '0912 345 678',
      autoComplete: 'tel',
      type: 'tel',
      inputMode: 'tel',
    },
    address: {
      label: '地址',
      requirement: '必填',
      placeholder: '台北市…',
      autoComplete: 'street-address',
      type: 'text',
      inputMode: 'text',
    },
    email: {
      label: 'Email',
      requirement: '選填',
      placeholder: 'you@example.com',
      autoComplete: 'email',
      type: 'email',
      inputMode: 'email',
    },
  },
  itemsTitle: '商品明細',
  count: (value: number) => `共 ${value} 件`,
  /** 明细常显后的行内小标签；没有行小计（D-16）。 */
  itemColumns: { unitPrice: '單價', quantity: '數量' },
  amountsTitle: '訂購金額',
  cta: '確認付款',
  ctaBusy: '處理中…',
  ctaExpired: '再次確認付款',
  ctaNote: '模擬付款，不會真實扣款',
  mobileBarLabel: '訂購總額',
  quoteExpiredNotice: QUOTE_EXPIRED_NOTICE,
  /**
   * 收货地址簿（D-23）的全部可见文案。
   *
   * 地址只存在本装置：服务端不新增接口、不感知地址簿；这里只描述
   * 「卡片 / 列表 / 表单 / 确认框」上出现的字。
   */
  address: {
    label: '收貨資訊',
    loading: '地址載入中…',
    foot: '僅儲存在此裝置',
    empty: {
      title: '還沒有收貨地址',
      description: '新增一筆收貨地址，才能確認付款。',
      action: '新增收貨地址',
    },
    selected: {
      switch: '切換',
      defaultPill: '預設',
    },
    manual: {
      title: '手動填寫',
      note: '這次填寫的收貨資訊不會被儲存。',
      storageUnavailableNote:
        '此裝置無法儲存地址，請直接填寫收貨資訊；內容不會被記住。',
      useSaved: '使用已存地址',
      useAddressBook: '使用地址簿',
      switchToManual: '改為手動填寫',
    },
    ctaHint: '請先新增收貨地址',
    sheet: {
      listTitle: '選擇收貨地址',
      newTitle: '新增收貨地址',
      editTitle: '編輯收貨地址',
      close: '關閉',
      back: '返回地址列表',
      empty: '尚無收貨地址',
      add: '新增收貨地址',
      edit: '編輯',
      remove: '刪除',
      setDefault: '設為預設',
      clear: '清除此裝置的地址',
    },
    form: {
      required: {
        name: '請填寫收件人姓名',
        phone: '請填寫手機號碼',
        address: '請填寫完整收貨地址',
      },
      defaultCheckbox: '設為預設',
      defaultCurrentNote: '目前為預設地址',
      save: '儲存',
      cancel: '取消',
      remove: '刪除',
      saveFailed: '沒有儲存成功：這筆地址可能已存在，或已達 10 筆上限。',
    },
    confirm: {
      cancel: '取消',
      deleteTitle: '刪除收貨地址？',
      deleteBody: '刪除後無法復原，且只會影響這台裝置。',
      deleteDefaultNote: (name: string) =>
        `刪除後，將自動把「${name}」設為預設。`,
      deleteAction: '刪除',
      clearTitle: '清除此裝置的地址？',
      clearBody: (count: number) =>
        `這台裝置上的 ${count} 筆收貨地址會被刪除，無法復原。`,
      /** 原型 checkout-v2.html:956：清除確認框的第二句（「只影響這台裝置」）。 */
      clearNote: '這些地址僅儲存在此裝置，清除後不影響其他裝置。',
      clearAction: '清除',
    },
    /**
     * 操作成功後的輕提示（原型 1187 / 1253）。
     *
     * 可见 toast 与 `aria-live` 播报共用同一句：只有一份文案，读屏与视觉不漂移。
     * 单条删除原型没有提示，这里也不给。
     */
    toast: {
      created: '已新增收貨地址',
      updated: '已儲存變更',
      cleared: '已清除此裝置的地址',
    },
  },
  lengthError: (max: number) => `最多 ${max} 字`,
  /** `rejected` 的原因文案；页面直接 302，不在下单页渲染这些句子。 */
  rejected: {
    completed: '這輛購物車已經完成結帳。',
    void: '這輛購物車已被作廢，無法結帳。',
    empty: '這輛購物車是空的，無法結帳。',
    notConvertible: '這輛購物車目前無法結帳。',
  },
  errors: {
    QUOTE_EXPIRED: QUOTE_EXPIRED_NOTICE,
    RESERVATION_EXPIRED: '這輛購物車的保留期限已過，請重新建立一輛購物車。',
    INSUFFICIENT_STOCK: '可售量不足，商品剛剛被買走了。請回到購物車重新確認。',
    CART_NOT_CONVERTIBLE: '這輛購物車已經不能結帳。',
    CART_NOT_FOUND: '找不到這輛購物車，請重新開啟交接連結。',
    INVALID_INPUT: '填寫的內容不完整或超過長度上限，請檢查後再試一次。',
    WEB_ONLY: '這個操作只接受來自本商店頁面的請求，請重新整理頁面再試一次。',
    INTERNAL: '伺服器暫時無法處理，請稍後再試一次。',
    /** 契约只增不改：未列出的码也必须有非空人话。 */
    fallback: '付款沒有完成，請重新整理頁面後再試一次。',
  },
} as const;

/**
 * 成交失败的错误码 → 人话。
 *
 * 覆盖确认端点可能返回的全部业务码；`QUOTE_EXPIRED` 的文案同时就是
 * 「已刷新、请再确认一次」的提示（客户端拿到这个码会先 `router.refresh()`
 * 再显示）。未列出的码一律落到显式兜底，不允许渲染空串。
 */
export function checkoutErrorMessage(code: string | null | undefined): string {
  if (code === null || code === undefined) {
    return CHECKOUT_COPY.errors.fallback;
  }
  const messages: Readonly<Record<string, string>> = CHECKOUT_COPY.errors;
  return messages[code] ?? CHECKOUT_COPY.errors.fallback;
}

/** 与契约同源的长度上限；页面只从这里取，不另立规则。 */
export const CHECKOUT_FIELD_LIMITS: Readonly<Record<CheckoutFieldId, number>> = {
  name: RECIPIENT_MAX_LENGTHS.name,
  phone: RECIPIENT_MAX_LENGTHS.phone,
  address: RECIPIENT_MAX_LENGTHS.address,
  email: RECIPIENT_MAX_LENGTHS.email,
};

/** 四个字段的必填定义：字段渲染与 CTA 谓词共用这一份，避免两处漂移。 */
const FIELD_DEFINITIONS: readonly { id: CheckoutFieldId; required: boolean }[] = [
  { id: 'name', required: true },
  { id: 'phone', required: true },
  { id: 'address', required: true },
  { id: 'email', required: false },
];

/** 三个必填字段；顺序即页面顺序。 */
const REQUIRED_FIELDS: readonly CheckoutFieldId[] = FIELD_DEFINITIONS.filter(
  (field) => field.required,
).map((field) => field.id);

export interface CheckoutRecipientValues {
  name: string;
  phone: string;
  address: string;
  email: string;
}

/**
 * CTA 可用性：三个必填非空（trim 后）、四个字段都不超过契约上限，且不在请求中。
 *
 * 刻意不做手机号/Email 的格式判断（story 47）：没有真实物流，格式校验是伪需求；
 * 服务端的 `recipientSchema` 也只 trim + 限长。
 */
export function canSubmitCheckout(
  values: CheckoutRecipientValues,
  options: { pending?: boolean } = {},
): boolean {
  if (options.pending === true) return false;

  for (const id of REQUIRED_FIELDS) {
    if (values[id].trim() === '') return false;
  }

  return (Object.keys(CHECKOUT_FIELD_LIMITS) as CheckoutFieldId[]).every(
    (id) => values[id].trim().length <= CHECKOUT_FIELD_LIMITS[id],
  );
}

/**
 * 单个字段的长度提示；只有超限才返回文案（留空不打扰，必填态由 CTA 表达）。
 * 服务端对 trim 后的值限长，这里也按 trim 后的长度算，避免「多打了空格」误报。
 */
export function checkoutFieldLengthError(
  field: Pick<CheckoutFieldViewModel, 'id' | 'maxLength'>,
  value: string,
): string | null {
  return value.trim().length > field.maxLength
    ? CHECKOUT_COPY.lengthError(field.maxLength)
    : null;
}

/**
 * 构造确认端点的 `recipient` 请求体字段。
 *
 * 只做形状整理，不改写个资：值原样发送，服务端负责 trim 与校验；Email 留空
 * 时省略（契约里它是可选字段，空串没有意义）。
 */
export function toConfirmRecipient(
  values: CheckoutRecipientValues,
): RecipientDto {
  const recipient: RecipientDto = {
    name: values.name,
    phone: values.phone,
    address: values.address,
  };
  const email = values.email.trim();
  if (email !== '') recipient.email = email;
  return recipient;
}

/** 四个字段的展示定义；必填/选填来自 `FIELD_DEFINITIONS`，不复制到页面。 */
function buildFields(): CheckoutFieldViewModel[] {
  return FIELD_DEFINITIONS.map(({ id, required }) => {
    const copy = CHECKOUT_COPY.fields[id];
    return {
      id,
      label: copy.label,
      requirement: copy.requirement,
      required,
      type: copy.type,
      inputMode: copy.inputMode,
      autoComplete: copy.autoComplete,
      placeholder: copy.placeholder,
      maxLength: CHECKOUT_FIELD_LIMITS[id],
    };
  });
}

function buildItems(
  cart: HandoffPreview['cart'],
  productsById: ReadonlyMap<string, ProductDto>,
): CheckoutItemsViewModel {
  return {
    title: CHECKOUT_COPY.itemsTitle,
    countLabel: CHECKOUT_COPY.count(cart.items.length),
    columns: CHECKOUT_COPY.itemColumns,
    lines: cart.items.map((item) => {
      const product = productsById.get(item.product_id);
      return {
        productId: item.product_id,
        // 商品被删掉时退回 id：宁可显示得笨，也不要让页面崩掉。
        name: product?.name ?? item.product_id,
        specLabel: specLabelOf(product),
        // 成交前用商品目录的实时图（D-21）；无图时页面退回品类色块。
        imageUrl: product?.image_url ?? null,
        thumbLabel: product?.category ?? '',
        unitPriceLabel: formatTWD(item.unit_price),
        quantityLabel: HANDOFF_COPY.quantity(item.quantity),
      };
    }),
  };
}

function buildForm(
  token: string,
  cart: HandoffPreview['cart'],
  products: readonly ProductDto[],
  now: Date,
): CheckoutFormState {
  const productsById = new Map(products.map((product) => [product.id, product]));
  const validity = buildValidity(cart.quote, now);
  const summary = buildSummary(cart.quote, CHECKOUT_COPY.amountsTitle);
  const totalLine = summary.lines.find((line) => line.id === 'total');
  const receiptHref = `/c/${token}`;

  return {
    kind: 'form',
    token,
    quoteId: cart.quote.id,
    receiptHref,
    title: CHECKOUT_COPY.title,
    back: { label: CHECKOUT_COPY.backToCart, href: receiptHref },
    fieldsTitle: CHECKOUT_COPY.fieldsTitle,
    fields: buildFields(),
    items: buildItems(cart, productsById),
    summary,
    validity,
    announce: validity.label,
    cta: {
      label: CHECKOUT_COPY.cta,
      busyLabel: CHECKOUT_COPY.ctaBusy,
      expiredLabel: CHECKOUT_COPY.ctaExpired,
      note: CHECKOUT_COPY.ctaNote,
    },
    mobileBar: {
      label: CHECKOUT_COPY.mobileBarLabel,
      // 第五段就是总额；不在页面另算一个数字。
      totalLabel: totalLine?.valueLabel ?? formatTWD(cart.quote.total),
    },
    notice: null,
  };
}

function rejected(reason: string, token: string): CheckoutRejectedState {
  return { kind: 'rejected', reason, redirectTo: `/c/${token}` };
}

/**
 * 构建下单页三态。
 *
 * 判定顺序照 spec：车可成交 → `form`；否则 → `rejected` 并由页面层 302 回
 * `/c/<token>`（已成交同样回购物车页，落地即收据）。`refreshed_after_expiry`
 * 不参与首屏判定：它只表达「提交后拿到 QUOTE_EXPIRED」这一刻。
 *
 * token 不存在不在这里处理：那是页面层的 `notFound()`（ADR 0003 只承诺车存在
 * 的情况下永不 404）。
 */
export function buildCheckoutView(input: CheckoutViewModelInput): CheckoutPageState {
  const { cart, order } = input.preview;

  // 已成交：回购物车页看到的就是收据（story 67 的落地方式）。
  if (order !== null) {
    return rejected(CHECKOUT_COPY.rejected.completed, input.token);
  }
  if (cart.state === 'void') {
    return rejected(CHECKOUT_COPY.rejected.void, input.token);
  }
  if (cart.state !== 'open') {
    return rejected(CHECKOUT_COPY.rejected.notConvertible, input.token);
  }
  if (cart.items.length === 0) {
    return rejected(CHECKOUT_COPY.rejected.empty, input.token);
  }

  const form = buildForm(input.token, cart, input.products, input.now);
  if (input.refreshedAfterExpiry === true) {
    return buildRefreshedCheckoutView(form);
  }
  return form;
}

/**
 * 提交后收到 `QUOTE_EXPIRED`：把当前表单模型就地提升为「已刷新」态。
 *
 * 客户端岛拿到错误码后调用这个纯函数，而不是在 JSX 里复制一句提示文案——
 * 提示的唯一来源仍是 `CHECKOUT_COPY.quoteExpiredNotice`。模型只覆写
 * `kind` / `notice`，其余字段原样保留，所以「已填内容 + 新 quote_id 再提交」
 * 的行为不变（quote_id 在下次提交时取最新 props）。
 */
export function buildRefreshedCheckoutView(
  view: CheckoutFormState | CheckoutRefreshedState,
): CheckoutRefreshedState {
  return {
    ...view,
    kind: 'refreshed_after_expiry',
    notice: CHECKOUT_COPY.quoteExpiredNotice,
  };
}

// ── 收货地址簿（D-23）的纯视图模型 ──────────────────────────────────────
//
// 两层边界：
// - `src/lib/address-book.ts` 负责本地数据的不变量（默认项、选中项、上限、损坏
//   数据），这里只消费它，不复制一套默认转移逻辑；
// - 这里负责「页面上怎么显示」与「提交哪一个 recipient」，不碰 localStorage。
//   存储边界仍只在 `src/lib/address-book-storage.ts`。
//
// 服务端首屏不读 localStorage：`loading` 状态由客户端在 `useEffect` 后切换；
// 组件首帧（SSR 与 hydration 首帧）都渲染 loading，结构上没有 mismatch。

/** 地址簿操作成功後的回饋種類：可見 toast 與 aria-live 共用同一句。 */
export type CheckoutAddressToastKind = 'created' | 'updated' | 'cleared';

/**
 * 地址簿操作成功的輕回饋（原型 checkout-v2.html:1187 / 1253）。
 *
 * 新增 / 編輯保存 / 清除全部各一句；單條刪除原型沒有提示，這裡也不給。
 */
export function checkoutAddressToast(kind: CheckoutAddressToastKind): string {
  return CHECKOUT_COPY.address.toast[kind];
}

/** 10 码手机号按 4-3-3 分段（纯展示，不是格式校验）；其余原样显示。 */
export function formatAddressPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length === 10
    ? `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`
    : phone;
}

/**
 * 当前选中的地址条目。
 *
 * `parseAddressBook` 与所有地址簿操作都保证非空簿的 `selectedId` 指向现存条目；
 * 这里仍做一次查找，空簿/异常输入返回 null，页面退回空态而不是崩。
 */
export function selectedAddressEntry(book: AddressBook): AddressBookEntry | null {
  if (book.selectedId === null) return null;
  return book.entries.find((entry) => entry.id === book.selectedId) ?? null;
}

/** 地址条目 → 表单/请求体共用的四字段值（Email 缺省为空串）。 */
export function addressEntryToValues(
  entry: AddressBookEntry,
): CheckoutRecipientValues {
  return {
    name: entry.name,
    phone: entry.phone,
    address: entry.address,
    email: entry.email ?? '',
  };
}

/**
 * 地址卡的三种渲染状态。
 *
 * `loading` 只能是首帧：客户端载入 localStorage 后一定切成 `empty` 或
 * `selected`。`selected` 的数据全部来自地址簿条目，不来自服务端。
 */
export function buildAddressCardView(
  book: AddressBook,
  options: { loading?: boolean } = {},
): CheckoutAddressCardViewModel {
  const copy = CHECKOUT_COPY.address;

  if (options.loading === true) {
    return {
      kind: 'loading',
      label: copy.label,
      title: copy.loading,
      description: null,
      actionLabel: null,
      foot: copy.foot,
      selected: null,
    };
  }

  const entry = selectedAddressEntry(book);
  if (entry === null) {
    return {
      kind: 'empty',
      label: copy.label,
      title: copy.empty.title,
      description: copy.empty.description,
      actionLabel: copy.empty.action,
      foot: copy.foot,
      selected: null,
    };
  }

  return {
    kind: 'selected',
    label: copy.label,
    title: null,
    description: null,
    actionLabel: copy.selected.switch,
    foot: copy.foot,
    selected: {
      id: entry.id,
      name: entry.name,
      phoneLabel: formatAddressPhone(entry.phone),
      address: entry.address,
      email: entry.email,
      isDefault: entry.isDefault,
    },
  };
}

/**
 * 新增/编辑地址表单的逐字段校验：必填 + 长度上限，**不做手机/Email 格式校验**。
 *
 * 长度上限与 `canSubmitCheckout` 同源（`RECIPIENT_MAX_LENGTHS`），错误文案
 * 就近显示在每个输入框下方。空串先报「請填寫…」，超长才报「最多 N 字」。
 */
export function validateCheckoutAddressForm(
  values: CheckoutRecipientValues,
): CheckoutAddressFormErrors {
  const required = CHECKOUT_COPY.address.form.required;
  const errors: CheckoutAddressFormErrors = {
    name: null,
    phone: null,
    address: null,
    email: null,
  };

  const name = values.name.trim();
  const phone = values.phone.trim();
  const address = values.address.trim();
  const email = values.email.trim();

  if (name === '') errors.name = required.name;
  else if (name.length > CHECKOUT_FIELD_LIMITS.name) {
    errors.name = CHECKOUT_COPY.lengthError(CHECKOUT_FIELD_LIMITS.name);
  }

  if (phone === '') errors.phone = required.phone;
  else if (phone.length > CHECKOUT_FIELD_LIMITS.phone) {
    errors.phone = CHECKOUT_COPY.lengthError(CHECKOUT_FIELD_LIMITS.phone);
  }

  if (address === '') errors.address = required.address;
  else if (address.length > CHECKOUT_FIELD_LIMITS.address) {
    errors.address = CHECKOUT_COPY.lengthError(CHECKOUT_FIELD_LIMITS.address);
  }

  // Email 选填：只在填了且超长时提示，不看格式。
  if (email.length > CHECKOUT_FIELD_LIMITS.email) {
    errors.email = CHECKOUT_COPY.lengthError(CHECKOUT_FIELD_LIMITS.email);
  }

  return errors;
}

/** 表单是否还有错误；按钮/提交共用一个谓词，避免两处漂移。 */
export function hasCheckoutAddressFormErrors(
  errors: CheckoutAddressFormErrors,
): boolean {
  return Object.values(errors).some((message) => message !== null);
}

/**
 * 首屏（地址簿载入后）的默认模式：存储可用 → 地址簿；不可用 → 手动填写。
 *
 * 存储不可用时地址簿读写都会静默失败，继续显示地址卡只会变成一张永远为空
 * 的卡；直接退回现有四字段表单，成交路径不受影响（story 20 / D-23）。
 */
export function initialCheckoutAddressMode(
  storageAvailable: boolean,
): CheckoutAddressMode {
  return storageAvailable ? 'address_book' : 'manual';
}

export interface CheckoutSubmissionInput {
  /** false = 首帧尚未读 localStorage：一律不可提交。 */
  hydrated: boolean;
  storageAvailable: boolean;
  mode: CheckoutAddressMode;
  book: AddressBook;
  manualValues: CheckoutRecipientValues;
  /** 请求进行中（含刷新报价）时不可再按。 */
  pending?: boolean;
}

/**
 * 成交按钮的唯一谓词 + 请求体来源。
 *
 * - 地址簿模式：只有**选中那一条**转成 `recipient`；空簿 / 无选中 → null，
 *   按钮禁用并给「請先新增收貨地址」。
 * - 手动模式：复用 `canSubmitCheckout`（三个必填 + 长度上限）；不因地址簿为空
 *   而挡成交。
 * - 存储不可用时无论调用方传什么 mode 都按手动模式处理，防止 UI 状态漏改
 *   把成交卡死。
 * - 其他地址条目绝不进入请求体：服务端只看到最终选中的那一份个资。
 */
export function buildCheckoutSubmission(
  input: CheckoutSubmissionInput,
): CheckoutSubmissionViewModel {
  if (!input.hydrated) {
    return { recipient: null, canSubmit: false, hint: null };
  }

  const mode = input.storageAvailable ? input.mode : 'manual';

  if (mode === 'manual') {
    const valid = canSubmitCheckout(input.manualValues);
    return {
      recipient: valid ? toConfirmRecipient(input.manualValues) : null,
      canSubmit: valid && input.pending !== true,
      hint: null,
    };
  }

  const entry = selectedAddressEntry(input.book);
  if (entry === null) {
    return {
      recipient: null,
      canSubmit: false,
      hint: CHECKOUT_COPY.address.ctaHint,
    };
  }

  return {
    recipient: toConfirmRecipient(addressEntryToValues(entry)),
    canSubmit: input.pending !== true,
    hint: null,
  };
}
