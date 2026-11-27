'use client';

/**
 * 下单页的客户端岛：收货地址卡/地址簿、手动填写、商品明细与确认付款。
 *
 * 边界（spec 0001「成交走唯一的门」/ D-13 / D-23）：
 * - 提交到既有的 `POST /api/handoffs/<token>/confirm`，不新开端点、不做 Server
 *   Action、不自造幂等键；同车重复确认由服务端保证返回同一张订单；
 * - 请求体只有 `{ recipient, quote_id }`。`recipient` 只可能是「地址簿里选中的
 *   那一条」或「手动填写的四个字段」，两者都经 `buildCheckoutSubmission()`
 *   转成契约形状；服务端不感知地址簿；
 * - 成功后 `window.location.assign('/c/<token>')` 回同一条链接看收据；
 * - 失败后已填内容留在本地 state；`QUOTE_EXPIRED` 先提示、再 `router.refresh()`
 *   拿新报价与新 `quote_id`，行为与改版前一致。
 *
 * 地址簿只存在本装置（D-23）：服务端首屏不读 localStorage，客户端首帧显示
 * 「地址載入中…」；`useCheckoutAddressBook()` 在 `useEffect` 里载入后才显示卡。
 * 存储不可用时自动退回手动填写，成交路径不受影响。
 *
 * 金额只读视图模型产出的五段行；客户端不加减乘除。文案与错误码映射都来自
 * `_view-models/checkout.ts`，JSX 里不写死中文字符串。
 */

import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition, type FormEvent } from 'react';
import type { ConfirmHandoffRequest } from '../../../../contracts/handoff';
import { AmountRows } from '../../../_components/amount-rows';
import { errorCodeOf } from '../../../_components/api-error';
import {
  buildCheckoutSubmission,
  buildRefreshedCheckoutView,
  CHECKOUT_COPY,
  checkoutErrorMessage,
  checkoutFieldLengthError,
  type CheckoutFieldId,
  type CheckoutFormState,
  type CheckoutRecipientValues,
  type CheckoutRefreshedState,
} from '../../../_view-models/checkout';
import { useCheckoutAddressBook } from './address-book-state';
import { CheckoutAddressBookSection } from './address-book-section';
import { CheckoutItems } from './checkout-items';
import { RecipientFields } from './recipient-fields';

export interface CheckoutFormProps {
  view: CheckoutFormState | CheckoutRefreshedState;
}

const EMPTY_VALUES: CheckoutRecipientValues = {
  name: '',
  phone: '',
  address: '',
  email: '',
};

