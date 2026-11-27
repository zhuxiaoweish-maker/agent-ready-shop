'use client';

/**
 * 收货地址卡 + 地址列表 sheet + 新增/编辑表单 + 删除/清除确认框（D-23）。
 *
 * 交互边界：
 * - 卡片本身是一颗 `<button>`（整卡可点）；卡内不放第二颗按钮（空态的
 *   「新增收貨地址」只是一个 span 外观，点击由整卡承担）。
 * - sheet 用原生 `<dialog>` + `showModal()`：Esc、焦点陷阱、关闭后焦点回到
 *   地址卡、背景 inert 都由浏览器原生语义提供（D-15：原生元素优先）。
 * - 列表的「編輯 / 刪除 / 設為預設」在行内就地操作；点行本身 = 选中并回到
 *   结账页。删除默认地址时按 T2 语义提示「将自动把下一条设为默认」，UI 不写
 *   第二套默认转移逻辑。
 * - 存储不可用时由上层切到「手動填寫」，这个组件不会出现。
 */

import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import type {
  AddressBook,
  AddressBookEntry,
  AddressInput,
} from '../../../../lib/address-book';
import {
  addressEntryToValues,
  buildAddressCardView,
  CHECKOUT_COPY,
  checkoutAddressToast,
  formatAddressPhone,
  hasCheckoutAddressFormErrors,
  validateCheckoutAddressForm,
  type CheckoutAddressFormErrors,
  type CheckoutFieldId,
  type CheckoutFieldViewModel,
  type CheckoutRecipientValues,
} from '../../../_view-models/checkout';
import type { CheckoutAddressBookController } from './address-book-state';
import { RecipientFields } from './recipient-fields';

export interface CheckoutAddressBookSectionProps {
  controller: CheckoutAddressBookController;
  fields: readonly CheckoutFieldViewModel[];
}

type SheetView = 'list' | 'new' | 'edit';

type ConfirmState =
  | { kind: 'delete'; id: string }
  | { kind: 'clear' };

const EMPTY_VALUES: CheckoutRecipientValues = {
  name: '',
  phone: '',
  address: '',
  email: '',
};

const EMPTY_ERRORS: CheckoutAddressFormErrors = {
  name: null,
  phone: null,
  address: null,
  email: null,
};

const FIELD_ORDER: readonly CheckoutFieldId[] = [
  'name',
  'phone',
  'address',
  'email',
];

/** 原型 checkout-v2.html:1312：2400ms 后收起；toast 只做提示，不阻塞操作。 */
const TOAST_VISIBLE_MS = 2400;
/** 同一句话连续出现时先清空、下一拍再写，aria-live 才会重播（原型 announce 的 30ms）。 */
const LIVE_REANNOUNCE_DELAY_MS = 30;

