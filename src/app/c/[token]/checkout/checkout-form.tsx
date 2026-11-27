'use client';

/**
 * 下单页的客户端岛——本页唯一交互：收货表单、明细展开、金额摘要里的 CTA。
 *
 * 边界（spec 0001「成交走唯一的门」/ D-13）：
 * - 提交到既有的 `POST /api/handoffs/<token>/confirm`，不新开端点、不做 Server
 *   Action、不自造幂等键；同车重复确认由服务端保证返回同一张订单；
 * - 请求体只有 `{ recipient, quote_id }`，`quote_id` 是页面渲染时那份报价的 id
 *   （props 传入）。刷新后 props 更新，下一次提交自动用新 id；
 * - 成功后 `window.location.assign('/c/<token>')` 回同一条链接看收据，不新增成功页；
 * - 失败后已填内容留在本地 state，按钮可再按；请求进行中（含刷新报价）禁用；
 * - `QUOTE_EXPIRED`：先显示「已刷新、请再确认一次」，再 `router.refresh()` 让
 *   server 用最新快照重渲染 —— 拿到新金额与新 `quote_id`，输入不丢。
 *
 * 金额只读视图模型产出的五段行，客户端不加减乘除；文案与错误码映射都来自
 * `_view-models/checkout.ts`，JSX 里不写死中文字符串。
 */

import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition, type FormEvent } from 'react';
import type { ConfirmHandoffRequest } from '../../../../contracts/handoff';
import {
  buildRefreshedCheckoutView,
  canSubmitCheckout,
  checkoutErrorMessage,
  checkoutFieldLengthError,
  toConfirmRecipient,
  type CheckoutFieldViewModel,
  type CheckoutFormState,
  type CheckoutRecipientValues,
  type CheckoutRefreshedState,
} from '../../../_view-models/checkout';
import type { HandoffSummary } from '../../../_view-models/handoff';

export interface CheckoutFormProps {
  view: CheckoutFormState | CheckoutRefreshedState;
}

const EMPTY_VALUES: CheckoutRecipientValues = {
  name: '',
  phone: '',
  address: '',
  email: '',
};