export function CheckoutForm({ view }: CheckoutFormProps) {
  const router = useRouter();
  const address = useCheckoutAddressBook();
  const [values, setValues] = useState<CheckoutRecipientValues>(EMPTY_VALUES);
  const [pending, setPending] = useState(false);
  const [isRefreshing, startTransition] = useTransition();
  // `refreshed` 由纯函数构造，提示文案不在 JSX 里复制第二份。
  const [refreshed, setRefreshed] = useState<CheckoutRefreshedState | null>(
    view.kind === 'refreshed_after_expiry' ? view : null,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const inFlight = useRef(false);

  const busy = pending || isRefreshing;
  const submission = buildCheckoutSubmission({
    hydrated: address.hydrated,
    storageAvailable: address.storageAvailable,
    mode: address.mode,
    book: address.book,
    manualValues: values,
    pending: busy,
  });

  // 首帧地址簿还没载入：CTA 必然禁用，用同一句 loading 说明原因（不新增计时逻辑）。
  const ctaHint = address.hydrated
    ? submission.hint
    : CHECKOUT_COPY.address.loading;

  // 手动填写仍只做「长度」的就近提示；必填由 CTA 禁用表达（与改版前一致）。
  const manualErrors: Partial<Record<CheckoutFieldId, string | null>> = {};
  for (const field of view.fields) {
    manualErrors[field.id] = checkoutFieldLengthError(field, values[field.id]);
  }

  function updateField(id: CheckoutFieldId, value: string) {
    setValues((current) => ({ ...current, [id]: value }));
  }

  async function submit() {
    if (inFlight.current) return;

    // 提交时重新取一次模型：防止在 pending 之外的状态里按到旧 recipient。
    const current = buildCheckoutSubmission({
      hydrated: address.hydrated,
      storageAvailable: address.storageAvailable,
      mode: address.mode,
      book: address.book,
      manualValues: values,
    });
    if (current.recipient === null) return;

    inFlight.current = true;
    setPending(true);
    setErrorMessage(null);
    // 再按一次就是新的确认：上一次的过期提示先收起来。
    setRefreshed(null);

    try {
      const body: ConfirmHandoffRequest = { recipient: current.recipient };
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

      const code = errorCodeOf(payload);
      if (code === 'QUOTE_EXPIRED') {
        // 就地刷新报价：server 用最新快照重渲染，拿到新 quote_id 与金额；
        // 已填内容与地址选择留在本地 state，refresh 不会把它丢掉。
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

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit();
  }

  const ctaLabel = busy
    ? view.cta.busyLabel
    : refreshed !== null
      ? view.cta.expiredLabel
      : view.cta.label;

  return (
    <>
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-8">
        <div className="flex min-w-0 flex-col gap-4">
          {address.mode === 'manual' ? (
            <ManualRecipientSection
              view={view}
              values={values}
              errors={manualErrors}
              onChange={updateField}
              onSubmit={handleFormSubmit}
              storageAvailable={address.storageAvailable}
              hasSavedAddresses={address.book.entries.length > 0}
              onUseAddressBook={() => address.setMode('address_book')}
            />
          ) : (
            <CheckoutAddressBookSection
              controller={address}
              fields={view.fields}
            />
          )}

          <CheckoutItems items={view.items} />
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
            <AmountRows summary={view.summary} />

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
                type="button"
                onClick={() => void submit()}
                disabled={!submission.canSubmit}
                aria-busy={busy}
                className="flex h-cta w-full items-center justify-center rounded-ds bg-brand-orange px-5 text-copy font-semibold text-white transition-colors enabled:hover:bg-brand-orange-hover disabled:cursor-not-allowed disabled:opacity-40"
                data-on-brand-orange=""
              >
                {ctaLabel}
              </button>
              {ctaHint !== null ? (
                <p className="mt-2 text-center text-meta leading-[1.5] text-cocoa">
                  {ctaHint}
                </p>
              ) : null}
              <p className="mt-2 text-center text-meta leading-[1.5] text-mut">
                {view.cta.note}
              </p>
            </div>
          </section>
        </aside>
      </div>

      {/* 手机固定条会盖住页尾，留出与固定条等高的空白。 */}
      <div aria-hidden="true" className="h-[84px] md:hidden" />

      <div className="fixed inset-x-0 bottom-0 z-50 flex min-h-[72px] items-center justify-between gap-3.5 border-t border-line bg-card px-page-x py-2 pb-[calc(8px+env(safe-area-inset-bottom))] md:hidden">
        <span className="flex min-w-0 flex-col leading-[1.15]">
          <span className="text-label tracking-[0.02em] text-mut">
            {view.mobileBar.label}
          </span>
          <strong className="mt-px text-title font-bold tracking-[-0.01em] whitespace-nowrap tabular-nums text-brown-ink">
            {view.mobileBar.totalLabel}
          </strong>
          {ctaHint !== null ? (
            <span className="mt-0.5 text-[11px] leading-tight text-cocoa">
              {ctaHint}
            </span>
          ) : null}
        </span>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={!submission.canSubmit}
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

// ── 手动填写（地址簿不可用 / 顾客自己选择） ─────────────────────────

interface ManualRecipientSectionProps {
  view: CheckoutFormState | CheckoutRefreshedState;
  values: CheckoutRecipientValues;
  errors: Partial<Record<CheckoutFieldId, string | null>>;
  onChange: (id: CheckoutFieldId, value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  storageAvailable: boolean;
  hasSavedAddresses: boolean;
  onUseAddressBook: () => void;
}

function ManualRecipientSection({
  view,
  values,
  errors,
  onChange,
  onSubmit,
  storageAvailable,
  hasSavedAddresses,
  onUseAddressBook,
}: ManualRecipientSectionProps) {
  const copy = CHECKOUT_COPY.address.manual;

  return (
    <section
      aria-label={view.fieldsTitle}
      className="rounded-ds border border-line bg-card p-panel md:p-panel-lg"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-meta font-semibold tracking-[0.04em] text-cocoa">
            {view.fieldsTitle}
          </p>
          <h2 className="mt-1 text-title-sm font-bold tracking-[0.02em] text-brown-ink">
            {copy.title}
          </h2>
        </div>
        {storageAvailable ? (
          <button
            type="button"
            onClick={onUseAddressBook}
            className="inline-flex min-h-9 shrink-0 items-center text-note font-semibold text-cocoa underline decoration-1 underline-offset-4 transition-colors hover:text-brown-ink"
          >
            {hasSavedAddresses ? copy.useSaved : copy.useAddressBook}
          </button>
        ) : null}
      </div>

      <p className="mt-2 text-meta leading-[1.6] text-mut">
        {storageAvailable ? copy.note : copy.storageUnavailableNote}
      </p>

      <form
        id="checkout-form"
        noValidate
        onSubmit={onSubmit}
        className="mt-3 flex flex-col gap-3"
      >
        <RecipientFields
          fields={view.fields}
          values={values}
          errors={errors}
          onChange={onChange}
          idPrefix="manual"
        />
      </form>
    </section>
  );
}