export function CheckoutAddressBookSection({
  controller,
  fields,
}: CheckoutAddressBookSectionProps) {
  const copy = CHECKOUT_COPY.address;
  const card = buildAddressCardView(controller.book, {
    loading: !controller.hydrated,
  });
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetView, setSheetView] = useState<SheetView>('list');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  // 操作成功的轻提示：toast 只给视觉，aria-live 只给读屏，两者共用同一句文案。
  const [toastMessage, setToastMessage] = useState('');
  const [toastVisible, setToastVisible] = useState(false);
  const [liveMessage, setLiveMessage] = useState('');
  const toastTimer = useRef<number | null>(null);
  const liveTimer = useRef<number | null>(null);
  const cardRef = useRef<HTMLButtonElement>(null);
  const sheetId = useId();
  // 清除 / 删除最后一条时需要「先关确认框、再关 sheet」：两个原生 dialog
  // 同时 close 时，后关闭的那个会把焦点还原到已经隐藏的触发按钮上，可能
  // 把焦点丢回 body。排队关闭让 sheet 的 close 事件成为最后一次焦点落点。
  const closeSheetAfterConfirm = useRef(false);

  useEffect(() => {
    // 计时器只属于这个岛：卸载后不再 setState。
    return () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
      if (liveTimer.current !== null) window.clearTimeout(liveTimer.current);
    };
  }, []);

  function showToast(message: string) {
    setToastMessage(message);
    setToastVisible(true);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(
      // 只收可见性、保留文案：淡出时不会先变成一个空框（原型同样保留 textContent）。
      () => setToastVisible(false),
      TOAST_VISIBLE_MS,
    );

    setLiveMessage('');
    if (liveTimer.current !== null) window.clearTimeout(liveTimer.current);
    liveTimer.current = window.setTimeout(
      () => setLiveMessage(message),
      LIVE_REANNOUNCE_DELAY_MS,
    );
  }

  function openSheet(view: SheetView, id: string | null = null) {
    setSheetView(view);
    setEditingId(id);
    setSheetOpen(true);
    setFocusTick((tick) => tick + 1);
  }

  function focusCard() {
    cardRef.current?.focus();
  }

  const editingEntry =
    editingId === null
      ? null
      : controller.book.entries.find((entry) => entry.id === editingId) ?? null;

  const deleteEntry =
    confirm !== null && confirm.kind === 'delete'
      ? controller.book.entries.find((entry) => entry.id === confirm.id) ?? null
      : null;
  const activeConfirm =
    confirm !== null && confirm.kind === 'delete' && deleteEntry === null
      ? null
      : confirm;

  const deleteNext =
    deleteEntry?.isDefault === true
      ? controller.book.entries.find((entry) => entry.id !== deleteEntry.id) ??
        null
      : null;

  function saveAddress(input: AddressInput, isDefault: boolean): boolean {
    const editing = sheetView === 'edit' && editingId !== null;
    const saved = editing
      ? controller.update(editingId, input, isDefault)
      : controller.create(input, isDefault);
    if (saved) {
      setEditingId(null);
      setSheetView('list');
      setSheetOpen(false);
      showToast(checkoutAddressToast(editing ? 'updated' : 'created'));
    }
    return saved;
  }

  function confirmAction() {
    if (activeConfirm === null) return;

    if (activeConfirm.kind === 'clear') {
      controller.clear();
      closeSheetAfterConfirm.current = true;
      setConfirm(null);
      showToast(checkoutAddressToast('cleared'));
      return;
    }

    const remaining = controller.book.entries.filter(
      (entry) => entry.id !== activeConfirm.id,
    ).length;
    controller.remove(activeConfirm.id);
    setConfirm(null);
    if (remaining === 0) {
      // 删光：先让确认框关闭，再由 ConfirmDialog 的 close 事件关 sheet；
      // 卡片回到空态，焦点由 sheet 的 close 事件送回地址卡。
      closeSheetAfterConfirm.current = true;
      return;
    }
    // 还有地址：回到列表，让顾客看到默认项已经按 T2 语义转移。
    setSheetView('list');
    setEditingId(null);
    setFocusTick((tick) => tick + 1);
  }

  const confirmTitle =
    activeConfirm?.kind === 'clear'
      ? copy.confirm.clearTitle
      : copy.confirm.deleteTitle;
  const confirmBody =
    activeConfirm?.kind === 'clear'
      ? copy.confirm.clearBody(controller.book.entries.length)
      : copy.confirm.deleteBody;
  const confirmNote =
    activeConfirm?.kind === 'clear'
      ? copy.confirm.clearNote
      : activeConfirm?.kind === 'delete' && deleteNext !== null
        ? copy.confirm.deleteDefaultNote(deleteNext.name)
        : null;

  return (
    <div className="flex flex-col gap-2">
      <button
        ref={cardRef}
        type="button"
        aria-haspopup="dialog"
        aria-controls={sheetId}
        disabled={card.kind === 'loading'}
        onClick={() =>
          openSheet(card.kind === 'empty' ? 'new' : 'list')
        }
        className="block w-full rounded-ds border border-line bg-card p-panel text-left transition-colors enabled:hover:border-edge md:p-panel-lg"
      >
        <span className="block text-meta font-semibold tracking-[0.04em] text-cocoa">
          {card.label}
        </span>

        {card.kind === 'loading' ? (
          <span className="mt-3 flex items-center gap-2 text-copy text-mut">
            <span
              aria-hidden="true"
              className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-edge border-t-cocoa"
            />
            {card.title}
          </span>
        ) : card.kind === 'empty' ? (
          <>
            <span className="mt-3 flex flex-wrap items-center gap-3">
              <span className="inline-flex flex-none text-mut" aria-hidden="true">
                <PinIcon />
              </span>
              <span className="block min-w-0 flex-1">
                <span className="block text-base font-semibold text-brown-ink">
                  {card.title}
                </span>
                <span className="mt-0.5 block text-note text-body">
                  {card.description}
                </span>
              </span>
              <span className="inline-flex h-tap items-center justify-center rounded-ds border border-edge bg-card px-4 text-copy font-semibold text-brown-ink">
                {card.actionLabel}
              </span>
            </span>
            <span className="mt-3 block text-[11.5px] text-mut">
              {card.foot}
            </span>
          </>
        ) : card.selected !== null ? (
          <>
            <span className="mt-3 flex items-start justify-between gap-4">
              <span className="block min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="text-title-sm font-semibold text-brown-ink">
                    {card.selected.name}
                  </span>
                  <span className="text-copy whitespace-nowrap text-body">
                    {card.selected.phoneLabel}
                  </span>
                  {card.selected.isDefault ? (
                    <span className="inline-flex h-5 items-center rounded-full bg-pill px-2 text-label font-medium tracking-[0.04em] text-mut">
                      {copy.selected.defaultPill}
                    </span>
                  ) : null}
                </span>
                <span className="mt-1 block text-copy text-cocoa [overflow-wrap:anywhere]">
                  {card.selected.address}
                </span>
                {card.selected.email !== null ? (
                  <span className="mt-0.5 block text-[12.5px] text-mut [overflow-wrap:anywhere]">
                    {card.selected.email}
                  </span>
                ) : null}
              </span>
              <span className="inline-flex min-h-8 flex-none items-center text-note font-semibold text-brown-ink">
                {card.actionLabel}
              </span>
            </span>
            <span className="mt-3 block text-[11.5px] text-mut">
              {card.foot}
            </span>
          </>
        ) : null}
      </button>

      {card.kind !== 'loading' ? (
        <button
          type="button"
          onClick={() => controller.setMode('manual')}
          className="inline-flex min-h-9 self-start items-center text-note text-cocoa underline decoration-1 underline-offset-4 transition-colors hover:text-brown-ink"
        >
          {copy.manual.switchToManual}
        </button>
      ) : null}

      <AddressSheet
        open={sheetOpen}
        sheetId={sheetId}
        view={sheetView}
        entry={editingEntry}
        book={controller.book}
        fields={fields}
        focusTick={focusTick}
        onRequestClose={() => setSheetOpen(false)}
        onClosed={() => {
          // 关掉 sheet 时丢弃未保存的表单 state：下次「新增 / 編輯」从干净表单开始。
          setSheetView('list');
          setEditingId(null);
          focusCard();
        }}
        onBack={() => {
          setSheetView('list');
          setEditingId(null);
          setFocusTick((tick) => tick + 1);
        }}
        onNew={() => openSheet('new')}
        onEdit={(id) => openSheet('edit', id)}
        onPick={(id) => {
          controller.select(id);
          setSheetOpen(false);
        }}
        onDelete={(id) => setConfirm({ kind: 'delete', id })}
        onSetDefault={(id) => {
          controller.makeDefault(id);
          setFocusTick((tick) => tick + 1);
        }}
        onClear={() => setConfirm({ kind: 'clear' })}
        onSave={saveAddress}
      />

      <ConfirmDialog
        open={activeConfirm !== null}
        title={confirmTitle}
        body={confirmBody}
        note={confirmNote}
        cancelLabel={copy.confirm.cancel}
        actionLabel={
          activeConfirm?.kind === 'clear'
            ? copy.confirm.clearAction
            : copy.confirm.deleteAction
        }
        onCancel={() => setConfirm(null)}
        onConfirm={confirmAction}
        onClosed={() => {
          if (!closeSheetAfterConfirm.current) return;
          closeSheetAfterConfirm.current = false;
          setSheetOpen(false);
        }}
      />

      {/* 视觉 toast（原型 checkout-v2.html:454-463）；手机端让开底部固定付款栏。 */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed bottom-[calc(100px+env(safe-area-inset-bottom))] left-1/2 z-[140] -translate-x-1/2 rounded-ds border border-edge bg-card px-4 py-2.5 text-note whitespace-nowrap text-brown-ink transition duration-150 ease-out lg:bottom-6 ${
          toastVisible
            ? 'translate-y-0 opacity-100'
            : 'translate-y-2 opacity-0'
        }`}
      >
        {toastMessage}
      </div>

      {/* 读屏播报：与 toast 同一句文案（原型 checkout-v2.html:642 的 #live）。 */}
      <div className="sr-only" aria-live="polite">
        {liveMessage}
      </div>
    </div>
  );
}

// ── 地址列表 / 表单 sheet ─────────────────────────────────────────────

interface AddressSheetProps {
  open: boolean;
  sheetId: string;
  view: SheetView;
  entry: AddressBookEntry | null;
  book: AddressBook;
  fields: readonly CheckoutFieldViewModel[];
  focusTick: number;
  onRequestClose: () => void;
  onClosed: () => void;
  onBack: () => void;
  onNew: () => void;
  onEdit: (id: string) => void;
  onPick: (id: string) => void;
  onDelete: (id: string) => void;
  onSetDefault: (id: string) => void;
  onClear: () => void;
  onSave: (input: AddressInput, isDefault: boolean) => boolean;
}

function AddressSheet({
  open,
  sheetId,
  view,
  entry,
  book,
  fields,
  focusTick,
  onRequestClose,
  onClosed,
  onBack,
  onNew,
  onEdit,
  onPick,
  onDelete,
  onSetDefault,
  onClear,
  onSave,
}: AddressSheetProps) {
  const copy = CHECKOUT_COPY.address;
  const dialogRef = useRef<HTMLDialogElement>(null);
  // 编辑目标被外部删除时退回列表，避免渲染一个空的「編輯」表单。
  const effectiveView: SheetView = view === 'edit' && entry === null ? 'list' : view;
  const title =
    effectiveView === 'list'
      ? copy.sheet.listTitle
      : effectiveView === 'new'
        ? copy.sheet.newTitle
        : copy.sheet.editTitle;
  const titleId = `${sheetId}-title`;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;

    if (open) {
      if (!dialog.open) dialog.showModal();
      const selector =
        effectiveView === 'list'
          ? '[data-selected="true"]'
          : '[data-checkout-field="name"]';
      const target =
        dialog.querySelector<HTMLElement>(selector) ??
        dialog.querySelector<HTMLElement>('[data-sheet-close]');
      target?.focus();
      return;
    }

    if (dialog.open) dialog.close();
  }, [open, effectiveView, focusTick]);

  function handleClose() {
    if (open) onRequestClose();
    onClosed();
  }

  return (
    <dialog
      ref={dialogRef}
      id={sheetId}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClose={handleClose}
      onClick={(event) => {
        // 点遮罩（target 是 dialog 自身）关闭；点面板内容不关闭。
        if (event.target === event.currentTarget) onRequestClose();
      }}
      className="fixed inset-x-0 bottom-0 top-auto m-0 max-h-[90dvh] w-full max-w-none overflow-hidden rounded-t-ds border border-line bg-card p-0 text-left text-body [&::backdrop]:bg-brown-ink/38 open:flex open:flex-col md:top-1/2 md:right-auto md:bottom-auto md:left-1/2 md:max-h-[80dvh] md:w-[560px] md:max-w-[560px] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-ds"
    >
      <header className="flex flex-none items-center gap-1 border-b border-line bg-card py-2 pr-2 pl-4">
        {effectiveView !== 'list' && book.entries.length > 0 ? (
          <button
            type="button"
            onClick={onBack}
            aria-label={copy.sheet.back}
            className="grid h-tap w-tap flex-none place-items-center rounded-ds text-cocoa transition-colors hover:bg-pill hover:text-brown-ink"
          >
            <BackIcon />
          </button>
        ) : null}
        <h2
          id={titleId}
          className="min-w-0 flex-1 text-title-sm font-semibold text-brown-ink"
        >
          {title}
        </h2>
        <button
          type="button"
          data-sheet-close=""
          onClick={onRequestClose}
          aria-label={copy.sheet.close}
          className="grid h-tap w-tap flex-none place-items-center rounded-ds text-cocoa transition-colors hover:bg-pill hover:text-brown-ink"
        >
          <CloseIcon />
        </button>
      </header>

      {effectiveView === 'list' ? (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-1 md:px-6">
            {book.entries.length === 0 ? (
              <p className="px-3 py-8 text-center text-note text-mut">
                {copy.sheet.empty}
              </p>
            ) : (
              <ul>
                {book.entries.map((address) => {
                  const selected = address.id === book.selectedId;
                  return (
                    <li
                      key={address.id}
                      className="relative border-b border-dotted border-dot last:border-b-0"
                    >
                      {selected ? (
                        <span
                          aria-hidden="true"
                          className="absolute top-2.5 bottom-2.5 left-0 w-0.5 bg-brown-ink"
                        />
                      ) : null}

                      <button
                        type="button"
                        data-selected={selected ? 'true' : undefined}
                        aria-current={selected ? 'true' : undefined}
                        onClick={() => onPick(address.id)}
                        className="block w-full px-3 pt-3.5 pr-10 pb-1.5 text-left transition-colors hover:bg-paper"
                      >
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-base font-semibold text-brown-ink">
                            {address.name}
                          </span>
                          <span className="text-note whitespace-nowrap text-body">
                            {formatAddressPhone(address.phone)}
                          </span>
                          {address.isDefault ? (
                            <span className="inline-flex h-5 items-center rounded-full bg-pill px-2 text-label font-medium tracking-[0.04em] text-mut">
                              {copy.selected.defaultPill}
                            </span>
                          ) : null}
                        </span>
                        <span className="mt-0.5 block text-note text-cocoa [overflow-wrap:anywhere]">
                          {address.address}
                        </span>
                        {address.email !== null ? (
                          <span className="mt-px block text-meta text-mut [overflow-wrap:anywhere]">
                            {address.email}
                          </span>
                        ) : null}
                      </button>

                      {selected ? (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute top-4 right-3.5 inline-flex text-brown-ink"
                        >
                          <CheckIcon />
                        </span>
                      ) : null}

                      <div className="flex justify-end gap-0.5 px-3 pb-2">
                        <button
                          type="button"
                          onClick={() => onEdit(address.id)}
                          className="min-h-9 rounded-ds px-2 text-note text-cocoa transition-colors hover:bg-pill hover:text-brown-ink"
                        >
                          {copy.sheet.edit}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDelete(address.id)}
                          className="min-h-9 rounded-ds px-2 text-note text-save transition-colors hover:bg-pill"
                        >
                          {copy.sheet.remove}
                        </button>
                        {address.isDefault ? null : (
                          <button
                            type="button"
                            onClick={() => onSetDefault(address.id)}
                            className="min-h-9 rounded-ds px-2 text-note text-cocoa transition-colors hover:bg-pill hover:text-brown-ink"
                          >
                            {copy.sheet.setDefault}
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <footer className="flex flex-none flex-col border-t border-dotted border-dot px-4 py-3 pb-[calc(12px+env(safe-area-inset-bottom))] md:px-6 md:py-4">
            <button
              type="button"
              onClick={onNew}
              className="inline-flex h-tap w-full items-center justify-center rounded-ds border border-edge bg-card px-4 text-copy font-semibold text-brown-ink transition-colors hover:border-brown-ink"
            >
              {copy.sheet.add}
            </button>
            {book.entries.length > 0 ? (
              <button
                type="button"
                onClick={onClear}
                className="mt-1.5 block min-h-11 w-full rounded-ds text-note font-semibold text-brown-ink underline underline-offset-[3px] transition-colors hover:bg-pill"
              >
                {copy.sheet.clear}
              </button>
            ) : null}
          </footer>
        </>
      ) : (
        <AddressForm
          // 切换新增/编辑时重新初始化表单 state。
          key={`${effectiveView}-${entry?.id ?? 'new'}`}
          entry={entry}
          isFirstAddress={book.entries.length === 0}
          fields={fields}
          onSave={onSave}
          onCancel={onRequestClose}
          onDelete={entry !== null ? () => onDelete(entry.id) : null}
        />
      )}
    </dialog>
  );
}

// ── 新增 / 编辑表单 ───────────────────────────────────────────────────

interface AddressFormProps {
  entry: AddressBookEntry | null;
  isFirstAddress: boolean;
  fields: readonly CheckoutFieldViewModel[];
  onSave: (input: AddressInput, isDefault: boolean) => boolean;
  onCancel: () => void;
  onDelete: (() => void) | null;
}

function AddressForm({
  entry,
  isFirstAddress,
  fields,
  onSave,
  onCancel,
  onDelete,
}: AddressFormProps) {
  const copy = CHECKOUT_COPY.address;
  const [values, setValues] = useState<CheckoutRecipientValues>(() =>
    entry !== null ? addressEntryToValues(entry) : EMPTY_VALUES,
  );
  const [errors, setErrors] =
    useState<CheckoutAddressFormErrors>(EMPTY_ERRORS);
  const [isDefault, setIsDefault] = useState(
    entry !== null ? entry.isDefault : isFirstAddress,
  );
  const [saveError, setSaveError] = useState<string | null>(null);
  const idPrefix = 'address-form';
  const defaultLocked =
    entry?.isDefault === true || (entry === null && isFirstAddress);

  function updateField(id: CheckoutFieldId, value: string) {
    setValues((current) => ({ ...current, [id]: value }));
    setErrors((current) =>
      current[id] === null ? current : { ...current, [id]: null },
    );
    setSaveError(null);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors = validateCheckoutAddressForm(values);
    setErrors(nextErrors);
    setSaveError(null);

    if (hasCheckoutAddressFormErrors(nextErrors)) {
      const first = FIELD_ORDER.find((id) => nextErrors[id] !== null);
      if (first !== undefined) {
        // 等错误文本渲染出来再聚焦，滚动位置才会把错误一起带进视口。
        requestAnimationFrame(() => {
          document.getElementById(`${idPrefix}-${first}`)?.focus();
        });
      }
      return;
    }

    const saved = onSave(
      {
        name: values.name,
        phone: values.phone,
        address: values.address,
        email: values.email,
      },
      isDefault,
    );
    if (!saved) setSaveError(copy.form.saveFailed);
  }

  return (
    <form
      noValidate
      onSubmit={handleSubmit}
      className="flex min-h-0 flex-1 flex-col"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pt-3 pb-4 md:px-6">
        <RecipientFields
          fields={fields}
          values={values}
          errors={errors}
          onChange={updateField}
          idPrefix={idPrefix}
        />

        <div className="flex min-h-tap flex-wrap items-center gap-2">
          <input
            id={`${idPrefix}-default`}
            type="checkbox"
            checked={isDefault}
            disabled={defaultLocked}
            onChange={(event) => setIsDefault(event.target.checked)}
            className="m-0 h-[18px] w-[18px] accent-brown-ink"
          />
          <label
            htmlFor={`${idPrefix}-default`}
            className="text-copy text-cocoa"
          >
            {copy.form.defaultCheckbox}
          </label>
          {entry?.isDefault === true ? (
            <span className="text-[11.5px] text-mut">
              {copy.form.defaultCurrentNote}
            </span>
          ) : null}
        </div>

        {saveError !== null ? (
          <p
            role="alert"
            className="rounded-ds border border-line bg-paper px-3 py-2 text-note leading-[1.6] text-brown-ink"
          >
            {saveError}
          </p>
        ) : null}
      </div>

      <footer className="flex flex-none items-center justify-end gap-1 border-t border-dotted border-dot px-4 py-3 md:px-6">
        {onDelete !== null ? (
          <button
            type="button"
            onClick={onDelete}
            className="mr-auto inline-flex h-tap items-center justify-center rounded-ds border border-save px-4 text-copy font-semibold text-save transition-colors hover:bg-pill"
          >
            {copy.form.remove}
          </button>
        ) : null}
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex h-tap items-center justify-center rounded-ds px-3 text-copy text-cocoa transition-colors hover:text-brown-ink"
        >
          {copy.form.cancel}
        </button>
        <button
          type="submit"
          className="inline-flex h-tap items-center justify-center rounded-ds border border-brown-ink bg-card px-5 text-copy font-semibold text-brown-ink transition-colors hover:bg-pill"
        >
          {copy.form.save}
        </button>
      </footer>
    </form>
  );
}

// ── 删除 / 清除确认框（原生 alertdialog） ────────────────────────────

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  body: string;
  note: string | null;
  cancelLabel: string;
  actionLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
  onClosed: () => void;
}

function ConfirmDialog({
  open,
  title,
  body,
  note,
  cancelLabel,
  actionLabel,
  onCancel,
  onConfirm,
  onClosed,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const bodyId = `${baseId}-body`;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={bodyId}
      onClose={() => {
        if (open) onCancel();
        onClosed();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onCancel();
      }}
      className="m-auto w-[calc(100vw-32px)] max-w-[420px] rounded-ds border border-line bg-card p-0 text-left text-body [&::backdrop]:bg-brown-ink/38 open:block"
    >
      <div className="p-5">
        <h2 id={titleId} className="text-title-sm font-semibold text-brown-ink">
          {title}
        </h2>
        <p id={bodyId} className="mt-2 text-note-lg text-body">
          {body}
        </p>
        {note !== null ? (
          <p className="mt-1.5 text-note-lg text-cocoa">{note}</p>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex h-tap items-center justify-center rounded-ds border border-edge bg-card px-4 text-copy font-semibold text-brown-ink transition-colors hover:border-brown-ink"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="inline-flex h-tap items-center justify-center rounded-ds border border-save px-4 text-copy font-semibold text-save transition-colors hover:bg-pill"
          >
            {actionLabel}
          </button>
        </div>
      </div>
    </dialog>
  );
}

// ── 小图标（全部是装饰，不产生可见文案） ─────────────────────────────

function PinIcon() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 21s7-6.1 7-11a7 7 0 1 0-14 0c0 4.9 7 11 7 11Z" />
      <circle cx="12" cy="10" r="2.5" />
    </svg>
  );
}

function BackIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M15 5l-7 7 7 7" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    >
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </svg>
  );
}