/** 从统一错误信封里读稳定的 `code`；形状不对时返回 null → 兜底文案。 */
function readErrorCode(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const error = (payload as { error?: unknown }).error;
  if (typeof error !== 'object' || error === null) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

export function CheckoutForm({ view }: CheckoutFormProps) {
  const router = useRouter();
  const [values, setValues] = useState<CheckoutRecipientValues>(EMPTY_VALUES);
  const [pending, setPending] = useState(false);
  const [isRefreshing, startTransition] = useTransition();
  // `refreshed` 由纯函数构造，提示文案不在 JSX 里复制第二份。
  const [refreshed, setRefreshed] = useState<CheckoutRefreshedState | null>(
    view.kind === 'refreshed_after_expiry' ? view : null,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [itemsOpen, setItemsOpen] = useState(false);
  const inFlight = useRef(false);

  const busy = pending || isRefreshing;
  const canSubmit = canSubmitCheckout(values, { pending: busy });

  function updateField(id: CheckoutFieldViewModel['id'], value: string) {
    setValues((current) => ({ ...current, [id]: value }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !canSubmitCheckout(values)) return;

    inFlight.current = true;
    setPending(true);
    setErrorMessage(null);
    // 再按一次就是新的确认：上一次的过期提示先收起来。
    setRefreshed(null);

    try {
      const body: ConfirmHandoffRequest = { recipient: toConfirmRecipient(values) };
      if (view.quoteId !== null) body.quote_id = view.quoteId;

      const response = await fetch(
        `/api/handoffs/${encodeURIComponent(view.token)}/confirm`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
      );
      const payload: unknown = await response.json().catch(() => null);

      if (response.ok) {
        // 成交后回同一条链接（收据态），不新增成功页。
        window.location.assign(view.receiptHref);
        return;
      }

      const code = readErrorCode(payload);
      if (code === 'QUOTE_EXPIRED') {
        // 就地刷新报价：server 用最新快照重渲染，拿到新 quote_id 与金额；
        // 已填内容留在本地 state，refresh 不会把它丢掉。
        setRefreshed(buildRefreshedCheckoutView(view));
        startTransition(() => {
          router.refresh();
        });
        return;
      }

      setErrorMessage(checkoutErrorMessage(code));
    } catch {
      // 网络层失败也保留已填内容：再按一次是重试，不需要从头填。
      setErrorMessage(checkoutErrorMessage(undefined));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  const ctaLabel = busy
    ? view.cta.busyLabel
    : refreshed !== null
      ? view.cta.expiredLabel
      : view.cta.label;

  return (
    <>
      <form
        id="checkout-form"
        noValidate
        onSubmit={handleSubmit}
        aria-busy={busy}
        className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-6"
      >
        <div className="flex min-w-0 flex-col gap-4">
          <section
            aria-label={view.fieldsTitle}
            className="rounded-ds border border-line bg-card p-panel md:p-panel-lg"
          >
            <h2 className="text-title-sm font-bold tracking-[0.02em] text-brown-ink">
              {view.fieldsTitle}
            </h2>
            <div className="mt-3 flex flex-col gap-3">
              {view.fields.map((field) => {
                const fieldError = checkoutFieldLengthError(field, values[field.id]);
                const errorId = `checkout-${field.id}-length`;

                return (
                  <label key={field.id} className="flex flex-col gap-1.5">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="text-meta font-semibold tracking-[0.02em] text-cocoa">
                        {field.label}
                      </span>
                      <span className="text-label tracking-[0.02em] text-mut">
                        {field.requirement}
                      </span>
                    </span>
                    <input
                      type={field.type}
                      inputMode={field.inputMode}
                      autoComplete={field.autoComplete}
                      placeholder={field.placeholder}
                      value={values[field.id]}
                      onChange={(event) => updateField(field.id, event.target.value)}
                      aria-required={field.required}
                      aria-invalid={fieldError !== null}
                      aria-describedby={fieldError !== null ? errorId : undefined}
                      className="h-tap w-full rounded-ds border border-edge bg-card px-3 text-copy text-brown-ink transition-colors placeholder:text-mut focus-visible:border-brand-orange"
                    />
                    {fieldError !== null ? (
                      <span
                        id={errorId}
                        className="text-meta leading-[1.5] font-medium text-brown-ink"
                      >
                        {fieldError}
                      </span>
                    ) : null}
                  </label>
                );
              })}
            </div>
          </section>

          <section
            aria-label={view.items.title}
            className="rounded-ds border border-line bg-pill px-panel py-3 md:px-panel-lg"
          >
            <div className="flex items-center justify-between gap-3">
              <span className="text-note text-mut">{view.items.countLabel}</span>
              <button
                type="button"
                onClick={() => setItemsOpen((open) => !open)}
                aria-expanded={itemsOpen}
                aria-controls="checkout-items"
                className="inline-flex min-h-8 items-center text-note font-semibold text-cocoa underline decoration-1 underline-offset-4 transition-colors hover:text-brown-ink"
              >
                {itemsOpen ? view.items.collapseLabel : view.items.expandLabel}
              </button>
            </div>

            {itemsOpen ? (
              <ul
                id="checkout-items"
                className="mt-1.5 border-t border-dotted border-dot"
              >
                {view.items.lines.map((item) => (
                  <li
                    key={item.productId}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-3 border-b border-dotted border-dot py-2.5 text-note last:border-b-0"
                  >
                    <span className="min-w-0 text-cocoa">
                      {item.name}
                      {item.specLabel !== null ? (
                        <span className="ml-1.5 text-mut">{item.specLabel}</span>
                      ) : null}
                    </span>
                    <span className="whitespace-nowrap text-brown-ink">
                      <span className="font-semibold tabular-nums">
                        {item.unitPriceLabel}
                      </span>
                      <span className="ml-1.5 text-mut tabular-nums">
                        {item.quantityLabel}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        </div>

        <aside
          aria-label={view.summary.title}
          className="flex min-w-0 flex-col gap-3 lg:sticky lg:top-6"
        >
          {refreshed !== null ? (
            <p
              role="status"
              className="rounded-ds border border-amber-line bg-amber-soft px-3 py-2.5 text-copy leading-[1.55] text-brown-ink"
            >
              {refreshed.notice}
            </p>
          ) : null}

          <section className="rounded-ds border border-line bg-card p-panel md:p-panel-lg">
            <h2 className="text-title-sm font-bold tracking-[0.02em] text-brown-ink">
              {view.summary.title}
            </h2>
            <AmountLines summary={view.summary} />

            {errorMessage !== null ? (
              <p
                role="alert"
                className="mt-3 rounded-ds border border-line bg-paper px-3 py-2 text-note leading-[1.6] text-brown-ink"
              >
                {errorMessage}
              </p>
            ) : null}

            <div className="mt-3.5">
              <button
                type="submit"
                disabled={!canSubmit}
                aria-busy={busy}
                className="flex h-cta w-full items-center justify-center rounded-ds bg-brand-orange px-5 text-copy font-semibold text-white transition-colors enabled:hover:bg-brand-orange-hover disabled:cursor-not-allowed disabled:opacity-40"
                data-on-brand-orange=""
              >
                {ctaLabel}
              </button>
              <p className="mt-2 text-center text-meta leading-[1.5] text-mut">
                {view.cta.note}
              </p>
            </div>
          </section>
        </aside>
      </form>

      {/* 手机固定条会盖住页尾，留出与固定条等高的空白。 */}
      <div aria-hidden="true" className="h-[72px] md:hidden" />

      <div className="fixed inset-x-0 bottom-0 z-50 flex h-16 items-center justify-between gap-3.5 border-t border-line bg-card px-page-x pb-[env(safe-area-inset-bottom)] md:hidden">
        <span className="flex min-w-0 flex-col leading-[1.15]">
          <span className="text-label tracking-[0.02em] text-mut">
            {view.mobileBar.label}
          </span>
          <strong className="mt-px text-title font-bold tracking-[-0.01em] whitespace-nowrap tabular-nums text-brown-ink">
            {view.mobileBar.totalLabel}
          </strong>
        </span>
        <button
          type="submit"
          form="checkout-form"
          disabled={!canSubmit}
          aria-busy={busy}
          className="flex h-tap min-w-[140px] shrink-0 items-center justify-center rounded-ds bg-brand-orange px-4 text-copy font-semibold text-white transition-colors enabled:hover:bg-brand-orange-hover disabled:cursor-not-allowed disabled:opacity-40"
          data-on-brand-orange=""
        >
          {ctaLabel}
        </button>
      </div>
    </>
  );
}

/**
 * 五段金额逐行（与购物车页同一份渲染规则：运费取 -shipping、折扣带负号、
 * 总价单独强调）。纯展示，不做任何金额运算。
 */
function AmountLines({ summary }: { summary: HandoffSummary }) {
  const total = summary.lines.find((line) => line.id === 'total');
  if (total === undefined) return null;

  return (
    <>
      <dl className="mt-2.5">
        {summary.lines
          .filter((line) => line.id !== 'total')
          .map((line) => (
            <div
              key={line.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3.5 py-2 text-note-lg leading-normal"
            >
              <dt className="min-w-0 text-cocoa">
                {line.label}
                {line.note !== null ? (
                  <span className="mt-px block text-meta leading-[1.5] text-mut">
                    {line.note}
                  </span>
                ) : null}
              </dt>
              <dd
                className={
                  line.emphasis === 'discount'
                    ? 'text-right font-semibold whitespace-nowrap tabular-nums text-save'
                    : 'text-right whitespace-nowrap tabular-nums text-brown-ink'
                }
              >
                {line.valueLabel}
              </dd>
            </div>
          ))}
      </dl>

      <div className="mt-2 flex items-baseline justify-between gap-3 border-t border-dotted border-dot pt-3.5">
        <span className="text-base font-bold tracking-[0.02em] text-brown-ink">
          {total.label}
        </span>
        <strong className="text-display leading-[1.1] font-bold whitespace-nowrap tabular-nums text-brown-ink">
          {total.valueLabel}
        </strong>
      </div>
    </>
  );
}
